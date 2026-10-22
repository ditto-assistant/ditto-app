import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import { v2ChatHeaderTitle } from "./v2ChatHeaderTitle"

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
    expect(v2ChatHeaderTitle(null, [], [], "")).toBe("Main Ditto")
    expect(v2ChatHeaderTitle("main", [], [], "")).toBe("Main Ditto")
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
    expect(v2ChatHeaderTitle(null, [], agents, kgID)).toBe("Design assistant")
    expect(v2ChatHeaderTitle(mainId, [], agents, kgID)).toBe("Design assistant")
    expect(v2ChatHeaderTitle(null, [], agents, "")).toBe("Main Ditto")
  })

  it("retains regular conversation titles", () => {
    expect(v2ChatHeaderTitle("chat-1", [session()], [], "")).toBe(
      "Release notes"
    )
    expect(v2ChatHeaderTitle("not-loaded", [], [], "")).toBe("Chat")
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
    expect(v2ChatHeaderTitle("telegram-group", sessions, [], "")).toBe(
      "Design · Group"
    )
    expect(v2ChatHeaderTitle("telegram-channel", sessions, [], "")).toBe(
      "Design · Channel"
    )
  })
})
