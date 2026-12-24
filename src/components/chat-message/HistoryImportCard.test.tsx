/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_PASSPORT_UPLOAD_BYTES } from "@/api/passport"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import type { FetchDittoAPIOptions } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"
import type { HistoryImportProps } from "./useHistoryImport"
import HistoryImportCard from "./HistoryImportCard"
import { hasHistoryImport, rememberHistoryImport } from "./historyImportSession"

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  unlock: vi.fn(),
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
vi.mock("@/api/passport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/passport")>()),
  unlockPassport: mocks.unlock,
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPI: mocks.request,
}))
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

const scope = "one/main/chat"
const archive = () =>
  new File(
    [
      zipSync({
        "conversations.json": strToU8('[{"title":"Garden","mapping":{}}]'),
        "conversations-001.json": strToU8(
          '[{"title":"Excluded","mapping":{}}]'
        ),
        "user.json": strToU8('{"bio":"PRIVATE"}'),
      }).slice(),
    ],
    "private-export.zip"
  )
const sources = {
  ok: [
    { id: "chatgpt", label: "ChatGPT" },
    { id: "paste", label: "Paste" },
    { id: "claude", label: "Claude" },
    { id: "google_keep", label: "Google Keep" },
    { id: "ditto", label: "Ditto" },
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
async function selectGarden() {
  fireEvent.click(await screen.findByRole("checkbox", { name: "Garden" }))
  flush()
  await click("Upload 1 for preview")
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
  it("does not upload a ChatGPT archive as Claude", async () => {
    mount({
      initialFile: archive(),
      initialVendor: "claude",
      autoPreview: true,
    })
    await screen.findByRole("alert")
    expect(requests()).toHaveLength(1)
  })

  it("cancels automatic preview locally without an upload", async () => {
    mount({ initialFile: archive(), autoPreview: true })
    await screen.findByText("0 of 2 selected")
    await click("Cancel")
    await screen.findByText("Preview import")
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    expect(hasHistoryImport(scope)).toBe(false)
  })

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
    expect(await screen.findByText("0 of 2 selected")).toBeTruthy()
    expect(requests()).toHaveLength(1)
    await selectGarden()
    await screen.findByText("3 sessions · 7 memories")
    expect(opts(1).method).toBe("POST")
    const uploaded = (opts(1).body as FormData).get("file") as File
    const entries = unzipSync(new Uint8Array(await uploaded.arrayBuffer()))
    expect(Object.keys(entries)).toEqual(["conversations.json"])
    expect(JSON.parse(strFromU8(entries["conversations.json"]))).toEqual([
      { title: "Garden", mapping: {} },
    ])
    expect(opts(1).user?.uid).toBe("one")
    expect(mocks.consumed).toHaveBeenCalledOnce()
    expect(
      screen.getByText(/redacted possible secrets in 1 memory\./)
    ).toBeTruthy()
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
    await selectGarden()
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
    await selectGarden()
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
    await selectGarden()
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

  it("previews only JSON notes from an extracted Keep folder", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: { ...preview, vendor: "google_keep" },
    })
    mount({ initialVendor: "google_keep" })
    const picker = await screen.findByLabelText("Choose folder")
    const files = [
      "List.json",
      "Note.JSON",
      "List.html",
      "photo.jpg",
      "secret.txt",
      ".hidden/file.json",
    ].map((name) => {
      const file = new File(["{}"], name)
      Object.defineProperty(file, "webkitRelativePath", {
        value: "Keep/" + name,
      })
      return file
    })
    fireEvent.change(picker, { target: { files } })
    await screen.findByText("history.zip")
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    await click("Preview import")
    await screen.findByText("Review your history")
    expect(requests()[1]).toBe("/api/v5/passport/import?vendor=google_keep")
    const zipped = (opts(1).body as FormData).get("file") as File
    expect(
      Object.keys(unzipSync(new Uint8Array(await zipped.arrayBuffer()))).sort()
    ).toEqual(["Keep/List.json", "Keep/Note.JSON"])
  })

  it("prepares a size-limited Claude folder locally and previews only supported files", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: { ...preview, vendor: "claude" },
    })
    mount()
    const source = await screen.findByRole("combobox")
    expect(screen.queryByLabelText("Choose folder")).toBeNull()
    fireEvent.change(source, { target: { value: "claude" } })
    const picker = await screen.findByLabelText("Choose folder")
    const huge = new File(["x"], "large.jsonl")
    Object.defineProperty(huge, "size", {
      value: MAX_PASSPORT_UPLOAD_BYTES + 1,
    })
    const read = vi.spyOn(huge, "arrayBuffer")
    fireEvent.change(picker, { target: { files: [huge] } })
    await screen.findByText(/Choose a smaller folder/)
    expect(read).not.toHaveBeenCalled()

    const transcript = new File(["{}"], "session.jsonl")
    Object.defineProperty(transcript, "webkitRelativePath", {
      value: "Project/session.jsonl",
    })
    const files = [
      transcript,
      new File(["private"], "notes.md"),
      new File(["{}"], ".hidden.json"),
    ]
    fireEvent.change(picker, { target: { files } })
    await screen.findByText("history.zip")
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    await click("Preview import")
    await screen.findByText("Review your history")
    expect(requests()[1]).toBe("/api/v5/passport/import?vendor=claude")
    const zipped = (opts(1).body as FormData).get("file") as File
    const entries = unzipSync(new Uint8Array(await zipped.arrayBuffer()))
    expect(Object.keys(entries)).toEqual(["Project/session.jsonl"])
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain("Project")
  })

  it("stops before reading a file above the Passport limit", async () => {
    const file = archive()
    Object.defineProperty(file, "size", {
      value: MAX_PASSPORT_UPLOAD_BYTES + 1,
    })
    const read = vi.spyOn(file, "slice")
    mount({ initialFile: file, autoPreview: true })
    const limit = formatBytes(MAX_PASSPORT_UPLOAD_BYTES)
    expect((await screen.findByRole("alert")).textContent).toContain(limit)
    expect(screen.getByText(/Request a data export/).textContent).toContain(
      limit
    )
    expect(read).not.toHaveBeenCalled()
    expect(requests()).toHaveLength(1)
  })

  it("waits for AI consent before unlocking and rejects an oversized unlocked passport before upload", async () => {
    const file = new File(
      [zipSync({ "encrypted-passport.json": strToU8("{}") }).slice()],
      "passport.zip"
    )
    const unlocked = archive()
    Object.defineProperty(unlocked, "size", {
      value: MAX_PASSPORT_UPLOAD_BYTES + 1,
    })
    mocks.accepted = false
    mocks.ensure.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    mocks.unlock.mockResolvedValueOnce({ ok: unlocked })
    mount({ initialFile: file, initialVendor: "ditto" })
    fireEvent.input(await screen.findByLabelText(/Vault password/), {
      target: { value: "synthetic" },
    })
    await click("Preview import")
    await screen.findByText(/Allow AI processing/)
    expect(mocks.unlock).not.toHaveBeenCalled()
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    await click("Preview import")
    const error = await screen.findByText(/Choose a smaller export/)
    expect(error.textContent).toContain(formatBytes(MAX_PASSPORT_UPLOAD_BYTES))
    expect(mocks.unlock).toHaveBeenCalledOnce()
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
    expect(hasHistoryImport(scope)).toBe(false)
    expect(mocks.track).not.toHaveBeenCalled()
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

  it("clears the interrupted-upload marker after a rejected upload", async () => {
    mocks.request
      .mockResolvedValueOnce({ err: new DittoHTTPError(413, "PRIVATE") })
      .mockResolvedValueOnce(sources)
    const first = mount({ initialFile: archive(), autoPreview: true })
    await selectGarden()
    await screen.findByRole("alert")
    expect(hasHistoryImport(scope)).toBe(false)
    expect(screen.queryByText(/PRIVATE/)).toBeNull()
    first.unmount()
    mount()
    await screen.findByLabelText("Choose export")
    expect(screen.queryByText(/upload was interrupted/)).toBeNull()
  })

  it.each(["throw", "return"])(
    "keeps the interrupted marker after a lost upload response (%s)",
    async (mode) => {
      const error = new TypeError("Failed to fetch")
      if (mode === "throw") mocks.request.mockRejectedValueOnce(error)
      else mocks.request.mockResolvedValueOnce({ err: error })
      mocks.request.mockResolvedValueOnce(sources)
      const first = mount({ initialFile: archive(), autoPreview: true })
      await selectGarden()
      await screen.findByRole("alert")
      expect(hasHistoryImport(scope)).toBe(true)
      first.unmount()
      mount()
      await screen.findByText(/upload was interrupted/)
      expect(requests()).toHaveLength(3)
    }
  )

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
    await selectGarden()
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

  it("stops an uncertain status check without claiming a write was cancelled", async () => {
    rememberHistoryImport(scope, { jobID: preview.id })
    mocks.request
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce({ ok: done })
    mount()
    await click("Stop checking")
    expect(opts(1).signal?.aborted).toBe(true)
    expect(screen.queryByText(/No memories were saved/)).toBeNull()
    await click("Retry")
    await screen.findByText("Import complete")
    expect(requests()).toEqual(["/api/v5/passport/vendors", base, base])
  })

  it("shows failed job counts without rendering the parser's error or offering a commit", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: {
        ...preview,
        status: "error",
        errors: 1,
        error: "passport: parse failed: PRIVATE REPORT",
      },
    })
    mount({ initialFile: archive(), autoPreview: true })
    await selectGarden()
    await screen.findByText("Import failed")
    expect(screen.getByRole("alert").textContent).toContain("couldn’t read")
    expect(screen.queryByText(/PRIVATE REPORT/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Import 7 memories" })
    ).toBeNull()
    await click("Choose another export")
    await screen.findByLabelText("Choose export")
    expect(hasHistoryImport(scope)).toBe(false)
    expect(requests()).toHaveLength(2)
  })

  it.each([
    ['{"vendor":"paste","memories":[{"prompt":"PRIVATE"}', /complete JSON/],
    ["PRIVATE prose without JSON", /complete JSON/],
    ['{"memories":[PRIVATE]}', /Check the JSON/],
    [
      'Import this skill {"vendor":"paste","memories":[{"prompt":"PRIVATE"}]}',
      /Import skills separately/,
    ],
  ] as const)(
    "keeps invalid or mixed manual pastes local: %s",
    async (value, explanation) => {
      mount({ initialVendor: "paste" })
      const field = await screen.findByLabelText(
        "Paste exported memories as JSON"
      )
      fireEvent.input(field, { target: { value } })
      await click("Preview import")
      expect((await screen.findByRole("alert")).textContent).toMatch(
        explanation
      )
      expect(requests()).toEqual(["/api/v5/passport/vendors"])
      expect(mocks.track).not.toHaveBeenCalled()
    }
  )

  it("wraps a ChatGPT paste and preserves the original text for retry", async () => {
    mocks.request
      .mockResolvedValueOnce({ err: new DittoHTTPError(503, "offline") })
      .mockResolvedValueOnce({ ok: preview })
    mount({ initialVendor: "paste" })
    const field = "Paste exported memories as JSON"
    const json = '{"mapping":{},"current_node":"node"}'
    const value = "My export\n```json\n" + json + "\n```"
    fireEvent.input(await screen.findByLabelText(field), { target: { value } })
    await click("Preview import")
    await click("Select all 1")
    await click("Upload 1 for preview")
    await screen.findByRole("alert")
    expect((screen.getByLabelText(field) as HTMLTextAreaElement).value).toBe(
      value
    )
    await click("Preview import")
    await click("Select all 1")
    await click("Upload 1 for preview")
    await screen.findByText("Review your history")
    expect(requests().slice(1)).toEqual([
      "/api/v5/passport/import?vendor=chatgpt",
      "/api/v5/passport/import?vendor=chatgpt",
    ])
    const zipped = (opts(2).body as FormData).get("file") as File
    const entries = unzipSync(new Uint8Array(await zipped.arrayBuffer()))
    expect(strFromU8(entries["conversations.json"])).toBe("[" + json + "]")
  })

  it("keeps every recognized Claude transcript record in the card paste", async () => {
    mocks.request.mockResolvedValueOnce({
      ok: { ...preview, vendor: "claude" },
    })
    mount({ initialVendor: "paste" })
    const value = [
      '{"sessionId":"s","uuid":"a","type":"user"}',
      '{"sessionId":"s","uuid":"b","type":"assistant"}',
    ].join("\n")
    const field = await screen.findByLabelText(
      "Paste exported memories as JSON"
    )
    fireEvent.input(field, { target: { value } })
    await click("Preview import")
    await screen.findByText("Review your history")
    expect(requests()[1]).toBe("/api/v5/passport/import?vendor=claude")
    expect(await ((opts(1).body as FormData).get("file") as File).text()).toBe(
      value
    )
  })

  it("keeps disabled provider data in the card without falling back to Paste", async () => {
    mount({ initialVendor: "paste" })
    const value = '[{"header":"Gemini Apps"}]'
    const field = await screen.findByLabelText(
      "Paste exported memories as JSON"
    )
    fireEvent.input(field, { target: { value } })
    await click("Preview import")
    await screen.findByText(/source is unavailable/)
    expect((field as HTMLTextAreaElement).value).toBe(value)
    expect(requests()).toEqual(["/api/v5/passport/vendors"])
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
      '{"vendor":"paste","memories":[{"prompt":"Import this skill","response":"PRIVATE"}]}'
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
