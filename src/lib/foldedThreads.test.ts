import { describe, expect, it } from "vitest"
import { type Session, SessionSchema } from "@/api/sessions"
import {
  foldedThreadMarkers,
  isFoldedChat,
  mainChatAgentId,
} from "./foldedThreads"

const session = (over: Record<string, unknown>): Session =>
  SessionSchema.parse({
    id: "t",
    title: "Trip",
    status: "active",
    type: "chat",
    threadKind: "normal",
    createdAt: "2026-10-01T09:00:00Z",
    updatedAt: "2026-10-01T09:00:00Z",
    ...over,
  })

describe("foldedThreadMarkers", () => {
  it("gives every plain chat a pill, oldest first, at its first message", () => {
    const markers = foldedThreadMarkers([
      session({ id: "late", createdAt: "2026-10-05T09:00:00Z" }),
      session({
        id: "folded",
        status: "folded",
        createdAt: "2026-10-09T09:00:00Z",
        metadata: { folded: { firstAt: "2026-10-02T08:00:00Z", pairs: 3 } },
      }),
      session({ id: "archived", status: "archived" }),
    ])
    expect(markers.map((m) => m.threadId)).toEqual([
      "archived",
      "folded",
      "late",
    ])
    expect(markers[1].at.toISOString()).toBe("2026-10-02T08:00:00.000Z")
  })

  it("leaves out the main thread, sessions, connectors, deleted and empty folded chats", () => {
    const markers = foldedThreadMarkers([
      session({ id: "main", threadKind: "main" }),
      session({ id: "mcp", threadKind: "mcp_session" }),
      session({ id: "router", threadKind: "router_session" }),
      session({ id: "external", type: "external" }),
      session({ id: "deleted", status: "deleted" }),
      session({
        id: "inference",
        metadata: { inference: { session: "abc" } },
      }),
      session({
        id: "empty",
        status: "folded",
        metadata: { folded: { pairs: 0 } },
      }),
      session({ id: "private-space", visibility: "private" }),
      session({ id: "code-task", metadata: { codeTask: { jobId: "j1" } } }),
      session({
        id: "remote-ctrl",
        metadata: {
          remoteControl: {
            sessionId: "s1",
            inference: "native",
            transport: "cli",
          },
        },
      }),
      session({
        id: "search-card",
        metadata: { searchCard: { version: 1, state: "active" } },
      }),
      session({ id: "kept" }),
    ])
    expect(markers.map((m) => m.threadId)).toEqual(["kept"])
  })
})

describe("isFoldedChat", () => {
  it("is a plain chat, which has a pill, and never a session, which has none", () => {
    expect(isFoldedChat(session({}))).toBe(true)
    expect(isFoldedChat(session({ threadKind: "mcp_session" }))).toBe(false)
    expect(isFoldedChat(session({ threadKind: "router_session" }))).toBe(false)
    expect(isFoldedChat(session({ threadKind: "main" }))).toBe(false)
    expect(isFoldedChat(session({ type: "external" }))).toBe(false)
    expect(isFoldedChat(session({ visibility: "private" }))).toBe(false)
    // Unrecognized visibility values fail closed as private, while absent/space remain eligible.
    expect(session({ visibility: "secret_dm" }).visibility).toBe("private")
    expect(isFoldedChat(session({ visibility: "secret_dm" }))).toBe(false)
    expect(session({ visibility: "space" }).visibility).toBe("space")
    expect(isFoldedChat(session({ visibility: "space" }))).toBe(true)
    expect(session({}).visibility).toBeUndefined()
    expect(
      isFoldedChat(session({ metadata: { kind: "inference_endpoint" } }))
    ).toBe(false)
    expect(
      isFoldedChat(session({ metadata: { codeTask: { jobId: "j1" } } }))
    ).toBe(false)
    expect(
      isFoldedChat(
        session({
          metadata: {
            remoteControl: {
              sessionId: "s1",
              inference: "native",
              transport: "cli",
            },
          },
        })
      )
    ).toBe(false)
    expect(
      isFoldedChat(
        session({ metadata: { searchCard: { version: 1, state: "active" } } })
      )
    ).toBe(false)
    // A deleted chat has no pill either.
    expect(isFoldedChat(session({ status: "deleted" }))).toBe(false)
    expect(isFoldedChat(session({ status: "archived" }))).toBe(true)
    // A thread of unknown kind gets no pill, so it stays in the sidebar.
    expect(isFoldedChat(session({ threadKind: undefined }))).toBe(false)
  })
})

describe("mainChatAgentId", () => {
  const agents = [
    { id: "kept", mainThreadId: "kept-main" },
    { id: "gone", mainThreadId: "gone" },
    { id: "legacy", mainThreadId: "" },
  ]

  it("finds the agent by its main thread, or by its own id without one", () => {
    expect(mainChatAgentId("kept-main", agents, [])).toBe("kept")
    expect(mainChatAgentId("legacy", agents, [])).toBe("legacy")
    expect(mainChatAgentId("kept", agents, [])).toBe("")
  })

  it("reads a merged agent's old chat as an ordinary one, although the agent is still loaded", () => {
    const merged = session({ id: "gone", agentId: "kept" })
    expect(mainChatAgentId("gone", agents, [merged])).toBe("")
  })

  it("keeps the agent while the chat's row still names it", () => {
    const own = session({ id: "gone", agentId: "gone", threadKind: "main" })
    expect(mainChatAgentId("gone", agents, [own])).toBe("gone")
    expect(mainChatAgentId("gone", [], [own])).toBe("gone")
  })
})
