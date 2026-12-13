import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import type { ContentV2 } from "@/api/getMemories"
import { clearHydratedChatCardStates } from "@/lib/chatCardState"
import { clearAllGenUIDrafts } from "@/lib/genUIDrafts"
import MessagePartsRenderer, { samePartContent } from "./MessagePartsRenderer"

// A send draft being edited in the chat feed keeps its field, and with it the
// phone keyboard, when the turn is refreshed into equal copies of its parts.
// The app's QueryClient has structural sharing off, so every refetch or cache
// rewrite of a turn delivers new part objects even when nothing changed.

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: api.get }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: vi.fn(() => false),
    viewMemory: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

const discordRow = (approvalId: string, text: string): ToolApproval => ({
  id: approvalId,
  status: "pending",
  toolName: "discord_send_message",
  toolTitle: "Send message",
  summary: "",
  arguments: { account_id: "acct-1", channel_id: "chan-1", text },
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  presentation: {
    kind: "connected_send",
    provider: "discord",
    recipient: "#releases",
    text,
    editable: true,
    editableFields: ["text"],
    maxLength: 2000,
    destinationKind: "channel",
  },
})

const draftTurn = (
  approvalId = "approval-1",
  text = "Cut v2.4 today"
): ContentV2[] => [
  {
    type: "tool_call",
    content: "",
    toolCall: {
      id: `call-${approvalId}`,
      name: "discord_send_message",
      args: JSON.stringify({ text }),
    },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: `call-${approvalId}`,
      output: JSON.stringify({
        kind: "tool_approval_proposal",
        approvalId,
        spec: {
          approvalId,
          toolName: "discord_send_message",
          expiresAt: "2099-01-01T00:00:00Z",
          arguments: { text },
        },
      }),
    },
  },
  { type: "text", content: "Here is the draft for #releases." },
]

const draftField = () =>
  document.querySelector<HTMLTextAreaElement>("textarea[data-telegram-message]")

function renderTurn(initial: ContentV2[]) {
  const [parts, setParts] = createSignal<ContentV2[]>(initial)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="out"
        compactAssistant
        answerBubble
        hideToolDetails
      />
    </QueryClientProvider>
  ))
  return setParts
}

async function editDraft(text: string) {
  const field = await waitFor(() => {
    flush()
    const found = draftField()
    if (!found) throw new Error("the draft field has not rendered")
    return found
  })
  field.focus()
  field.value = text
  field.dispatchEvent(new InputEvent("input", { bubbles: true }))
  flush()
  return field
}

beforeEach(() => {
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
  sessionStorage.clear()
  api.get.mockImplementation(async (path: string) =>
    path.includes("approval-2")
      ? discordRow("approval-2", "Ship the hotfix")
      : discordRow("approval-1", "Cut v2.4 today")
  )
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  clearHydratedChatCardStates()
  clearAllGenUIDrafts()
  sessionStorage.clear()
})

describe("a send draft being edited in the chat feed", () => {
  it("keeps its focused field when the turn is refreshed into equal parts", async () => {
    const setParts = renderTurn(draftTurn())
    const field = await editDraft("Cut v2.4 at 3pm ET")
    expect(document.activeElement).toBe(field)

    // A history refetch: the same turn, every part a new object.
    setParts(structuredClone(draftTurn()))
    flush()

    expect(draftField()).toBe(field)
    expect(field.isConnected).toBe(true)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe("Cut v2.4 at 3pm ET")

    // And again, as a second refresh during the same edit.
    await editDraft("Cut v2.4 at 3:30pm ET")
    setParts(structuredClone(draftTurn()))
    flush()
    expect(draftField()).toBe(field)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe("Cut v2.4 at 3:30pm ET")
  })

  it("still draws a different draft when the part really changed", async () => {
    const setParts = renderTurn(draftTurn())
    const field = await editDraft("Cut v2.4 at 3pm ET")

    setParts(draftTurn("approval-2", "Ship the hotfix"))
    flush()

    const next = await waitFor(() => {
      flush()
      const found = draftField()
      if (!found || found === field) throw new Error("still the old draft")
      return found
    })
    expect(next.value).toBe("Ship the hotfix")
  })
})

describe("samePartContent", () => {
  it("compares parts by content, not identity", () => {
    const part = draftTurn()[1]
    expect(samePartContent(part, structuredClone(part))).toBe(true)
    expect(
      samePartContent(
        { a: 1, b: [1, { c: "x" }] },
        { b: [1, { c: "x" }], a: 1 }
      )
    ).toBe(true)
    // An absent field and an undefined one are the same part.
    expect(samePartContent({ a: 1, b: undefined }, { a: 1 })).toBe(true)
  })

  it("notices any difference", () => {
    const part = draftTurn()[1]
    expect(samePartContent(part, draftTurn("approval-2")[1])).toBe(false)
    expect(samePartContent({ a: [1, 2] }, { a: [1, 2, 3] })).toBe(false)
    expect(samePartContent({ a: [1] }, { a: { 0: 1 } })).toBe(false)
    expect(samePartContent({ a: null }, { a: {} })).toBe(false)
    expect(samePartContent({ a: 1 }, { a: 1, b: 2 })).toBe(false)
  })
})
