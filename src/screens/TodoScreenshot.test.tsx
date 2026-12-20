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
import { CodeHandoff } from "./TodoSource"
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  fetch: vi.fn(),
  comment: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "alice" }) }),
}))
vi.mock("@/hooks/useTodos", () => ({
  useCommentTodo: () => ({ mutate: mocks.comment }),
}))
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
      `main/${id}/${graph}`,
      expect.objectContaining({ redirect: "error", cache: "no-store" })
    )
  )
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
    screen.getByRole("button", { name: "Draft in Ditto Code" })
  ).toBeDisabled()
  expect(screen.getByRole("status").textContent).toContain("Ditto issue key")
})
