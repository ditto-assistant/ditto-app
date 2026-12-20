import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import {
  boundedAttachment,
  parseScreenshot,
  ScreenshotPreview,
  ScreenshotUpload,
} from "./TodoScreenshot"
import { attachmentName, CodeHandoff, ImportedEvent } from "./TodoSource"
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  fetch: vi.fn(),
  comment: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  save: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "alice" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/components/code/codeComposer", () => ({
  CODE_NEW_TASK_DRAFT_AGENT: "code",
}))
vi.mock("@/components/code/codeModeState", () => ({ clearCodeTask: vi.fn() }))
vi.mock("@/lib/composerDrafts", () => ({
  readLocalDraft: mocks.read,
  writeLocalDraft: mocks.write,
  hasRestorableMeta: () => false,
}))
vi.mock("@/hooks/useTodos", () => ({
  useCommentTodo: () => ({ mutate: mocks.comment }),
}))
vi.mock("@/lib/artifactDownloads", () => ({ downloadBlob: mocks.save }))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: mocks.fetch }))
vi.mock("@/api/agentArtifacts", () => ({
  createAgentArtifact: mocks.create,
  agentArtifactContentPath: (agent: string, id: string, kg: string) =>
    [agent, id, kg].join("/"),
}))
const id = "f2c2ce99-0ed8-4403-86dd-0b88083ac1bc"
const graph = "app_eng_team"
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it("only recognizes a complete artifact ID", () => {
  expect(parseScreenshot("ditto-screenshot:" + id)).toBe(id)
  for (const suffix of ["?kg=main", "/other", " https://example.com"])
    expect(parseScreenshot("ditto-screenshot:" + id + suffix)).toBeUndefined()
})
it("uses the chosen Space and reuses a saved artifact when retrying", async () => {
  mocks.create.mockResolvedValue({ id, kgId: graph, contentType: "image/png" })
  mocks.comment
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({})
  render(() => <ScreenshotUpload graph={graph} todoId="issue" />)
  fireEvent.change(screen.getByLabelText("Upload screenshot"), {
    target: {
      files: [new File(["shot"], "private.png", { type: "image/png" })],
    },
  })
  await waitFor(() => expect(mocks.comment).toHaveBeenCalledTimes(1))
  expect(mocks.create).toHaveBeenCalledWith(
    expect.objectContaining({
      kg: graph,
      agentId: "main",
      contentBase64: "c2hvdA==",
    }),
    { user: { uid: "alice" } }
  )
  expect(mocks.comment).toHaveBeenCalledWith({
    id: "issue",
    body: "ditto-screenshot:" + id,
    expectedUserID: "alice",
  })
  fireEvent.click(screen.getByText("Retry linking saved screenshot"))
  await waitFor(() => expect(mocks.comment).toHaveBeenCalledTimes(2))
  expect(mocks.create).toHaveBeenCalledTimes(1)
})
it("does not fetch until requested and rejects non-raster content", async () => {
  mocks.fetch.mockResolvedValue(
    new Response("<html/>", { headers: { "Content-Type": "text/html" } })
  )
  render(() => <ScreenshotPreview graph={graph} artifactId={id} />)
  expect(mocks.fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("View screenshot"))
  await waitFor(() =>
    expect(mocks.fetch).toHaveBeenCalledWith(
      { uid: "alice" },
      expect.any(Function),
      expect.objectContaining({ redirect: "error", cache: "no-store" })
    )
  )
  expect(mocks.fetch.mock.calls[0][1]("alice")).toBe(`main/${id}/${graph}`)
  expect(screen.queryByRole("img")).toBeNull()
})
it("cancels an oversized stream without a length header", async () => {
  const cancel = vi.fn()
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(10 * 1024 * 1024))
      c.enqueue(new Uint8Array(1))
    },
    cancel,
  })
  mocks.fetch.mockResolvedValue(
    new Response(stream, { headers: { "Content-Type": "image/png" } })
  )
  render(() => <ScreenshotPreview graph={graph} artifactId={id} />)
  fireEvent.click(screen.getByText("View screenshot"))
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce())
  expect(screen.queryByRole("img")).toBeNull()
})

it("cancels chunked downloads when the cumulative response exceeds the limit", async () => {
  const cancel = vi.fn()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(3))
      controller.enqueue(new Uint8Array(2))
    },
    cancel,
  })
  await expect(boundedAttachment(new Response(stream), 4)).rejects.toThrow(
    "Invalid attachment size"
  )
  expect(cancel).toHaveBeenCalledOnce()
  expect(stream.locked).toBe(false)
})
it("explains why a provider reference cannot start a Code draft", () => {
  render(() => (
    <CodeHandoff graph={graph} alias="eng/team" issue="owner/repo#32" />
  ))
  expect(
    screen.getByRole("button", { name: "Ship in Ditto Code" })
  ).toBeDisabled()
  expect(screen.getByRole("status").textContent).toContain("Ditto issue key")
})

it("keeps safe file stems and derives the extension from the response type", () => {
  expect(attachmentName("../../screen shot.exe", "image/png")).toBe(
    "screen shot.png"
  )
  expect(attachmentName("../../report.exe", "application/octet-stream")).toBe(
    "report.bin"
  )
  expect(attachmentName("meeting.mov", "video/mp4")).toBe("meeting.mp4")
  expect(attachmentName("proof.pdf", "text/html")).toBe("attachment.bin")
  expect(attachmentName("CON.jpg", "image/jpeg")).toBe("attachment.jpg")
})
it("keeps imported screenshot markers private and accessible without redundant metadata", () => {
  const source = {
    provider: "jira",
    url: "https://example.atlassian.net/browse/QA-1",
    id: "ref",
  }
  render(() => (
    <ImportedEvent
      source={source}
      graph={graph}
      at=""
      body={"ditto-screenshot:" + id}
    />
  ))
  expect(screen.getByRole("button", { name: "View screenshot" })).toBeTruthy()
  expect(screen.queryByText("ditto-screenshot:" + id)).toBeNull()
  expect(mocks.fetch).not.toHaveBeenCalled()
})
it("does not render a download for ordinary imported discussion", () => {
  const source = {
    provider: "jira",
    url: "https://example.atlassian.net/browse/QA-1",
    id: "ref",
  }
  render(() => (
    <ImportedEvent
      source={source}
      graph={graph}
      at=""
      body="Ordinary discussion"
    />
  ))
  expect(screen.getByText("Ordinary discussion")).toBeTruthy()
  expect(screen.queryByRole("button")).toBeNull()
})

it("preserves occupied Space drafts and clears the warning after another tab removes the draft", async () => {
  mocks.read
    .mockReturnValueOnce({ prompt: "Existing work" })
    .mockReturnValue(null)
  render(() => <CodeHandoff graph={graph} alias="org/team" issue="ENG-3" />)
  fireEvent.click(screen.getByRole("button", { name: "Ship in Ditto Code" }))
  await screen.findByRole("status")
  expect(mocks.read).toHaveBeenCalledWith(
    expect.objectContaining({ kgID: graph, uid: "alice" })
  )
  expect(mocks.write).not.toHaveBeenCalled()
  window.dispatchEvent(new Event("storage"))
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
})

it("uses the authenticated API builder for downloads and preserves every byte", async () => {
  const source = {
    provider: "jira",
    url: "https://example.atlassian.net/browse/QA-1",
    id: "ref",
    artifactId: id,
    fileName: "test.png",
  }
  const original = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 255])
  mocks.fetch.mockResolvedValueOnce(
    new Response(original, { headers: { "content-type": "image/png" } })
  )
  render(() => (
    <ImportedEvent source={source} graph={graph} at="" body="Review this" />
  ))
  fireEvent.click(screen.getByRole("button", { name: "test.png" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  const [actor, build] = mocks.fetch.mock.calls[0]
  expect(actor.uid).toBe("alice")
  expect(build("alice")).toBe(`main/${id}/${graph}`)
  expect(
    new Uint8Array(await mocks.save.mock.calls[0][0].arrayBuffer())
  ).toEqual(original)
})

it("shows a safe download for a migrated binary without rendering its raw file caption", () => {
  const fileName = "../../slides\u202E.png"
  const source = {
    provider: "jira",
    url: "https://example.atlassian.net/browse/QA-1",
    id: "file",
    artifactId: id,
    fileName,
  }
  render(() => (
    <ImportedEvent
      source={source}
      graph={graph}
      at=""
      body={"Attachment: " + fileName}
    />
  ))
  expect(screen.getByRole("button", { name: "slides.png" })).toBeTruthy()
  expect(screen.queryByText(/Attachment:/)).toBeNull()
  expect(screen.queryByText("View screenshot")).toBeNull()
  expect(mocks.fetch).not.toHaveBeenCalled()
})
