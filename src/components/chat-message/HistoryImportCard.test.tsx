/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { strToU8, zipSync } from "fflate"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import type { FetchDittoAPIOptions } from "@/lib/fetchDittoAPI"
import type { HistoryImportProps } from "./useHistoryImport"
import HistoryImportCard from "./HistoryImportCard"
import { hasHistoryImport } from "./historyImportSession"

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  accepted: true,
  ensure: vi.fn(),
  track: vi.fn(),
  newChat: vi.fn(),
  dismiss: vi.fn(),
  consumed: vi.fn(),
}))
const personal = {
  ready: true,
  canWrite: true,
  alias: "main",
  status: "main",
  kgID: "",
  label: "Personal Space",
} as const
const [graph, setGraph] = createSignal<ActiveGraphState>(personal)
const [user, setUser] = createSignal({ uid: "one" })
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user, isCurrentPrincipal: () => true }),
}))
vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphState: () => graph,
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    hasAccepted: () => mocks.accepted,
    ensureAIDataConsent: mocks.ensure,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPI: mocks.request,
}))
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

const scope = "one/main/chat"
const archive = () =>
  new File(
    [zipSync({ "conversations.json": strToU8("[]") }).slice()],
    "private-export.zip"
  )
const sources = {
  ok: [
    { id: "chatgpt", label: "ChatGPT" },
    { id: "paste", label: "Paste" },
  ],
}
const preview = {
  id: "job-1",
  kind: "import",
  vendor: "chatgpt",
  status: "preview_ready",
  counts: { memories: 7, sessions: 3, flagged: 1 },
  sample: [
    {
      title: "Autumn project",
      snippet: "<img src=x> private sample",
      memories: 3,
    },
  ],
  imported: 0,
  skipped: 0,
  errors: 0,
}
const done = { ...preview, status: "done", imported: 5, skipped: 2 }
const base = "/api/v5/passport/jobs/job-1"
function mount(overrides: Partial<HistoryImportProps> = {}) {
  return render(() => (
    <HistoryImportCard
      scope={scope}
      initialVendor="chatgpt"
      isCurrent={() => true}
      onDismiss={mocks.dismiss}
      onNewChat={mocks.newChat}
      onFileConsumed={mocks.consumed}
      {...overrides}
    />
  ))
}
const click = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name }))
  flush()
}
const requests = () => mocks.request.mock.calls.map(([url]) => url)
const opts = (call: number) =>
  mocks.request.mock.calls[call][2] as FetchDittoAPIOptions

beforeEach(() => {
  vi.resetAllMocks()
  setGraph(personal)
  setUser({ uid: "one" })
  mocks.accepted = true
  mocks.request.mockResolvedValueOnce(sources)
  flush()
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
})

describe("private history import", () => {
  it("holds a drop for preview, cancels without writing, then resumes after reload and commits once", async () => {
    mocks.request
      .mockResolvedValueOnce({ ok: { ...preview, status: "parsing" } })
      .mockResolvedValueOnce({ ok: preview })
      .mockResolvedValueOnce(sources)
      .mockResolvedValueOnce({ ok: preview })
      .mockResolvedValueOnce({ ok: { ...preview, status: "committing" } })
      .mockResolvedValueOnce({ ok: done })
    const file = archive()
    const first = mount({ initialFile: file })
    await screen.findByText("private-export.zip")
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    await click("Preview import")
    await screen.findByText("3 sessions · 7 memories")
    expect(opts(1).method).toBe("POST")
    expect((opts(1).body as FormData).get("file")).toMatchObject({
      name: file.name,
      size: file.size,
    })
    expect(opts(1).user?.uid).toBe("one")
    expect(mocks.consumed).toHaveBeenCalledOnce()
    expect(screen.getByText(/redacted possible secrets/)).toBeTruthy()
    expect(screen.getByText(/saved permanently/)).toBeTruthy()
    fireEvent.click(screen.getByText("Autumn project"))
    expect(screen.getByText("<img src=x> private sample")).toBeTruthy()
    expect(first.container.querySelector("img")).toBeNull()
    await click("Cancel")
    await screen.findByText("Import cancelled")
    expect(screen.queryByText("Autumn project")).toBeNull()
    expect(hasHistoryImport(scope)).toBe(true)
    expect(hasHistoryImport("another/main/chat")).toBe(false)
    expect(hasHistoryImport("one/main/other")).toBe(false)
    expect(JSON.stringify(sessionStorage)).not.toMatch(
      /private|Autumn|zip|memories/
    )
    first.unmount()
    mount()
    await click("Resume preview")
    const confirm = await screen.findByRole("button", {
      name: "Import 7 memories",
    })
    expect(requests()).toEqual([
      "/api/v5/passport/vendors",
      "/api/v5/passport/import?vendor=chatgpt",
      base,
      "/api/v5/passport/vendors",
      base,
    ])
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await screen.findByText("5 imported · 2 duplicates skipped · 0 errors")
    expect(requests().filter((url) => url.endsWith("/commit"))).toEqual([
      base + "/commit",
    ])
    expect(opts(5).body).toBeUndefined()
    expect(opts(5).user?.uid).toBe("one")
    expect(JSON.stringify(mocks.track.mock.calls)).not.toMatch(
      /private|Autumn|zip|job-1/
    )
    await click("Try a new chat")
    expect(mocks.newChat).toHaveBeenCalledWith("chatgpt")
    expect(hasHistoryImport(scope)).toBe(false)
  })

  it("recovers a lost commit response by checking the same job without another write", async () => {
    mocks.request
      .mockResolvedValueOnce({ ok: preview })
      .mockResolvedValueOnce({ err: new Error("PRIVATE-VALUE") })
      .mockResolvedValueOnce({ ok: done })
    mount({ initialFile: archive(), autoPreview: true })
    await click("Import 7 memories")
    await screen.findByRole("alert")
    expect(screen.queryByText(/PRIVATE-VALUE/)).toBeNull()
    await click("Retry")
    await screen.findByText("Import complete")
    expect(requests().slice(-2)).toEqual([base + "/commit", base])
  })

  it("requires AI processing consent and drops a stale grant after a Space change", async () => {
    mocks.accepted = false
    let grant!: (accepted: boolean) => void
    mocks.ensure.mockReturnValue(
      new Promise<boolean>((resolve) => {
        grant = resolve
      })
    )
    mount({ initialFile: archive(), autoPreview: true })
    await waitFor(() => expect(mocks.ensure).toHaveBeenCalledWith("chat_send"))
    setGraph({
      ...personal,
      status: "resolved",
      alias: "company",
      kgID: "company",
    })
    flush()
    grant(true)
    await screen.findByText(/Return to the original chat/)
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
  })

  it("hides the preview and invalidates its action on account change", async () => {
    mocks.request.mockResolvedValueOnce({ ok: preview })
    mount({ initialFile: archive(), autoPreview: true })
    const action = await screen.findByRole("button", {
      name: "Import 7 memories",
    })
    setUser({ uid: "two" })
    flush()
    fireEvent.click(action)
    expect(screen.queryByText("Autumn project")).toBeNull()
    expect(requests()).toHaveLength(2)
  })

  it("offers a picker, rejects wrong types and never accepts a skill archive", async () => {
    mount()
    const picker = await screen.findByLabelText("Choose export")
    fireEvent.change(picker, {
      target: { files: [new File(["x"], "wrong.pdf")] },
    })
    await click("Preview import")
    await screen.findByText(/Choose the original ZIP/)
    fireEvent.change(picker, {
      target: {
        files: [
          new File(
            [zipSync({ "feature/SKILL.md": strToU8("skill") }).slice()],
            "project.zip"
          ),
        ],
      },
    })
    await click("Preview import")
    await screen.findByText(/Skills belong/)
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
  })

  it("stops before reading a file above the Passport limit", async () => {
    const file = archive()
    Object.defineProperty(file, "size", { value: 200 * 1024 * 1024 + 1 })
    const read = vi.spyOn(file, "slice")
    mount({ initialFile: file, autoPreview: true })
    await screen.findByText(/upload limit is 200 MB/)
    expect(read).not.toHaveBeenCalled()
    expect(requests()).toHaveLength(1)
  })

  it("never submits a source the backend has not enabled", async () => {
    mount({
      initialFile: archive(),
      initialVendor: "gemini",
      autoPreview: true,
    })
    await screen.findByText(/source is unavailable/)
    expect(screen.queryByRole("button", { name: "Preview import" })).toBeNull()
    expect(requests()).toHaveLength(1)
  })

  it("aborts an interrupted upload and offers a new picker on reload without auto-uploading", async () => {
    let complete!: (result: unknown) => void
    mocks.request
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve
        })
      )
      .mockResolvedValueOnce(sources)
    const first = mount({ initialFile: archive(), autoPreview: true })
    await waitFor(() => expect(requests()).toHaveLength(2))
    first.unmount()
    expect(opts(1).signal?.aborted).toBe(true)
    complete({ ok: preview })
    mount()
    await screen.findByText(/upload was interrupted/)
    expect(screen.queryByText("Autumn project")).toBeNull()
    expect(requests()).toHaveLength(3)
    await click("Cancel")
    expect(hasHistoryImport(scope)).toBe(false)
    expect(mocks.dismiss).toHaveBeenCalledOnce()
  })

  it("shows failed job counts without rendering the parser's error or offering a commit", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: { ...preview, status: "error", errors: 1, error: "PRIVATE REPORT" },
    })
    mount({ initialFile: archive(), autoPreview: true })
    await screen.findByText("Import failed")
    expect(screen.queryByText(/PRIVATE REPORT/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Import 7 memories" })
    ).toBeNull()
    await click("Choose another export")
    await screen.findByLabelText("Choose export")
    expect(hasHistoryImport(scope)).toBe(false)
    expect(requests()).toHaveLength(2)
  })

  it("uses Passport for fenced pasted data and handles a duplicate-only receipt without confirmation", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: { ...done, vendor: "paste", imported: 0, skipped: 7 },
    })
    mount({ initialVendor: "paste" })
    const field = await screen.findByLabelText(
      "Paste exported memories as JSON"
    )
    const json =
      '{"vendor":"paste","memories":[{"prompt":"Question","response":"PRIVATE"}]}'
    fireEvent.input(field, {
      target: { value: "Here you go\n```json\n" + json + "\n```" },
    })
    await click("Preview import")
    await screen.findByText("Already imported")
    expect(requests()).toEqual([
      "/api/v5/passport/vendors",
      "/api/v5/passport/import?vendor=paste",
    ])
    expect((opts(1).body as FormData).get("file")).toMatchObject({
      size: json.length,
    })
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain("PRIVATE")
  })
})
