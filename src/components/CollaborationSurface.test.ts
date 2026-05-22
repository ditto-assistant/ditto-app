import { describe, expect, it } from "vitest"
import { type AgentChatEvent, AgentChatEventSchema } from "@/api/agentChat"
import { CollaborationAgentSchema } from "@/api/collaboration"
import {
  agentCommandPermissionBlocker,
  upsertAgentChatEvent,
} from "./CollaborationSurface"

const agent = (overrides: Record<string, unknown>) =>
  CollaborationAgentSchema.parse({
    id: "main",
    title: "Main Agent",
    canCreateProjects: true,
    canCreateAgents: true,
    canCreateOrgs: true,
    ...overrides,
  })

describe("agentCommandPermissionBlocker", () => {
  it("requires main agent for resource-changing approvals", () => {
    expect(
      agentCommandPermissionBlocker(agent({ id: "research" }), "project")
    ).toBe("Select Main Agent to request resource approvals.")
  })

  it("blocks project approvals when main lacks project capability", () => {
    expect(
      agentCommandPermissionBlocker(
        agent({ canCreateProjects: false }),
        "resource"
      )
    ).toContain("project capability")
    expect(
      agentCommandPermissionBlocker(
        agent({ canCreateProjects: false }),
        "new-project"
      )
    ).toContain("project capability")
  })

  it("blocks team and agent approvals by their own capabilities", () => {
    expect(
      agentCommandPermissionBlocker(agent({ canCreateOrgs: false }), "new-org")
    ).toContain("team capability")
    expect(
      agentCommandPermissionBlocker(
        agent({ canCreateAgents: false }),
        "new-agent"
      )
    ).toContain("agent capability")
  })

  it("allows each approval kind when main has the matching capability", () => {
    expect(agentCommandPermissionBlocker(agent({}), "project")).toBe("")
    expect(agentCommandPermissionBlocker(agent({}), "org")).toBe("")
    expect(agentCommandPermissionBlocker(agent({}), "agent")).toBe("")
    expect(agentCommandPermissionBlocker(agent({}), "resource-revoke")).toBe("")
  })
})

describe("upsertAgentChatEvent", () => {
  it("cancels linked waiting messages when permissions are denied", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-1",
        messageID: "message-1",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-1",
        clientMessageID: "client-1",
        status: "waiting_permission",
        content: "Only continue if approval passes.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_decision",
        permissionID: "permission-1",
        messageID: "message-1",
        status: "denied",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-1"
      )?.status
    ).toBe("canceled")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-1")?.status
    ).toBe("denied")
  })

  it("resumes linked waiting messages when permissions are approved", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-2",
        messageID: "message-2",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-2",
        clientMessageID: "client-2",
        status: "waiting_permission",
        content: "Continue after approval.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_decision",
        permissionID: "permission-2",
        messageID: "message-2",
        status: "approved",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-2"
      )?.status
    ).toBe("running")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-2")?.status
    ).toBe("approved")
  })

  it("cancels pending linked permissions when messages become terminal", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-3",
        messageID: "message-3",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-3",
        clientMessageID: "client-3",
        status: "waiting_permission",
        content: "Cancel this task.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-3",
        clientMessageID: "client-3",
        status: "canceled",
      })
    )

    expect(
      nextEvents.find((event) => event.permissionID === "permission-3")?.status
    ).toBe("canceled")
    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-3"
      )?.status
    ).toBe("canceled")
  })
})
