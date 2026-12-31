import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import {
  type PendingCommandMessage,
  pendingCommandMessages,
  pendingCommandScopeKey,
} from "@/lib/pendingCommandMessages"
import {
  requestPendingMessageDelete,
  resetPendingMessageDeletesForTesting,
} from "@/lib/pendingMessageDeletes"
import { withStoppedMessage } from "./stoppedSidebarMessage"

vi.mock("@/api/userContent", () => ({ deleteConversation: vi.fn() }))

const UID = "u1"
const STOPPED = [
  { type: "text" as const, content: "_You stopped this response._" },
]
const row = (
  id: string,
  text: string,
  at: string,
  extra: Partial<PendingCommandMessage> = {}
): PendingCommandMessage => ({
  id,
  input: [{ type: "text", content: text }],
  output: STOPPED,
  timestamp: new Date(at),
  score: 0,
  vector_distance: 0,
  depth: 0,
  ...extra,
})
const store = (
  threadID: string,
  rows: PendingCommandMessage[],
  graphID = "",
  uid = UID
) =>
  pendingCommandMessages.set(
    pendingCommandScopeKey(uid, graphID, threadID),
    rows
  )
const agent = (overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  ...ChatAgentSchema.parse({ id: "ops", mainThreadId: "ops-main" }),
  lastMessage: {
    at: new Date("2026-12-31T06:00:00Z"),
    threadId: "ops-main",
    text: "Welcome",
    senderName: "",
    fromSelf: false,
  },
  ...overrides,
})
const shown = (value: ChatAgent, graphID = "") =>
  withStoppedMessage(value, UID, graphID, value.mainThreadId || "main")
    .lastMessage

const reset = () => {
  pendingCommandMessages.clear()
  sessionStorage.clear()
  localStorage.clear()
  resetPendingMessageDeletesForTesting()
  flush()
}

describe("withStoppedMessage", () => {
  beforeEach(reset)
  afterEach(reset)

  it("shows a stopped message that is newer than the server's, also after a reload", () => {
    store("ops-main", [
      row("remote-2", "Second", "2026-12-31T06:02:00Z"),
      row("remote-1", "First", "2026-12-31T06:01:00Z"),
    ])
    expect(shown(agent())).toEqual({
      at: new Date("2026-12-31T06:02:00Z"),
      threadId: "ops-main",
      text: "Second",
      senderName: "",
      fromSelf: true,
    })
    // A reload keeps only the tab's storage.
    pendingCommandMessages.clear()
    expect(shown(agent())?.text).toBe("Second")
  })

  it("shows it when the chat has no saved message yet", () => {
    store("main", [row("remote-1", "Hello", "2026-12-31T06:01:00Z")])
    const main = agent({
      id: "main",
      kind: "main",
      mainThreadId: "",
      lastMessage: undefined,
    })
    expect(shown(main)?.text).toBe("Hello")
  })

  it("reads the chat the server's message is from, not only the main one", () => {
    store("ops-side", [row("remote-1", "Aside", "2026-12-31T06:01:00Z")])
    expect(shown(agent())?.text).toBe("Welcome")
    const active = agent()
    active.lastMessage = { ...active.lastMessage!, threadId: "ops-side" }
    expect(shown(active)).toMatchObject({ text: "Aside", threadId: "ops-side" })
  })

  it("shows one line of plain text", () => {
    store("ops-main", [
      row(
        "remote-1",
        "# Plan\n\n- **Read** `a.ts`\n- see [docs](https://x.y)",
        "2026-12-31T06:01:00Z"
      ),
    ])
    expect(shown(agent())?.text).toBe("Plan Read a.ts see docs")
  })

  it.each([
    [
      "is older than the server's",
      row("remote-1", "x", "2026-12-31T05:00:00Z"),
    ],
    [
      "has a later turn",
      row("remote-1", "x", "2026-12-31T06:01:00Z", { followedBy: ["p2"] }),
    ],
    [
      "is still being answered",
      row("remote-1", "x", "2026-12-31T06:01:00Z", { output: [] }),
    ],
    ["was saved after all", row("pair-1", "x", "2026-12-31T06:01:00Z")],
    ["has no text", row("remote-1", " ", "2026-12-31T06:01:00Z")],
  ])("leaves the agent as it is when the message %s", (_, stored) => {
    store("ops-main", [stored])
    const value = agent()
    expect(withStoppedMessage(value, UID, "", "ops-main")).toBe(value)
  })

  it("leaves out a message from another Space or account", () => {
    const stopped = [row("remote-1", "x", "2026-12-31T06:01:00Z")]
    store("ops-main", stopped, "app_other_u1")
    store("ops-main", stopped, "", "u2")
    expect(shown(agent())?.text).toBe("Welcome")
    expect(shown(agent(), "app_other_u1")?.text).toBe("x")
  })

  it("goes back to the server's message once the stopped one is deleted", () => {
    store("ops-main", [row("remote-1", "x", "2026-12-31T06:01:00Z")])
    expect(shown(agent())?.text).toBe("x")
    requestPendingMessageDelete("remote-1")
    flush()
    expect(shown(agent())?.text).toBe("Welcome")
  })
})
