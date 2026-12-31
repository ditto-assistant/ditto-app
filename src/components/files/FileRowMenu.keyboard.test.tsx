import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import FileRowMenu from "./FileRowMenu"

/** One spy per action, named after the item that runs it. */
const ran = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    kgID: "app_1_owner",
    alias: "team",
    canWrite: true,
    canAdminister: true,
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: () => ran("Download"),
    downloading: () => false,
    downloadingId: () => null,
  }),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: async (text: string) => {
    ran(text === "images/cat.png" ? "Copy path" : "Copy file link")
    return true
  },
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/artifactTypes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/artifactTypes")>()),
  isGeneratedImageArtifact: () => true,
}))
vi.mock("./spaceFileActions", () => ({
  canCopyFile: () => true,
  spaceFileLink: () => "https://example.test/file",
}))
vi.mock("./SpaceFileDialog", () => ({
  default: (props: { action: "move" | "copy" }) => {
    ran(props.action === "copy" ? "Make a copy…" : "Move to folder…")
    return null
  },
}))
vi.mock("./GeneratedImageReportDialog", () => ({
  default: () => {
    ran("Report image")
    return null
  },
}))
vi.mock("./SpaceRecovery", () => ({
  default: () => {
    ran("Version history")
    return null
  },
}))
vi.mock("./FileRowDialogs", () => ({
  FileRenameDialog: () => {
    ran("Rename")
    return null
  },
  FileRowDeleteDialog: () => {
    ran("Delete")
    return null
  },
}))
vi.mock("@/components/artifacts/ArtifactDetailsDialog", () => ({
  ArtifactDetailsDialog: (props: { data: unknown }) => (
    <>{props.data ? <p>Details panel</p> : null}</>
  ),
}))

const file = {
  id: "cat",
  agentId: "main",
  kgId: "app_1_owner",
  title: "cat.png",
  path: "images/cat.png",
  artifactType: "attachment",
  fileType: "png",
  contentType: "image/png",
  storageKey: "u1/cat.png",
  editable: false,
  revision: 3,
} as AgentArtifact

const ITEMS = [
  "Open",
  "Add to favorites",
  "Copy file link",
  "Make a copy…",
  "Move to folder…",
  "Rename",
  "Version history",
  "Details",
  "Copy path",
  "Report image",
  "Download",
  "Delete",
]

async function openMenu() {
  render(() => (
    <FileRowMenu
      artifact={file}
      onOpen={() => ran("Open")}
      onToggleFavorite={() => ran("Add to favorites")}
    />
  ))
  const trigger = screen.getByRole("button", { name: /file actions for/i })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  await screen.findByRole("menuitem", { name: "Open" })
}

const expectOnly = async (name: string) => {
  if (name === "Details") {
    expect(await screen.findByText("Details panel")).toBeInTheDocument()
    expect(ran).not.toHaveBeenCalled()
    return
  }
  await waitFor(() => expect(ran).toHaveBeenCalledExactlyOnceWith(name))
}

describe("choosing from the file row menu (DITTO-4466)", () => {
  beforeEach(() => ran.mockReset())
  afterEach(cleanup)

  it.each(["Enter", " "])(
    "ignores held Enter after Cancel and opens on a fresh %j",
    async (key) => {
      render(() => <FileRowMenu artifact={file} onOpen={() => ran("Open")} />)
      const trigger = screen.getByRole("button", { name: /file actions for/i })
      trigger.focus()
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(trigger, held)).toBe(false)
      expect(fireEvent.keyDown(trigger, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(trigger, { ...held, keyCode: 229 })).toBe(true)
      await fireEvent.keyUp(trigger, { key: "Enter" })
      expect(screen.queryByRole("menu")).toBeNull()
      expect(trigger).toHaveFocus()
      await fireEvent.keyDown(trigger, { key })
      expect(await screen.findByRole("menu")).toBeVisible()
    }
  )

  it("covers every item", async () => {
    await openMenu()
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(ITEMS)
  })

  describe.each(ITEMS)("%s", (name) => {
    it.each([
      ["Enter", "Enter"],
      ["Space", " "],
    ])("runs on %s", async (_label, key) => {
      await openMenu()
      await fireEvent.keyDown(screen.getByRole("menuitem", { name }), { key })
      await expectOnly(name)
    })

    it("runs once on a mouse click", async () => {
      await openMenu()
      const item = screen.getByRole("menuitem", { name })
      await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
      await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
      await fireEvent.click(item)
      await expectOnly(name)
    })
  })
})
