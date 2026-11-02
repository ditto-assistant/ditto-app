import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import { chatHeaderTitle } from "./chatHeaderTitle"

const session = (overrides = {}) =>
  SessionSchema.parse({
    id: "chat-1",
    title: "Release notes",
    status: "active",
    createdAt: "2026-09-21T00:00:00Z",
    updatedAt: "2026-09-21T00:00:00Z",
    ...overrides,
  })

describe("chat header breadcrumb title", () => {
  it("names canonical Main even when no active thread row exists", () => {
    expect(chatHeaderTitle(null, [], [], "")).toBe("Main Ditto")
    expect(chatHeaderTitle("main", [], [], "")).toBe("Main Ditto")
  })

  it("preserves the real custom Main identity for its active memory", () => {
    const kgID = "app_design_owner"
    const mainId = `main:${kgID}`
    const agents = [
      ChatAgentSchema.parse({
        id: mainId,
        mainThreadId: mainId,
        kgId: kgID,
        name: "Design assistant",
      }),
    ]
    expect(chatHeaderTitle(null, [], agents, kgID)).toBe("Design assistant")
    expect(chatHeaderTitle(mainId, [], agents, kgID)).toBe("Design assistant")
    expect(chatHeaderTitle(null, [], agents, "")).toBe("Main Ditto")
  })

  it("retains regular conversation titles", () => {
    expect(chatHeaderTitle("chat-1", [session()], [], "")).toBe("Release notes")
    expect(chatHeaderTitle("not-loaded", [], [], "")).toBe("Chat")
  })

  it("keeps similarly named connector conversations distinguishable", () => {
    const sessions = [
      session({
        id: "telegram-group",
        type: "external",
        title: "Design",
        metadata: { provider: "telegram", threadKind: "group" },
      }),
      session({
        id: "telegram-channel",
        type: "external",
        title: "Design",
        metadata: { provider: "telegram", threadKind: "channel" },
      }),
    ]
    expect(chatHeaderTitle("telegram-group", sessions, [], "")).toBe(
      "Design · Group"
    )
    expect(chatHeaderTitle("telegram-channel", sessions, [], "")).toBe(
      "Design · Channel"
    )
  })
})
