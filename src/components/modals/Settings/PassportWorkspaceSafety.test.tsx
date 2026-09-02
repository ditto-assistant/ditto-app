/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { Route, Router } from "@solidjs/router"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const passportMocks = vi.hoisted(() => ({
  listVendors: vi.fn(),
  upload: vi.fn(),
  commit: vi.fn(),
  getJob: vi.fn(),
  estimate: vi.fn(),
  startExport: vi.fn(),
  poll: vi.fn(),
  download: vi.fn(),
}))
const confirmationMocks = vi.hoisted(() => ({
  show: vi.fn(),
}))

const [activeGraph, setActiveGraph] = createSignal({
  alias: "main",
  kgID: "",
  status: "main" as "main" | "resolved" | "loading" | "missing",
  label: "Main memory",
  canWrite: true,
  ready: true,
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => activeGraph,
  activeGraphTargetMatches: (
    target: { alias: string; kgID: string },
    graph: {
      alias: string
      kgID: string
      ready: boolean
      canWrite: boolean
    }
  ) =>
    graph.ready &&
    graph.canWrite &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID,
}))

vi.mock("@/api/passport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passport")>()
  return {
    ...actual,
    listPassportVendors: passportMocks.listVendors,
    uploadPassportImport: passportMocks.upload,
    commitPassportImport: passportMocks.commit,
    getPassportJob: passportMocks.getJob,
    getPassportExportEstimate: passportMocks.estimate,
    startPassportExport: passportMocks.startExport,
    pollPassportJob: passportMocks.poll,
    downloadPassportExport: passportMocks.download,
  }
})

vi.mock("@/components/GraphSwitcher", () => ({
  default: () => <button type="button">Choose workspace</button>,
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: confirmationMocks.show,
  }),
}))
vi.mock("@/hooks/useInsightReport", () => ({
  useInsightReport: () => ({
    report: () => null,
    generating: () => false,
    generate: vi.fn(),
  }),
}))
vi.mock("@/components/InsightReport", () => ({ default: () => null }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

import ImportTabContent from "./ImportTabContent"
import PassportTabContent, { ExportPassportCard } from "./PassportTabContent"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => (resolve = res))
  return { promise, resolve }
}

function renderImport() {
  return render(() => (
    <Router>
      <Route path="*" component={ImportTabContent} />
    </Router>
  ))
}

beforeEach(() => {
  vi.clearAllMocks()
  setActiveGraph({
    alias: "main",
    kgID: "",
    status: "main",
    label: "Main memory",
    canWrite: true,
    ready: true,
  })
  passportMocks.listVendors.mockResolvedValue({
    ok: [{ id: "paste", label: "Paste into any LLM" }],
  })
  passportMocks.estimate.mockResolvedValue({
    ok: { memories: 2, subjects: 1, subject_links: 1, approx_bytes: 100 },
  })
})

afterEach(cleanup)

describe("passport workspace safety", () => {
  it("uses flat Settings groups and rows for export details and bundle contents", async () => {
    const { container } = render(() => <PassportTabContent />)

    await screen.findByText("100 B")

    expect(container.querySelectorAll(".v2-settings-group")).toHaveLength(2)
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
    expect(container.querySelector(".grid.grid-cols-2")).toBeNull()

    for (const label of ["Memories", "Subjects", "Links", "Approx. size"]) {
      expect(screen.getByText(label).closest(".v2-settings-row")).not.toBeNull()
    }

    const contents = screen.getByRole("list", { name: "Passport contents" })
    expect(within(contents).getAllByRole("listitem")).toHaveLength(5)
    expect(
      screen.getByRole("link", {
        name: "Verify a passport without signing in",
      })
    ).toHaveAttribute("rel", "noopener noreferrer")
  })

  it("announces unavailable estimates through a danger-toned Settings row", async () => {
    passportMocks.estimate.mockResolvedValueOnce({
      err: new Error("Estimate service unavailable"),
    })

    render(() => <ExportPassportCard />)

    const error = await screen.findByRole("alert")
    expect(error).toHaveAttribute("data-tone", "danger")
    expect(error).toHaveTextContent("Estimate service unavailable")
    expect(
      screen.getByRole("button", { name: "Download passport.zip" })
    ).toBeDisabled()
  })

  it.each([
    {
      status: "loading" as const,
      label: "Loading workspace…",
      text: "Loading workspace details",
    },
    {
      status: "missing" as const,
      label: "Unavailable workspace",
      text: "workspace is unavailable",
    },
  ])("blocks import for a $status alias", async ({ status, label, text }) => {
    setActiveGraph({
      alias: "unsafe-space",
      kgID: "",
      status,
      label,
      canWrite: false,
      ready: false,
    })
    renderImport()

    expect(await screen.findByText(new RegExp(text, "i"))).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Upload & preview" })
    ).toBeDisabled()
    expect(passportMocks.upload).not.toHaveBeenCalled()
  })

  it("blocks import for a resolved read-only workspace", async () => {
    setActiveGraph({
      alias: "shared",
      kgID: "app_shared_owner",
      status: "resolved",
      label: "Shared",
      canWrite: false,
      ready: true,
    })
    renderImport()

    expect(
      await screen.findByText(/read-only access to Shared/i)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Upload & preview" })
    ).toBeDisabled()
  })

  it("locks an import preview to A and prevents commit after switching to B", async () => {
    setActiveGraph({
      alias: "space-a",
      kgID: "app_a_owner",
      status: "resolved",
      label: "Space A",
      canWrite: true,
      ready: true,
    })
    passportMocks.upload.mockResolvedValue({
      ok: {
        id: "import-1",
        status: "preview_ready",
        vendor: "paste",
        counts: { memories: 1, sessions: 1, subjects: 0 },
        sample: [],
        imported: 0,
        skipped: 0,
        errors: 0,
        created_at: new Date().toISOString(),
      },
    })
    renderImport()
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: {
        value: '{"vendor":"paste","memories":[{"prompt":"p","response":"r"}]}',
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    await waitFor(() =>
      expect(passportMocks.upload).toHaveBeenCalledWith(
        "paste",
        expect.any(File),
        "app_a_owner"
      )
    )

    setActiveGraph({
      alias: "space-b",
      kgID: "app_b_owner",
      status: "resolved",
      label: "Space B",
      canWrite: true,
      ready: true,
    })
    expect(
      await screen.findByText(/preview is locked to Space A/i)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Import 1 memories" })
    ).toBeDisabled()
    expect(passportMocks.commit).not.toHaveBeenCalled()
  })

  it("rechecks the workspace when a delayed import confirmation executes", async () => {
    setActiveGraph({
      alias: "space-a",
      kgID: "app_a_owner",
      status: "resolved",
      label: "Space A",
      canWrite: true,
      ready: true,
    })
    passportMocks.upload.mockResolvedValue({
      ok: {
        id: "import-1",
        status: "preview_ready",
        vendor: "paste",
        counts: { memories: 1, sessions: 1, subjects: 0 },
        sample: [],
        imported: 0,
        skipped: 0,
        errors: 0,
        created_at: new Date().toISOString(),
      },
    })
    renderImport()
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: {
        value: '{"vendor":"paste","memories":[{"prompt":"p","response":"r"}]}',
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    const commitButton = await screen.findByRole("button", {
      name: "Import 1 memories",
    })
    fireEvent.click(commitButton)
    await waitFor(() => expect(confirmationMocks.show).toHaveBeenCalledOnce())

    setActiveGraph({
      alias: "space-b",
      kgID: "app_b_owner",
      status: "resolved",
      label: "Space B",
      canWrite: true,
      ready: true,
    })
    const confirmation = confirmationMocks.show.mock.calls[0]?.[0] as {
      onConfirm: () => void
    }
    confirmation.onConfirm()

    await waitFor(() => expect(passportMocks.commit).not.toHaveBeenCalled())
  })

  it("keeps an A export labeled and scoped to A while polling after switching to B", async () => {
    setActiveGraph({
      alias: "space-a",
      kgID: "app_a_owner",
      status: "resolved",
      label: "Space A",
      canWrite: true,
      ready: true,
    })
    const poll = deferred<{
      ok: { id: string; status: "done"; output_bytes: number }
    }>()
    passportMocks.startExport.mockResolvedValue({ ok: { id: "export-1" } })
    passportMocks.poll.mockImplementation(() => poll.promise)
    passportMocks.download.mockResolvedValue({ ok: new Blob(["zip"]) })
    render(() => <ExportPassportCard />)

    const download = await screen.findByRole("button", {
      name: "Download passport.zip",
    })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)
    await waitFor(() =>
      expect(passportMocks.startExport).toHaveBeenCalledWith("app_a_owner")
    )
    setActiveGraph({
      alias: "space-b",
      kgID: "app_b_owner",
      status: "resolved",
      label: "Space B",
      canWrite: true,
      ready: true,
    })

    expect(screen.getByText(/remains scoped to Space A/i)).toBeInTheDocument()
    expect(screen.getByText("Space A")).toBeInTheDocument()
    poll.resolve({
      ok: { id: "export-1", status: "done", output_bytes: 3 },
    })
    await waitFor(() =>
      expect(passportMocks.download).toHaveBeenCalledWith("export-1")
    )
    expect(passportMocks.startExport).not.toHaveBeenCalledWith("app_b_owner")
  })
})
