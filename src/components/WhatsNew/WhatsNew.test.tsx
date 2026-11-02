import { readdirSync, readFileSync } from "node:fs"
import { createSignal, flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import WhatsNew from "./WhatsNew"
import {
  closeWhatsNew,
  openWhatsNewVersion,
  selectedWhatsNewVersion,
} from "./whatsNewState"
import { VersionSection } from "./versions/VersionTemplate"

const mocks = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue(undefined),
  markSeen: vi.fn(),
  refetch: vi.fn().mockResolvedValue({ data: [] }),
  track: vi.fn(),
}))
vi.mock("@/lib/updateService", () => ({
  getUpdateState: () => ({ currentVersion: "2.1.0", justUpdated: true }),
  applyUpdate: vi.fn(),
  updateApplying: () => false,
  updateApplyError: () => undefined,
}))
vi.mock("@/hooks/useWhatsNewPreferences", () => ({
  useWhatsNewDismissedVersions: () => ({
    isLoading: false,
    isPending: true,
    refetch: mocks.refetch,
    get data() {
      throw new Error("Pending data must not be read")
    },
  }),
  useSaveWhatsNewDismissedVersions: () => ({ mutate: mocks.save }),
}))
vi.mock(
  "@/components/notifications/notificationList",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/notifications/notificationList")
    >()),
    markNotificationSeen: mocks.markSeen,
  })
)
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("./versionsList", () => ({
  VERSION_COMPONENTS_BY_VERSION: {
    "2.0.0": () => <p>Historic release content</p>,
    "2.1.0": () => <p>Installed release content</p>,
  },
}))

beforeEach(() => {
  closeWhatsNew()
  flush()
  localStorage.clear()
  vi.clearAllMocks()
  mocks.refetch.mockResolvedValue({ data: [] })
  vi.spyOn(window, "scrollTo").mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  closeWhatsNew()
  flush()
  vi.restoreAllMocks()
})

describe("release notes drawer", () => {
  it("does not automatically open or acknowledge notes after an update", () => {
    localStorage.setItem("show-whats-new-version", "2.0.0")
    render(() => <WhatsNew />)
    flush()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    flush()
    expect(mocks.save).not.toHaveBeenCalled()
    flush()
    expect(mocks.markSeen).not.toHaveBeenCalled()
  })

  it("opens the selected historical version and acknowledges only that version", async () => {
    render(() => <WhatsNew />)
    openWhatsNewVersion("2.0.0")
    flush()
    expect(
      await screen.findByText("Historic release content")
    ).toBeInTheDocument()
    flush()
    expect(
      screen.queryByText("Installed release content")
    ).not.toBeInTheDocument()
    flush()
    expect(screen.getByRole("dialog")).toHaveTextContent("v2.0.0")
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(["2.0.0"]))
    flush()
    expect(mocks.markSeen).toHaveBeenCalledWith("app-updated:2.0.0")
    fireEvent.click(screen.getByRole("button", { name: /Close|Dismiss/ }))
    flush()
    expect(selectedWhatsNewVersion()).toBeNull()
    openWhatsNewVersion("2.0.0")
    flush()
    expect(mocks.save).toHaveBeenCalledTimes(1)
  })

  it("acknowledges queued notes only when their drawer becomes visible", async () => {
    const [otherOpen, setOtherOpen] = createSignal(true)
    render(() => (
      <>
        <Dialog open={otherOpen()} onOpenChange={setOtherOpen}>
          <DialogContent>
            <DialogTitle>Existing prompt</DialogTitle>
          </DialogContent>
        </Dialog>
        <WhatsNew />
      </>
    ))
    openWhatsNewVersion("2.0.0")
    flush()
    expect(screen.getByRole("dialog")).toHaveTextContent("Existing prompt")
    flush()
    expect(mocks.markSeen).not.toHaveBeenCalled()
    flush()
    expect(mocks.save).not.toHaveBeenCalled()
    flush()
    expect(mocks.track).not.toHaveBeenCalled()
    setOtherOpen(false)
    flush()
    expect(await screen.findByText("Historic release content")).toBeVisible()
    await waitFor(() =>
      expect(mocks.markSeen).toHaveBeenCalledWith("app-updated:2.0.0")
    )
    flush()
    expect(mocks.save).toHaveBeenCalledWith(["2.0.0"])
  })

  it("tolerates malformed legacy acknowledgement storage", async () => {
    localStorage.setItem("whats-new-dismissed-versions", "broken-json")
    render(() => <WhatsNew />)
    openWhatsNewVersion("2.1.0")
    flush()
    expect(
      await screen.findByText("Installed release content")
    ).toBeInTheDocument()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(["2.1.0"]))
  })

  it("merges other devices’ acknowledgement history before replacing preferences", async () => {
    mocks.refetch.mockResolvedValue({ data: ["1.8.0", "1.9.0"] })
    render(() => <WhatsNew />)
    openWhatsNewVersion("2.1.0")
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(["1.8.0", "1.9.0", "2.1.0"])
    )
  })

  it("renders plain V2 categories for every feature type", () => {
    const { container } = render(() => (
      <VersionSection
        title="Release changes"
        features={[
          { type: "new", title: "New feature", description: "A new option." },
          {
            type: "improved",
            title: "Improvement",
            description: "A better option.",
          },
          { type: "fixed", title: "Fix", description: "An option repaired." },
        ]}
      />
    ))
    flush()
    expect(screen.getByText("New")).toBeInTheDocument()
    flush()
    expect(screen.getByText("Improved")).toBeInTheDocument()
    flush()
    expect(screen.getByText("Fixed")).toBeInTheDocument()
    flush()
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u)
  })

  it("translates JSON note headings, feature titles and descriptions", () => {
    render(() => (
      <TranslationProvider
        sourceLocale="en"
        locale="es"
        translations={{
          es: {
            "Release changes": "Cambios",
            Drafts: "Borradores",
            "Your draft survives a reload.":
              "Tu borrador se conserva al recargar.",
          },
        }}
      >
        <VersionSection
          title="Release changes"
          features={[
            {
              type: "fixed",
              title: "Drafts",
              description: "Your draft survives a reload.",
            },
          ]}
        />
      </TranslationProvider>
    ))
    expect(screen.getByText("Cambios")).toBeInTheDocument()
    expect(screen.getByText("Borradores")).toBeInTheDocument()
    expect(
      screen.getByText("Tu borrador se conserva al recargar.")
    ).toBeInTheDocument()
  })

  it("keeps every release on the shared renderer without decorative emoji", () => {
    const directory = "src/components/WhatsNew/versions"
    const files = readdirSync(directory)
    flush()
    expect(files.filter((file) => /^V\d.*\.tsx$/.test(file))).toEqual([])
    const releases = files.filter((file) => /^\d+\.\d+\.\d+\.json$/.test(file))
    flush()
    expect(releases.length).toBeGreaterThan(0)
    for (const release of releases) {
      const source = readFileSync(`${directory}/${release}`, "utf8")
      flush()
      expect(source, release).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })
})
