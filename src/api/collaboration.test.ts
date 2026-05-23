import { describe, expect, it } from "vitest"
import { fetchDittoAPIOrThrow as fetchSimulatorDittoAPIOrThrow } from "@/simulator/mockFetchDittoAPI"
import {
  ACLListSchema,
  AgentThreadListSchema,
  CollaborationAgentListSchema,
  CollaborationThreadSchema,
  CreateAgentResponseSchema,
  OrgListSchema,
  ProjectListSchema,
} from "./collaboration"
import { AgentChatHistorySchema } from "./agentChat"

describe("collaboration schemas", () => {
  it("parses the v5 agent create response shape", () => {
    const parsed = CreateAgentResponseSchema.parse({
      agent: {
        id: "agent-1",
        uuid: "11111111-1111-4111-8111-111111111111",
        mainThreadID: "thread-1",
        ownerType: "org",
        ownerOrgID: "org-1",
        title: "Research Agent",
        description: "Researches workspace context",
        instructions: "Ask before changing team resources.",
        metadata: { specialty: "research" },
        lifecycleStatus: "active",
        agentKind: "orchestrator",
        canCreateProjects: true,
        canCreateAgents: false,
        canCreateOrgs: true,
        requiresUserApproval: true,
        createdAt: "2026-05-10T12:00:00Z",
        updatedAt: "2026-05-10T12:00:00Z",
      },
      mainThread: {
        id: "thread-1",
        agentID: "agent-1",
        ownerType: "org",
        ownerOrgID: "org-1",
        type: "chat",
        schemaVersion: "v5",
        title: "Research Agent",
        status: "active",
        metadata: {},
        createdAt: "2026-05-10T12:00:00Z",
        updatedAt: "2026-05-10T12:00:00Z",
      },
    })

    expect(parsed.agent.ownerOrgID).toBe("org-1")
    expect(parsed.agent.profilePictureURL).toBe("")
    expect(parsed.agent.agentKind).toBe("orchestrator")
    expect(parsed.agent.canCreateProjects).toBe(true)
    expect(parsed.mainThread.agentID).toBe("agent-1")
  })

  it("parses list responses for orgs, projects, agents, and ACL grants", () => {
    const orgs = OrgListSchema.parse({
      items: [
        {
          id: "org-1",
          slug: "ditto-labs",
          name: "Ditto Labs",
          description: "Shared workspace",
          metadata: {},
          createdByUserID: "user-1",
          createdAt: "2026-05-10T12:00:00Z",
          updatedAt: "2026-05-10T12:00:00Z",
        },
      ],
    })
    const agents = CollaborationAgentListSchema.parse({
      items: [
        {
          id: "agent-1",
          uuid: "11111111-1111-4111-8111-111111111111",
          mainThreadID: "thread-1",
          ownerType: "user",
          title: "Main Agent",
          metadata: null,
          createdAt: "2026-05-10T12:00:00Z",
          updatedAt: "2026-05-10T12:00:00Z",
        },
      ],
    })
    const projects = ProjectListSchema.parse({
      items: [
        {
          id: "project-1",
          ownerType: "org",
          orgID: "org-1",
          title: "Launch Workspace",
          slug: "launch-workspace",
          description: "Project notes",
          goals: "Ship collaboration UI",
          status: "active",
          visibility: "org",
          defaultAgentUUID: "11111111-1111-4111-8111-111111111111",
          metadata: {},
          createdByUserID: "user-1",
          createdAt: "2026-05-10T12:00:00Z",
          updatedAt: "2026-05-10T12:00:00Z",
        },
      ],
    })
    const acl = ACLListSchema.parse({
      items: [
        {
          id: "grant-1",
          resourceType: "project",
          resourceID: "project-1",
          subjectType: "agent",
          subjectAgentUUID: "11111111-1111-4111-8111-111111111111",
          role: "runner",
          status: "active",
          metadata: {},
          createdAt: "2026-05-10T12:00:00Z",
          updatedAt: "2026-05-10T12:00:00Z",
        },
      ],
    })

    expect(orgs.items[0].profilePictureDownloadURL).toBe("")
    expect(agents.nextCursor).toBe("")
    expect(agents.items[0]?.requiresUserApproval).toBe(true)
    expect(projects.items[0].archivedAt).toBe("")
    expect(acl.items[0].subjectUserID).toBe("")
  })

  it("parses an agent thread list", () => {
    const parsed = AgentThreadListSchema.parse({
      items: [
        {
          id: "thread-2",
          agentID: "agent-1",
          ownerType: "user",
          type: "chat",
          schemaVersion: "v5",
          title: "Follow-up",
          status: "active",
          metadata: {},
          createdAt: "2026-05-10T12:00:00Z",
          updatedAt: "2026-05-10T12:00:00Z",
        },
      ],
    })

    expect(parsed.items[0].agentID).toBe("agent-1")
    expect(parsed.nextCursor).toBe("")
  })
})

describe("collaboration simulator", () => {
  it("preserves agent ownership on created threads and rejects cross-agent chat reads", async () => {
    const thread = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/sim-research-agent/threads",
      CollaborationThreadSchema,
      { method: "POST", body: { title: "Evidence review" } }
    )
    const threads = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/sim-research-agent/threads?status=active",
      AgentThreadListSchema
    )

    expect(thread.agentID).toBe("sim-research-agent")
    expect(threads.items.map((item) => item.id)).toContain(thread.id)

    await expect(
      fetchSimulatorDittoAPIOrThrow(
        () => `/api/v5/agents/main/chat/messages?thread_id=${thread.id}`,
        AgentChatHistorySchema
      )
    ).rejects.toThrow("HTTP 403")
  })
})
