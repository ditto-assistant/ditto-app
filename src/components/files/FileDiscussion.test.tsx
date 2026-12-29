/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { DocumentAssistantRequest } from "@/api/documentAssistant"
import { DocumentAssistantValidationError } from "@/lib/documentAssistant"
import { DittoHTTPError } from "@/types/errors"
import FileDiscussion from "./FileDiscussion"

const api = vi.hoisted(() => ({
  recent: vi.fn(),
  list: vi.fn(),
  read: vi.fn(),
  ask: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}))
vi.mock("@/api/userDrafts", () => ({
  saveAgentDraft: vi.fn(),
  deleteAgentDraft: vi.fn(),
}))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: api.ask,
}))
vi.mock("@/api/agentArtifacts", () => ({
  listRecentArtifactsPage: api.recent,
  listAgentArtifactsPage: api.list,
  readAgentArtifactDetail: api.read,
  readAgentArtifact: api.read,
  createAgentArtifact: api.create,
  updateAgentArtifactContent: api.update,
}))
vi.mock("@/api/artifactShares", () => ({ getAgentArtifactShareState: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "file-user", displayName: "Alice" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "team",
}))
const file = {
  id: "report",
  kgId: "team",
  agentId: "main",
  revision: 2,
  title: "Report",
  fileType: "html",
} as AgentArtifact
const mount = (canWrite = true) =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <FileDiscussion
        file={file}
        canWrite={canWrite}
        spaceName="Team"
        onClose={() => {}}
      />
    </QueryClientProvider>
  ))
const enter = async (name: string, value: string) =>
  fireEvent.input(await screen.findByRole("textbox", { name }), {
    target: { value },
  })
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }))

beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue({ total: 0, items: [] })
  api.read.mockResolvedValue({
    artifact: file,
    content: "Our launch",
    revision: 2,
  })
  api.create.mockResolvedValue({ id: "new" })
  api.ask.mockImplementation(async (input: DocumentAssistantRequest) => {
    input.onText?.("Answer")
    return "Answer here"
  })
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("File discussion", () => {
  it("keeps a private question separate from the shared draft, including on remount", async () => {
    const panel = mount()
    await enter("Shared reply", "Shared draft")
    await click("Ask Ditto privately")
    await enter("Private question", "Private draft")
    panel.unmount()
    mount()
    expect(
      await screen.findByRole("textbox", { name: "Shared reply" })
    ).toHaveValue("Shared draft")
    await click("Ask Ditto privately")
    expect(
      await screen.findByRole("textbox", { name: "Private question" })
    ).toHaveValue("Private draft")
    expect(api.ask).not.toHaveBeenCalled()
    expect(api.create).not.toHaveBeenCalled()
  })
  it("requires explicit review and a separate post before sharing an answer", async () => {
    mount()
    await click("Ask Ditto privately")
    await enter("Private question", "What changed?")
    await click("Ask Ditto")
    expect(await screen.findByText("Answer here")).toBeVisible()
    expect(api.ask.mock.calls[0][0]).not.toHaveProperty("json")
    expect(api.read).toHaveBeenCalledWith("main", "report", "team")
    await click("Add answer to reply draft")
    expect(api.create).not.toHaveBeenCalled()
    await click("Post to Space")
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1))
    const entry = api.create.mock.calls[0][0].content
    expect(entry).toContain("Answer here")
    expect(entry).not.toContain("What changed?")
  })
  it.each([
    [
      "the help isn't available",
      new DittoHTTPError(503, "HTTP 503: raw words", {
        payload: { code: "prompt_unavailable", message: "raw words" },
      }),
      "The AI help isn't available right now. Please try again in a few minutes.",
    ],
    [
      "the answer broke off",
      new DocumentAssistantValidationError("response_incomplete"),
      "The response was cut off",
    ],
    [
      "the session has ended",
      Object.assign(new Error("raw words"), {
        code: "auth/user-token-expired",
      }),
      "Sign in again to continue.",
    ],
  ])("offers no half answer when %s", async (_name, failure, words) => {
    api.ask.mockImplementationOnce(async (input: DocumentAssistantRequest) => {
      input.onText?.("Half an ans")
      await Promise.resolve()
      throw failure
    })
    mount()
    await click("Ask Ditto privately")
    await enter("Private question", "What changed?")
    await click("Ask Ditto")
    expect(await screen.findByRole("alert")).toHaveTextContent(words)
    expect(screen.queryByText(/Half an ans|raw words|503/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Add answer to reply draft" })
    ).toBeNull()
    expect(
      await screen.findByRole("textbox", { name: "Private question" })
    ).toHaveValue("What changed?")
  })
  it("renders an acknowledged reply before the list refresh returns", async () => {
    api.create.mockResolvedValueOnce({ id: "new", revision: 1 })
    mount()
    await enter("Shared reply", "Confirmed reply")
    api.list.mockImplementationOnce(() => new Promise(() => {}))
    await click("Post to Space")
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Shared reply" })).toHaveValue(
        ""
      )
    )
    expect(await screen.findByText(/Confirmed reply/)).toBeVisible()
  })
  it("preserves a reply after a competing write", async () => {
    api.create.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mount()
    await enter("Shared reply", "Keep this")
    await click("Post to Space")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Someone changed"
    )
    expect(screen.getByRole("textbox", { name: "Shared reply" })).toHaveValue(
      "Keep this"
    )
    expect(api.create).toHaveBeenCalledTimes(1)
  })
  it("keeps viewers in read-only mode", async () => {
    mount(false)
    await click("Space notes")
    expect(await screen.findByText("You have read-only access.")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Post to Space" })).toBeNull()
  })
  it.each([false, true])(
    "uses only selected Space revisions and rejects stale sources (changed=%s)",
    async (changed) => {
      const ref = {
        ...file,
        id: "other",
        path: "Launch.md",
        artifactType: "markdown",
        fileType: "markdown",
      }
      api.recent.mockResolvedValue({
        items: [
          ref,
          { ...ref, id: "elsewhere", path: "Secret.md", kgId: "another" },
        ],
      })
      api.read.mockImplementation(async (_agent: string, id: string) =>
        id === "other"
          ? { artifact: ref, revision: changed ? 3 : 2, content: "Comparison" }
          : { artifact: file, revision: 2, content: "Original" }
      )
      mount()
      await click("Ask Ditto privately")
      await fireEvent.click(
        await screen.findByText("Compare with other files in this Space")
      )
      await click("Search")
      await click("+ Launch.md · v2")
      expect(screen.queryByText(/Secret.md/)).toBeNull()
      await enter("Private question", "Compare")
      await click("Ask Ditto")
      if (changed) {
        expect(await screen.findByRole("alert")).toHaveTextContent("reselect")
        expect(api.ask).not.toHaveBeenCalled()
      } else {
        await screen.findByText("Answer here")
        expect(
          JSON.parse(api.ask.mock.calls[0][0].prompt).references
        ).toMatchObject([
          { path: "Launch.md", revision: 2, text: "Comparison" },
        ])
      }
    }
  )
})
