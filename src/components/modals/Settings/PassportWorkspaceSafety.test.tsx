import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import {
  cleanup,
  fireEvent,
  render as renderSolid,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"

import { createSignal } from "solid-js"
import type { User } from "firebase/auth"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"
import { setConfirmIdentityHandler } from "@/lib/confirmIdentity"
import * as firebase from "@/lib/firebase"
import { DittoHTTPError } from "@/types/errors"

const passportMocks = vi.hoisted(() => ({
  listVendors: vi.fn(),
  unlock: vi.fn(),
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
const authState = vi.hoisted(() => ({ uid: "passport-user" }))

const [activeGraph, setActiveGraph] = createSignal<ActiveGraphState>({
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
    target: { alias: string; kgID: string; companyID?: string },
    graph: {
      alias: string
      kgID: string
      ready: boolean
      companyID?: string
      canWrite: boolean
    }
  ) =>
    graph.ready &&
    graph.canWrite &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID &&
    graph.companyID === target.companyID,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: authState.uid, email: "passport@example.com" }),
  }),
}))

vi.mock("@/api/passport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passport")>()
  return {
    ...actual,
    listPassportVendors: passportMocks.listVendors,
    uploadPassportImport: passportMocks.upload,
    commitPassportImport: passportMocks.commit,
    getPassportJob: passportMocks.getJob,
    unlockPassport: passportMocks.unlock,
    getPassportExportEstimate: passportMocks.estimate,
    startPassportExport: passportMocks.startExport,
    pollPassportJob: passportMocks.poll,
    downloadPassportExport: passportMocks.download,
  }
})

// The full-export card (DITTO-2790) has its own tests; here it only has to
// render beside the Passport card without reaching the network.
vi.mock("@/hooks/useAccountExports", () => ({
  useAccountExports: () => ({
    isPending: false,
    isSuccess: true,
    isError: false,
    isRefetchError: false,
    error: null,
    data: { exports: [], available: true },
  }),
  useRequestAccountExport: () => ({ isPending: false, mutate: vi.fn() }),
}))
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
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

import ImportTabContent, { SessionSampleList } from "./ImportTabContent"
import type { PassportJob } from "@/api/passport"
import PassportTabContent, { ExportPassportCard } from "./PassportTabContent"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => (resolve = res))
  return { promise, resolve }
}

function renderImport() {
  return render(() => (
    <TestRouter routes={[{ path: "*", component: ImportTabContent }]} />
  ))
}

beforeEach(() => {
  vi.clearAllMocks()
  authState.uid = "passport-user"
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

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("passport workspace safety", () => {
  it.each([false, true])(
    "reports broken ZIPs only in the original workspace (changed=%s)",
    async (changed) => {
      passportMocks.listVendors.mockResolvedValue({
        ok: [{ id: "chatgpt", label: "ChatGPT" }],
      })
      const { container } = render(() => (
        <TestRouter
          url="/settings?source=chatgpt"
          routes={[{ path: "*", component: ImportTabContent }]}
        />
      ))
      await screen.findByText(/Drop your ChatGPT/)
      const file = new File(["bad"], "export.zip")
      const read = deferred<ArrayBuffer>()
      const open = vi.spyOn(file, "arrayBuffer").mockReturnValue(read.promise)
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      })
      await screen.findByText("export.zip")
      const choose = screen.getByRole("button", {
        name: "Choose conversations",
      })
      fireEvent.click(choose)
      await waitFor(() => expect(open).toHaveBeenCalled())
      if (changed) {
        setActiveGraph({
          ...activeGraph(),
          alias: "other",
          kgID: "other",
          status: "resolved",
        })
        flush()
      }
      read.resolve(new ArrayBuffer(3))
      await screen.findByText("Choose conversations")
      expect(!!screen.queryByText(/Can’t preview this ZIP/)).toBe(!changed)
      expect(passportMocks.upload).not.toHaveBeenCalled()
    }
  )

  it("keeps export estimates beside the download and discloses technical details", async () => {
    const { container } = render(() => <PassportTabContent />)

    await screen.findByText("100 B")

    // The Passport download, the emailed full export, and the details.
    expect(container.querySelectorAll(".settings-group")).toHaveLength(3)
    expect(
      screen.getByRole("button", { name: "Email me a full export" })
    ).toBeEnabled()
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
    expect(container.querySelector(".grid.grid-cols-2")).not.toBeNull()

    const metricRows = ["Memories", "Subjects", "Links", "Approx. size"].map(
      (label) => screen.getByText(label).closest(".settings-row")
    )
    expect(metricRows[0]).not.toBeNull()
    expect(metricRows.every((row) => row === metricRows[0])).toBe(true)
    expect(metricRows[0]?.querySelectorAll("output")).toHaveLength(4)
    const download = screen.getByRole("button", {
      name: "Download your data",
    })
    expect(download.closest(".settings-row")).toBe(metricRows[0])

    const disclosure = screen.getByText("Show technical details")
    expect(disclosure.closest("details")).not.toHaveAttribute("open")
    await fireEvent.click(disclosure)

    const contents = screen.getByRole("list", { name: "Passport contents" })
    expect(within(contents).getAllByRole("listitem")).toHaveLength(5)
    expect(
      screen.getByRole("link", {
        name: "Check an export file without signing in",
      })
    ).toHaveAttribute("rel", "noopener noreferrer")
  })

  it.each([false, true])(
    "restores to a company workspace only while its scope is unchanged (changed=%s)",
    async (changed) => {
      setActiveGraph({
        ...activeGraph(),
        alias: "company/graph",
        kgID: "app_company_owner",
        companyID: "company-1",
        status: "resolved",
      })
      passportMocks.listVendors.mockResolvedValue({
        ok: [{ id: "ditto", label: "Ditto passport" }],
      })
      const unlocked = deferred<{ ok: File }>()
      passportMocks.unlock.mockReturnValue(unlocked.promise)
      passportMocks.upload.mockResolvedValue({
        err: new Error("stop after upload"),
      })
      const { container } = render(() => (
        <TestRouter
          url="/settings?source=ditto"
          routes={[{ path: "*", component: ImportTabContent }]}
        />
      ))
      const credential = await screen.findByLabelText(
        "Vault password or recovery code"
      )
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Upload & preview" })
        ).toBeDefined()
      )
      const file = new File(["encrypted"], "passport.zip", {
        type: "application/zip",
      })
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      })
      flush()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Upload & preview" })
        ).toBeEnabled()
      )
      fireEvent.input(credential, { target: { value: "password" } })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
      await waitFor(() => expect(passportMocks.unlock).toHaveBeenCalled())
      expect(credential).toHaveValue("")
      if (changed) {
        setActiveGraph({ ...activeGraph(), companyID: "company-2" })
        flush()
      }
      const plain = new File(["verified"], "ditto-passport.zip", {
        type: "application/zip",
      })
      unlocked.resolve({ ok: plain })
      if (changed) {
        await screen.findByText(
          "Your account or workspace changed. Choose the passport again to restore it."
        )
        expect(passportMocks.upload).not.toHaveBeenCalled()
      } else {
        await waitFor(() =>
          expect(passportMocks.upload).toHaveBeenCalledWith(
            "ditto",
            plain,
            "app_company_owner"
          )
        )
      }
    }
  )

  it("clears a typed passport credential when its workspace changes", async () => {
    passportMocks.listVendors.mockResolvedValue({
      ok: [{ id: "ditto", label: "Ditto passport" }],
    })
    render(() => (
      <TestRouter
        url="/settings?source=ditto"
        routes={[{ path: "*", component: ImportTabContent }]}
      />
    ))
    const credential = await screen.findByLabelText(
      "Vault password or recovery code"
    )
    fireEvent.input(credential, { target: { value: "private-password" } })
    expect(credential).toHaveValue("private-password")
    setActiveGraph({
      ...activeGraph(),
      alias: "company/graph",
      kgID: "app_company_owner",
      companyID: "company-1",
      status: "resolved",
    })
    flush()
    expect(credential).toHaveValue("")
  })

  it("explains encrypted passport recovery while keeping download available", async () => {
    passportMocks.estimate.mockResolvedValueOnce({
      ok: {
        memories: 2,
        subjects: 1,
        subject_links: 1,
        approx_bytes: 100,
        encrypted: true,
      },
    })
    render(() => <ExportPassportCard />)
    await screen.findByText("Encrypted passport")
    expect(
      screen.getByText(/Keep your vault password or recovery kit/)
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Download your data" })
    ).toBeEnabled()
  })

  it("announces unavailable estimates through a danger-toned Settings row", async () => {
    passportMocks.estimate.mockResolvedValueOnce({
      err: new Error("Estimate service unavailable"),
    })

    render(() => <ExportPassportCard />)

    const error = await screen.findByRole("alert")
    const metrics = ["Memories", "Subjects", "Links", "Approx. size"].map(
      (label) => screen.getByText(label).parentElement
    )
    for (const metric of metrics) {
      expect(metric).toHaveTextContent("—")
      expect(metric?.querySelector("output")).toBeNull()
    }
    expect(error).toHaveAttribute("data-tone", "danger")
    expect(error).not.toHaveTextContent("Estimate service unavailable")
    expect(
      screen.getByRole("button", { name: "Download your data" })
    ).toBeDisabled()
  })

  it("shows a loading estimate, not an error, while the signed-in user is restored", async () => {
    authState.uid = ""
    render(() => <ExportPassportCard />)
    flush()

    expect(screen.queryByText("Estimate unavailable")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      screen.getByText("Memories").parentElement?.textContent
    ).not.toContain("—")
    expect(
      screen.getByRole("button", { name: "Download your data" })
    ).toBeDisabled()
    expect(passportMocks.estimate).not.toHaveBeenCalled()

    authState.uid = "passport-user"
    setActiveGraph({ ...activeGraph() })
    flush()

    const download = screen.getByRole("button", { name: "Download your data" })
    await waitFor(() => expect(download).toBeEnabled())
    expect(screen.queryByText("Estimate unavailable")).toBeNull()
  })

  it("shows a loading estimate, not an error, while the workspace resolves", () => {
    setActiveGraph({
      alias: "team",
      kgID: "",
      status: "loading",
      label: "Loading Space…",
      canWrite: false,
      ready: false,
    })
    render(() => <ExportPassportCard />)
    flush()

    expect(screen.queryByText("Estimate unavailable")).toBeNull()
    expect(passportMocks.estimate).not.toHaveBeenCalled()
  })

  it("keeps a resolved export estimate through equivalent graph metadata refreshes", async () => {
    passportMocks.estimate.mockResolvedValue({
      ok: { memories: 2, subjects: 1, subject_links: 1, approx_bytes: 100 },
    })
    render(() => <ExportPassportCard />)
    const download = await screen.findByRole("button", {
      name: "Download your data",
    })
    await waitFor(() => expect(download).toBeEnabled())
    download.focus()
    const stats = screen.getByText("Memories").closest(".settings-row")
    const graph = activeGraph()

    setActiveGraph({ ...graph, label: "Main memory refreshed" })
    flush()

    expect(passportMocks.estimate).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Download your data" })).toBe(
      download
    )
    expect(screen.getByText("Memories").closest(".settings-row")).toBe(stats)
    expect(stats).toHaveTextContent("2")
    expect(document.activeElement).toBe(download)
  })

  it("clears the estimate and does not refetch after logout", async () => {
    render(() => <ExportPassportCard />)
    const download = await screen.findByRole("button", {
      name: "Download your data",
    })
    await waitFor(() => expect(download).toBeEnabled())
    expect(passportMocks.estimate).toHaveBeenCalledTimes(1)

    authState.uid = ""
    setActiveGraph({ ...activeGraph() })
    flush()

    await waitFor(() => expect(download).toBeDisabled())
    expect(passportMocks.estimate).toHaveBeenCalledTimes(1)
  })

  it("clears the previous user's estimate while the new UID estimate is pending", async () => {
    const nextEstimate = deferred<{
      ok: {
        memories: number
        subjects: number
        subject_links: number
        approx_bytes: number
      }
    }>()
    passportMocks.estimate
      .mockResolvedValueOnce({
        ok: { memories: 2, subjects: 1, subject_links: 1, approx_bytes: 100 },
      })
      .mockImplementationOnce(() => nextEstimate.promise)
    render(() => <ExportPassportCard />)
    const download = await screen.findByRole("button", {
      name: "Download your data",
    })
    await waitFor(() => expect(download).toBeEnabled())

    authState.uid = "other-passport-user"
    setActiveGraph({ ...activeGraph() })
    flush()

    await waitFor(() => expect(passportMocks.estimate).toHaveBeenCalledTimes(2))
    expect(download).toBeDisabled()
    nextEstimate.resolve({
      ok: { memories: 1, subjects: 0, subject_links: 0, approx_bytes: 50 },
    })
    await waitFor(() => expect(download).toBeEnabled())
  })

  it("keeps preview sample row identity across fresh poll objects", () => {
    const [samples, setSamples] = createSignal([
      {
        session_id: "session-1",
        title: "Original",
        memories: 2,
        snippet: "snippet",
      },
    ])
    render(() => <SessionSampleList samples={samples()} />)
    const row = document.querySelector<HTMLElement>(
      '[data-session-id="session-1"]'
    )!

    setSamples([
      {
        session_id: "session-1",
        title: "Fresh",
        memories: 3,
        snippet: "fresh",
      },
    ])

    flush()
    expect(document.querySelector('[data-session-id="session-1"]')).toBe(row)
    expect(row).toHaveTextContent("Fresh")
    expect(row).toHaveTextContent("3 turns")
  })

  it("keeps the sample row and focused Cancel button through a preview poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const poll = deferred<{ ok: PassportJob }>()
    const initial: PassportJob = {
      id: "import-focus",
      kind: "import",
      status: "preview_ready",
      vendor: "paste",
      counts: {
        memories: 1,
        sessions: 1,
        subjects: 0,
        subject_links: 0,
        flagged: 0,
      },
      sample: [
        {
          session_id: "session-focus",
          title: "Initial sample",
          memories: 1,
          snippet: "",
        },
      ],
      imported: 0,
      skipped: 0,
      errors: 0,
      error: "",
      output_bytes: 0,
      created_at: new Date(),
      updated_at: new Date(),
    }
    passportMocks.upload.mockResolvedValue({ ok: initial })
    passportMocks.getJob.mockImplementation(() => poll.promise)
    renderImport()
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: { value: '{"vendor":"paste","memories":[]}' },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await screen.findByText("Initial sample")
    const row = document.querySelector('[data-session-id="session-focus"]')
    const cancel = screen.getByRole("button", { name: "Cancel" })
    cancel.focus()
    await vi.advanceTimersByTimeAsync(1250)
    poll.resolve({
      ok: {
        ...initial,
        sample: [
          {
            session_id: "session-focus",
            title: "Fresh sample",
            memories: 2,
            snippet: "",
          },
        ],
      },
    })
    await screen.findByText("Fresh sample")
    expect(document.querySelector('[data-session-id="session-focus"]')).toBe(
      row
    )
    expect(screen.getByRole("button", { name: "Cancel" })).toBe(cancel)
    expect(document.activeElement).toBe(cancel)
  })

  it("does not resurrect a cancelled preview from a late in-flight poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const latePoll = deferred<{ ok: PassportJob }>()
    passportMocks.upload.mockResolvedValueOnce({
      ok: {
        id: "import-late",
        status: "preview_ready",
        vendor: "paste",
        counts: { memories: 1, sessions: 1, subjects: 0 },
        sample: [{ session_id: "session-1", title: "Preview", memories: 1 }],
        imported: 0,
        skipped: 0,
        errors: 0,
        created_at: new Date().toISOString(),
      },
    })
    passportMocks.getJob.mockImplementation(() => latePoll.promise)
    renderImport()
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: { value: '{"vendor":"paste","memories":[]}' },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await screen.findByText("Preview")
    await vi.advanceTimersByTimeAsync(1250)
    await waitFor(() => expect(passportMocks.getJob).toHaveBeenCalledOnce())

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    passportMocks.upload.mockResolvedValueOnce({
      ok: {
        id: "import-new",
        status: "preview_ready",
        vendor: "paste",
        counts: { memories: 1, sessions: 1, subjects: 0 },
        sample: [
          { session_id: "session-new", title: "New preview", memories: 1 },
        ],
        imported: 0,
        skipped: 0,
        errors: 0,
        created_at: new Date().toISOString(),
      },
    })
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: { value: '{"vendor":"paste","memories":[]}' },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await screen.findByText("New preview")
    const newCancel = screen.getByRole("button", { name: "Cancel" })
    newCancel.focus()
    latePoll.resolve({
      ok: {
        id: "import-late",
        kind: "import",
        status: "preview_ready",
        vendor: "paste",
        counts: {
          memories: 1,
          sessions: 1,
          subjects: 0,
          subject_links: 0,
          flagged: 0,
        },
        sample: [
          {
            session_id: "session-1",
            title: "Late preview",
            memories: 1,
            snippet: "",
          },
        ],
        imported: 0,
        skipped: 0,
        errors: 0,
        error: "",
        output_bytes: 0,
        created_at: new Date(),
        updated_at: new Date(),
      },
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(screen.getByText("New preview")).toBeInTheDocument()
    expect(document.activeElement).toBe(newCancel)
    expect(screen.queryByText("Late preview")).toBeNull()
  })

  it("polls a new job while the cancelled job's request is still unresolved", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const oldPoll = deferred<{ ok: PassportJob }>()
    const newPoll = deferred<{ ok: PassportJob }>()
    const job = (id: string, title: string): PassportJob => ({
      id,
      kind: "import",
      status: "preview_ready",
      vendor: "paste",
      counts: {
        memories: 1,
        sessions: 1,
        subjects: 0,
        subject_links: 0,
        flagged: 0,
      },
      sample: [{ session_id: id, title, memories: 1, snippet: "" }],
      imported: 0,
      skipped: 0,
      errors: 0,
      error: "",
      output_bytes: 0,
      created_at: new Date(),
      updated_at: new Date(),
    })
    passportMocks.upload
      .mockResolvedValueOnce({ ok: job("job-a", "Old") })
      .mockResolvedValueOnce({ ok: job("job-b", "New") })
    passportMocks.getJob.mockImplementation((id: string) =>
      id === "job-a" ? oldPoll.promise : newPoll.promise
    )
    renderImport()
    const paste = screen.getByLabelText("Paste JSON")
    fireEvent.input(paste, {
      target: { value: '{"vendor":"paste","memories":[]}' },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await screen.findByText("Old")
    await vi.advanceTimersByTimeAsync(1250)
    await waitFor(() =>
      expect(passportMocks.getJob).toHaveBeenCalledWith("job-a")
    )

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    fireEvent.input(screen.getByLabelText("Paste JSON"), {
      target: { value: '{"vendor":"paste","memories":[]}' },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    await vi.advanceTimersByTimeAsync(1250)
    await waitFor(() =>
      expect(passportMocks.getJob).toHaveBeenCalledWith("job-b")
    )
    newPoll.resolve({
      ok: { ...job("job-b", "New preview"), status: "preview_ready" },
    })
    await screen.findByText("New preview")
    expect(screen.queryByText("Old")).toBeNull()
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
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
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
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Upload & preview" }))
    flush()
    const commitButton = await screen.findByRole("button", {
      name: "Import 1 memories",
    })
    fireEvent.click(commitButton)
    flush()
    await waitFor(() => expect(confirmationMocks.show).toHaveBeenCalledOnce())

    setActiveGraph({
      alias: "space-b",
      kgID: "app_b_owner",
      status: "resolved",
      label: "Space B",
      canWrite: true,
      ready: true,
    })
    flush()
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
      name: "Download your data",
    })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)
    flush()
    await waitFor(() =>
      expect(passportMocks.startExport.mock.lastCall?.[0]).toBe("app_a_owner")
    )
    await waitFor(() => expect(download).toHaveAttribute("aria-busy", "true"))
    expect(download).not.toHaveAttribute("aria-label", "Download your data")
    expect(download.getAttribute("aria-label")).toBe(
      download.textContent?.trim()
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
      expect(passportMocks.download.mock.lastCall?.[0]).toBe("export-1")
    )
    expect(passportMocks.startExport).toHaveBeenCalledOnce()
  })

  it("asks to confirm, and exports for the account that confirmed", async () => {
    const owner = { uid: "owner" } as User
    const activeAuth = vi.spyOn(firebase, "getActiveAuth")
    onTestFinished(() => activeAuth.mockRestore())
    activeAuth.mockReturnValue({
      currentUser: owner,
    } as never)
    const confirmed = { uid: "owner", fresh: true } as unknown as User
    const ask = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ user: confirmed, passkeyProof: "proof" })
    onTestFinished(setConfirmIdentityHandler(ask))
    passportMocks.startExport.mockImplementation(async (_kg, _user, proof) =>
      proof
        ? { ok: { id: "export-1" } }
        : {
            err: new DittoHTTPError(428, "HTTP 428", {
              payload: { code: "recent_sign_in_required" },
            }),
          }
    )
    passportMocks.poll.mockResolvedValue({
      ok: { id: "export-1", status: "done", output_bytes: 3 },
    })
    passportMocks.download.mockResolvedValue({ ok: undefined })
    render(() => <ExportPassportCard />)
    const button = await screen.findByRole("button", {
      name: "Download your data",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() =>
      expect(ask).toHaveBeenCalledWith(owner, "account:export")
    )
    // Closing the window is not a failed export.
    await waitFor(() => expect(button).toBeEnabled())
    expect(screen.queryByRole("alert")).toBeNull()
    expect(passportMocks.poll).not.toHaveBeenCalled()

    fireEvent.click(button)
    await waitFor(() =>
      expect(passportMocks.download).toHaveBeenCalledWith("export-1", confirmed)
    )
    expect(passportMocks.startExport.mock.lastCall?.slice(1)).toEqual([
      confirmed,
      "proof",
    ])
    expect(passportMocks.poll).toHaveBeenCalledWith("export-1", {
      request: { user: confirmed },
    })
  })

  it("explains a failed export without the server's error text", async () => {
    passportMocks.startExport.mockResolvedValue({ ok: { id: "export-1" } })
    passportMocks.poll.mockResolvedValue({
      ok: {
        id: "export-1",
        status: "error",
        error: "upload export: s3 secret-bucket 403",
      },
    })
    render(() => <ExportPassportCard />)
    const download = await screen.findByRole("button", {
      name: "Download your data",
    })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn’t finish this export/
    )
    expect(screen.queryByText(/secret-bucket/)).toBeNull()
    expect(passportMocks.download).not.toHaveBeenCalled()
  })
})

function render(ui: () => JSX.Element) {
  return renderSolid(() => (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui()}
    </QueryClientProvider>
  ))
}
