import { describe, expect, it } from "vitest"
import { type AgentChatEvent, AgentChatEventSchema } from "@/api/agentChat"
import {
  CollaborationAgentSchema,
  OrgSchema,
  ProjectSchema,
  ResourceACLSchema,
} from "@/api/collaboration"
import { FriendshipSchema } from "@/api/friends"
import {
  activeAgentQueueMessages,
  agentApprovalActionsDisabled,
  agentApprovalDecisionLabel,
  agentApprovalTargetSummary,
  agentAutoProcessShouldRun,
  agentAutoProcessStateLabel,
  agentChatEventBelongsToThread,
  agentChoiceGridOptions,
  agentClaimBatchSize,
  agentCommandActionContext,
  agentCommandApprovalDisabled,
  agentCommandApprovalDisabledReason,
  agentCommandApprovalTitle,
  agentCommandClaimDisabled,
  agentCommandCompleteDisabled,
  agentCommandEventsForThread,
  agentCommandHistoryEvents,
  agentCommandPermissionBlocker,
  agentCommandPermissionRequestInput,
  agentCommandQueueDisabled,
  agentCommandThreadKey,
  type AgentConfigurationDraft,
  agentConfigurationDraftFromAgent,
  agentConfigurationHasChanges,
  agentEventStatusLabel,
  agentHasPendingPermissionForAction,
  agentHasQueuedMessages,
  agentHistoryOutcomeLabel,
  agentMessageHasPendingPermission,
  agentPendingPermissionsForThread,
  agentPermissionIndefiniteWaitLabel,
  agentPermissionWaitLabel,
  agentQueueApprovalPauseLabel,
  agentQueueStatusCounts,
  agentQueueSummaryActiveTotal,
  agentQueueSummaryLabel,
  agentQueueSummaryWaitingCount,
  agentResourceCapabilityMissingLabels,
  agentResourceCapabilityReadinessLabel,
  agentThreadContextFromSocketEvent,
  agentThreadContextLayerLabel,
  agentThreadContextSummary,
  agentThreadRecentContextLabel,
  collaborationRailCounts,
  filterChoiceGridOptions,
  friendshipChoiceGridOptions,
  normalizeFriendInviteTarget,
  orgChoiceGridOptions,
  peoplePanelStats,
  projectChoiceGridOptions,
  resourceACLStats,
  showCompactAgentHistory,
  upsertAgentChatEvent,
  upsertAgentPermissionRequestResponse,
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

describe("agentCommandThreadKey", () => {
  it("keys command state by the active thread for the same agent", () => {
    expect(agentCommandThreadKey(agent({ id: "main" }))).toBe("main:main")
    expect(
      agentCommandThreadKey(agent({ id: "main", mainThreadID: "thread-a" }))
    ).toBe("main:thread-a")
    expect(
      agentCommandThreadKey(agent({ id: "main", mainThreadID: "thread-b" }))
    ).toBe("main:thread-b")
    expect(agentCommandThreadKey(null)).toBe("")
  })

  it("pins async command actions to the current agent thread", () => {
    expect(
      agentCommandActionContext(agent({ id: "main", mainThreadID: "thread-a" }))
    ).toEqual({ agentId: "main", threadId: "thread-a" })
    expect(agentCommandActionContext(agent({ id: "main" }))).toEqual({
      agentId: "main",
      threadId: "main",
    })
    expect(agentCommandActionContext(null)).toBeNull()
  })
})

describe("agent command action availability", () => {
  it("keeps durable queue and approval actions independent from socket state", () => {
    const mainAgent = agent({})

    expect(agentCommandQueueDisabled(mainAgent, 2, false)).toBe(false)
    expect(agentCommandQueueDisabled(mainAgent, 0, false)).toBe(true)
    expect(agentCommandQueueDisabled(mainAgent, 2, true)).toBe(true)
    expect(agentCommandClaimDisabled(mainAgent, true, false)).toBe(false)
    expect(agentCommandClaimDisabled(mainAgent, false, false)).toBe(true)
    expect(agentCommandClaimDisabled(null, true, false)).toBe(true)
    expect(agentCommandClaimDisabled(mainAgent, true, true)).toBe(true)
    expect(agentCommandCompleteDisabled(1, false)).toBe(false)
    expect(agentCommandCompleteDisabled(0, false)).toBe(true)
    expect(agentCommandCompleteDisabled(1, true)).toBe(true)

    expect(
      agentCommandApprovalDisabled(mainAgent, "new-project", true, false, false)
    ).toBe(false)
    expect(
      agentCommandApprovalDisabled(mainAgent, "project", false, false, false)
    ).toBe(true)
    expect(
      agentCommandApprovalDisabled(mainAgent, "project", true, true, false)
    ).toBe(true)
    expect(
      agentCommandApprovalDisabled(
        agent({ id: "research" }),
        "project",
        true,
        false,
        false
      )
    ).toBe(true)
    expect(
      agentCommandApprovalDisabledReason(
        agent({ id: "research" }),
        "project",
        true,
        false,
        false
      )
    ).toBe("Select Main Agent to request resource approvals.")
    expect(
      agentCommandApprovalDisabledReason(
        mainAgent,
        "project",
        false,
        false,
        false
      )
    ).toBe("Select an approval target first.")
    expect(
      agentCommandApprovalDisabledReason(
        mainAgent,
        "project",
        true,
        true,
        false
      )
    ).toBe("Approval already requested.")
    expect(
      agentCommandApprovalTitle(mainAgent, "project", true, false, false)
    ).toBe("Request approval")
  })
})

describe("agentCommandPermissionRequestInput", () => {
  const actionContext = { agentId: "main", threadId: "main-thread" }
  const requestedAt = "2026-05-22T16:00:00.000Z"

  it("builds backend-shaped project update payloads with stable resource identifiers", () => {
    const project = ProjectSchema.parse({
      id: "project-1",
      ownerType: "user",
      title: "Launch Plan",
      slug: "launch-plan",
      goals: "Current goals",
      metadata: { priority: "high" },
    })

    const input = agentCommandPermissionRequestInput({
      kind: "project",
      actionContext,
      agent: agent({}),
      project,
      projects: [project],
      draft: "",
      messageContent: "Draft the launch brief",
      requestedAt,
    })

    expect(input?.actionType).toBe("project.update")
    expect(input?.payload).toEqual({
      resourceType: "project",
      resourceID: "project-1",
      title: "Launch Plan",
      goals: "Agent-approved next step: Draft the launch brief",
      metadata: {
        priority: "high",
        agentRequestedAt: requestedAt,
        agentRequestedBy: "main",
        agentRequestedThread: "main-thread",
      },
    })
  })

  it("builds resource revoke payloads against the selected access grant id", () => {
    const project = ProjectSchema.parse({
      id: "project-1",
      ownerType: "user",
      title: "Launch Plan",
      slug: "launch-plan",
    })
    const acl = ResourceACLSchema.parse({
      id: "acl-1",
      resourceType: "project",
      resourceID: "project-1",
      subjectType: "agent",
      role: "runner",
      status: "active",
    })

    const input = agentCommandPermissionRequestInput({
      kind: "resource-revoke",
      actionContext,
      agent: agent({}),
      resourceAcl: acl,
      projects: [project],
      draft: "",
      requestedAt,
    })

    expect(input?.actionType).toBe("resource.revoke")
    expect(input?.title).toBe("Unlink Launch Plan")
    expect(input?.payload).toEqual({
      aclID: "acl-1",
      agentID: "main",
      resourceType: "project",
      resourceID: "project-1",
      resourceTitle: "Launch Plan",
    })
  })

  it("uses readable draft text for new team creation without dropdown state", () => {
    const input = agentCommandPermissionRequestInput({
      kind: "new-org",
      actionContext,
      agent: agent({}),
      projects: [],
      draft: "Research Operations",
      requestedAt,
    })

    expect(input?.actionType).toBe("org.create")
    expect(input?.payload).toMatchObject({
      name: "Research Operations",
      slug: "research-operations",
      description: "Created after explicit user approval.",
    })
  })
})

describe("agentCommandEventsForThread", () => {
  it("keeps command center queue views scoped to the active agent thread", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        agentID: "main",
        threadID: "thread-active",
        messageID: "active-queued",
        status: "queued",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        agentID: "main",
        threadID: "thread-other",
        messageID: "other-running",
        status: "running",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        agentID: "ops",
        threadID: "thread-active",
        permissionID: "ops-pending",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        agentID: "main",
        threadID: "thread-active",
        permissionID: "active-pending",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "legacy-unscoped",
        status: "completed",
      }),
    ]

    const scoped = agentCommandEventsForThread(events, "main", "thread-active")

    expect(
      scoped.map((event) => event.messageID || event.permissionID)
    ).toEqual(["active-queued", "active-pending", "legacy-unscoped"])
    expect(agentQueueStatusCounts(scoped)).toEqual({
      queued: 1,
      running: 0,
      waiting: 0,
      completed: 1,
      failed: 0,
      canceled: 0,
    })
    expect(
      agentPendingPermissionsForThread(events, "main", "thread-active").map(
        (event) => event.permissionID
      )
    ).toEqual(["active-pending"])
    expect(
      activeAgentQueueMessages(scoped).map((event) => event.messageID)
    ).toEqual(["active-queued"])
  })
})

describe("agent configuration helpers", () => {
  const savedDraft = (): AgentConfigurationDraft =>
    agentConfigurationDraftFromAgent(
      agent({
        title: "Main Agent",
        description: "Coordinates workspace setup.",
        instructions: "Ask before changing resources.",
        agentKind: "orchestrator",
        canCreateProjects: true,
        canCreateAgents: false,
        canCreateOrgs: true,
        requiresUserApproval: true,
      })
    )

  it("does not mark whitespace-only text edits as configuration changes", () => {
    const initial = savedDraft()

    expect(
      agentConfigurationHasChanges(initial, {
        ...initial,
        title: "  Main Agent  ",
        description: "Coordinates workspace setup.  ",
        instructions: "  Ask before changing resources.",
      })
    ).toBe(false)
  })

  it("marks capability and mode edits as configuration changes", () => {
    const initial = savedDraft()

    expect(
      agentConfigurationHasChanges(initial, {
        ...initial,
        canCreateAgents: true,
      })
    ).toBe(true)
    expect(
      agentConfigurationHasChanges(initial, {
        ...initial,
        agentKind: "assistant",
      })
    ).toBe(true)
  })

  it("summarizes Main Agent resource approval readiness", () => {
    expect(
      agentResourceCapabilityMissingLabels(
        agent({
          canCreateProjects: false,
          canCreateAgents: true,
          canCreateOrgs: false,
        })
      )
    ).toEqual(["project", "team"])
    expect(
      agentResourceCapabilityReadinessLabel(
        agent({
          canCreateProjects: true,
          canCreateAgents: true,
          canCreateOrgs: true,
        })
      )
    ).toBe("Ready for project, team, and agent approvals")
    expect(
      agentResourceCapabilityReadinessLabel(
        agent({
          canCreateProjects: true,
          canCreateAgents: false,
          canCreateOrgs: true,
        })
      )
    ).toBe("Missing agent approval capability")
    expect(agentResourceCapabilityReadinessLabel(agent({ id: "helper" }))).toBe(
      "Resource approvals run through Main Agent"
    )
  })
})

describe("agentClaimBatchSize", () => {
  it("claims the full visible backlog up to the backend batch cap", () => {
    expect(agentClaimBatchSize(0)).toBe(1)
    expect(agentClaimBatchSize(1)).toBe(1)
    expect(agentClaimBatchSize(7)).toBe(7)
    expect(agentClaimBatchSize(60)).toBe(25)
  })
})

describe("agent queue summary helpers", () => {
  it("prioritizes waiting approvals when labeling active thread work", () => {
    const summary = {
      agentID: "main",
      agentTitle: "Main Agent",
      threadID: "thread-1",
      queuedCount: 3,
      runningCount: 1,
      waitingCount: 1,
      pendingPermissionCount: 1,
      lastActivityAt: "2026-05-22T12:00:00.000Z",
    }

    expect(agentQueueSummaryWaitingCount(summary)).toBe(2)
    expect(agentQueueSummaryActiveTotal(summary)).toBe(6)
    expect(agentQueueSummaryLabel(summary)).toBe(
      "1 paused / 1 approval / 1 running / 3 queued"
    )
  })

  it("labels running and queued work when no approvals are blocking", () => {
    expect(
      agentQueueSummaryLabel({
        agentID: "main",
        agentTitle: "Main Agent",
        threadID: "thread-2",
        queuedCount: 2,
        runningCount: 1,
        waitingCount: 0,
        pendingPermissionCount: 0,
        lastActivityAt: "2026-05-22T12:00:00.000Z",
      })
    ).toBe("1 running / 2 queued")
    expect(agentQueueSummaryLabel(undefined)).toBe("")
  })
})

describe("agentThreadContextSummary", () => {
  it("labels mixed raw context as tasks and approvals", () => {
    expect(agentThreadRecentContextLabel(0, 0)).toBe("0 recent")
    expect(agentThreadRecentContextLabel(1, 0)).toBe("1 task")
    expect(agentThreadRecentContextLabel(2, 1)).toBe("2 tasks / 1 approval")
    expect(agentThreadRecentContextLabel(0, 2)).toBe("2 approvals")
  })

  it("summarizes loading, empty, raw, and compacted context states", () => {
    expect(agentThreadContextSummary(null)).toBe("Context loading")
    expect(
      agentThreadContextSummary({
        seedPacket: null,
        compactedState: null,
        contextLayers: [],
        rawBuffer: [],
        rawBufferCount: 0,
        lastCompactedSequence: 0,
        compactionStatus: "idle",
      })
    ).toBe("No queued context yet")
    expect(
      agentThreadContextSummary({
        seedPacket: { content: "First task" },
        compactedState: null,
        contextLayers: [],
        rawBuffer: [
          AgentChatEventSchema.parse({
            type: "message",
            messageID: "message-1",
            status: "queued",
          }),
          AgentChatEventSchema.parse({
            type: "message",
            messageID: "message-2",
            status: "running",
          }),
        ],
        rawBufferCount: 2,
        lastCompactedSequence: 0,
        compactionStatus: "idle",
      })
    ).toBe("2 tasks")
    expect(
      agentThreadContextSummary({
        seedPacket: { content: "First task" },
        compactedState: { compactedCount: 4, totalCompactedCount: 8 },
        contextLayers: [],
        rawBuffer: [
          AgentChatEventSchema.parse({
            type: "message",
            messageID: "message-9",
            status: "completed",
          }),
          AgentChatEventSchema.parse({
            type: "permission_request",
            permissionID: "permission-1",
            status: "approved",
          }),
        ],
        rawBufferCount: 1,
        lastCompactedSequence: 8,
        compactionStatus: "idle",
      })
    ).toBe("8 compacted / 1 task / 1 approval")
    expect(
      agentThreadContextSummary({
        seedPacket: null,
        compactedState: null,
        contextLayers: [],
        rawBuffer: [
          AgentChatEventSchema.parse({
            type: "permission_decision",
            permissionID: "permission-2",
            status: "approved",
          }),
        ],
        rawBufferCount: 0,
        lastCompactedSequence: 0,
        compactionStatus: "idle",
      })
    ).toBe("1 approval")
    expect(
      agentThreadContextSummary({
        seedPacket: { content: "First task" },
        compactedState: null,
        contextLayers: [],
        rawBuffer: [],
        rawBufferCount: 12,
        lastCompactedSequence: 0,
        compactionStatus: "pending",
      })
    ).toBe("Context ready to compact")
  })
})

describe("filterChoiceGridOptions", () => {
  it("searches labels, descriptions, and stable values", () => {
    const options = [
      {
        value: "project-1",
        label: "Launch Workspace",
        description: "Team project / org",
      },
      {
        value: "acl-2",
        label: "Research Archive",
        description: "Can use project",
      },
    ]

    expect(filterChoiceGridOptions(options, "team")).toEqual([options[0]])
    expect(filterChoiceGridOptions(options, "acl-2")).toEqual([options[1]])
    expect(filterChoiceGridOptions(options, "missing")).toEqual([])
  })
})

describe("normalizeFriendInviteTarget", () => {
  it("normalizes explicit username and email invite targets", () => {
    expect(normalizeFriendInviteTarget("username", "  @Morgan  ")).toEqual({
      username: "morgan",
      preview: "@morgan",
    })
    expect(
      normalizeFriendInviteTarget("email", "  Morgan@Example.COM  ")
    ).toEqual({
      email: "morgan@example.com",
      preview: "morgan@example.com",
    })
    expect(normalizeFriendInviteTarget("username", "  ")).toBeNull()
  })
})

describe("collaboration choice grid options", () => {
  it("counts friends and request directions for the people panel summary", () => {
    const accepted = FriendshipSchema.parse({
      id: 1,
      status: "accepted",
      requester: { uid: "user-1" },
      friend: { uid: "friend-1", username: "morgan" },
    })
    const incoming = FriendshipSchema.parse({
      id: 2,
      status: "pending",
      direction: "incoming",
      requester: { uid: "friend-2", username: "riley" },
    })
    const outgoing = FriendshipSchema.parse({
      id: 3,
      status: "pending",
      direction: "outgoing",
      requester: { uid: "user-1" },
      recipient: { uid: "friend-3", username: "casey" },
    })

    expect(peoplePanelStats([accepted], [incoming, outgoing])).toEqual({
      friends: 1,
      incoming: 1,
      outgoing: 1,
    })
  })

  it("summarizes sidebar workload counts", () => {
    const project = ProjectSchema.parse({
      id: "project-1",
      ownerType: "user",
      title: "Roadmap",
      slug: "roadmap",
      visibility: "private",
    })
    const helper = agent({
      id: "helper",
      title: "Helper Agent",
    })
    const org = OrgSchema.parse({
      id: "org-1",
      slug: "ops",
      name: "Ops Team",
    })
    const accepted = FriendshipSchema.parse({
      id: 1,
      status: "accepted",
      requester: { uid: "user-1" },
      friend: { uid: "friend-1", username: "morgan" },
    })
    const incoming = FriendshipSchema.parse({
      id: 2,
      status: "pending",
      direction: "incoming",
      requester: { uid: "friend-2", username: "riley" },
    })

    expect(
      collaborationRailCounts({
        projects: [project],
        agents: [helper],
        friends: [accepted],
        friendRequests: [incoming],
        orgs: [org],
      })
    ).toEqual({
      projects: 1,
      agents: 1,
      people: 2,
      teams: 1,
    })
  })

  it("summarizes project access subjects by type", () => {
    const acl = (overrides: Record<string, unknown>) =>
      ResourceACLSchema.parse({
        id: "acl-1",
        resourceType: "project",
        resourceID: "project-1",
        subjectType: "user",
        role: "viewer",
        status: "active",
        ...overrides,
      })

    expect(
      resourceACLStats([
        acl({ id: "acl-user", subjectType: "user" }),
        acl({ id: "acl-team", subjectType: "org" }),
        acl({ id: "acl-agent", subjectType: "agent" }),
        acl({ id: "acl-agent-2", subjectType: "agent" }),
      ])
    ).toEqual({
      friends: 1,
      teams: 1,
      agents: 2,
    })
  })

  it("adds context to friend, team, agent, and project choices", () => {
    const friendOptions = friendshipChoiceGridOptions([
      FriendshipSchema.parse({
        id: 1,
        status: "accepted",
        requester: { uid: "user-1" },
        friend: {
          uid: "friend-1",
          username: "morgan",
          firstName: "Morgan",
          lastName: "Lee",
        },
      }),
    ])
    expect(friendOptions[0]).toMatchObject({
      value: "friend-1",
      label: "Morgan Lee",
      description: "@morgan",
    })

    const org = OrgSchema.parse({
      id: "org-1",
      slug: "ops",
      name: "Ops Team",
      description: "Launch operations",
    })
    expect(orgChoiceGridOptions([org])[0]?.description).toBe(
      "Launch operations"
    )

    const helper = agent({
      id: "helper",
      title: "Helper Agent",
      ownerType: "org",
      requiresUserApproval: true,
    })
    expect(agentChoiceGridOptions([helper])[0]?.description).toBe(
      "Assistant / Team-owned / Approval gate"
    )

    const project = ProjectSchema.parse({
      id: "project-1",
      ownerType: "org",
      orgID: "org-1",
      title: "Roadmap",
      slug: "roadmap",
      visibility: "org",
    })
    expect(projectChoiceGridOptions([project], [org])[0]?.description).toBe(
      "Ops Team / org"
    )
  })
})

describe("agentApprovalTargetSummary", () => {
  it("names the exact project, team, and linked resource selected for approvals", () => {
    const org = OrgSchema.parse({
      id: "org-1",
      slug: "ops",
      name: "Ops Team",
      description: "Launch operations",
    })
    const project = ProjectSchema.parse({
      id: "project-1",
      ownerType: "org",
      orgID: "org-1",
      title: "Roadmap",
      slug: "roadmap",
      visibility: "org",
    })
    const acl = ResourceACLSchema.parse({
      id: "acl-1",
      resourceType: "project",
      resourceID: "project-1",
      subjectType: "agent",
      role: "runner",
      status: "active",
    })

    expect(agentApprovalTargetSummary(project, org, acl, [project])).toEqual({
      project: { title: "Roadmap", detail: "roadmap / org" },
      org: { title: "Ops Team", detail: "Launch operations" },
      resource: { title: "Roadmap", detail: "Can use project" },
    })
  })

  it("uses explicit empty-state labels when an approval target is unavailable", () => {
    expect(
      agentApprovalTargetSummary(undefined, undefined, undefined, [])
    ).toEqual({
      project: {
        title: "No project selected",
        detail: "Create a project first",
      },
      org: { title: "No team selected", detail: "Create a team first" },
      resource: {
        title: "No linked project",
        detail: "Grant access first",
      },
    })
  })
})

describe("agentPermissionIndefiniteWaitLabel", () => {
  it("makes pending approval wait behavior explicit", () => {
    expect(agentPermissionIndefiniteWaitLabel).toBe(
      "Waits until you approve or deny"
    )
  })

  it("uses backend expiry when an approval has a finite wait", () => {
    const indefinite = AgentChatEventSchema.parse({
      type: "permission_request",
      status: "pending",
    })
    const finite = AgentChatEventSchema.parse({
      type: "permission_request",
      status: "pending",
      expiresAt: "2026-03-21T00:00:00.000Z",
    })

    expect(agentPermissionWaitLabel(indefinite)).toBe(
      agentPermissionIndefiniteWaitLabel
    )
    expect(agentPermissionWaitLabel(finite)).toContain("Expires")
  })
})

describe("agentMessageHasPendingPermission", () => {
  it("only blocks approval actions for pending permissions linked to that message", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-1",
        messageID: "message-1",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-2",
        messageID: "message-2",
        status: "approved",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-3",
        status: "pending",
      }),
    ]

    expect(agentMessageHasPendingPermission(events, "message-1")).toBe(true)
    expect(agentMessageHasPendingPermission(events, "message-2")).toBe(false)
    expect(agentMessageHasPendingPermission(events, "message-3")).toBe(false)
  })
})

describe("agentChatEventBelongsToThread", () => {
  it("scopes global pending approvals to the active command thread", () => {
    expect(
      agentChatEventBelongsToThread(
        AgentChatEventSchema.parse({
          type: "permission_request",
          agentID: "main",
          threadID: "main",
        }),
        "main",
        "main"
      )
    ).toBe(true)
    expect(
      agentChatEventBelongsToThread(
        AgentChatEventSchema.parse({
          type: "permission_request",
          agentID: "research",
          threadID: "research",
        }),
        "main",
        "main"
      )
    ).toBe(false)
    expect(
      agentChatEventBelongsToThread(
        AgentChatEventSchema.parse({
          type: "permission_request",
          actionType: "project.update",
        }),
        "main",
        "main"
      )
    ).toBe(true)
  })
})

describe("agentPendingPermissionsForThread", () => {
  it("keeps global pending approvals out of unrelated command centers", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-main",
        agentID: "main",
        threadID: "main",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-research",
        agentID: "research",
        threadID: "research",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-approved",
        agentID: "main",
        threadID: "main",
        status: "approved",
      }),
    ]

    expect(
      agentPendingPermissionsForThread(events, "main", "main").map(
        (event) => event.permissionID
      )
    ).toEqual(["permission-main"])
  })
})

describe("agentHasPendingPermissionForAction", () => {
  it("matches pending approval actions by action type and resource identifiers", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-project",
        actionType: "project.update",
        status: "pending",
        payload: { resourceID: "project-1" },
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-agent",
        actionType: "agent.update",
        status: "pending",
        payload: { agentID: "main" },
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-project-alias",
        actionType: "project.update",
        status: "pending",
        payload: { projectID: "project-alias" },
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-org-alias",
        actionType: "org.update",
        status: "pending",
        payload: { orgID: "org-alias" },
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-revoke",
        actionType: "resource.revoke",
        status: "pending",
        payload: { aclID: "acl-1" },
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-decided",
        actionType: "project.update",
        status: "approved",
        payload: { resourceID: "project-2" },
      }),
    ]

    expect(
      agentHasPendingPermissionForAction(events, "project.update", "project-1")
    ).toBe(true)
    expect(
      agentHasPendingPermissionForAction(events, "agent.update", "main")
    ).toBe(true)
    expect(
      agentHasPendingPermissionForAction(
        events,
        "project.update",
        "project-alias"
      )
    ).toBe(true)
    expect(
      agentHasPendingPermissionForAction(events, "org.update", "org-alias")
    ).toBe(true)
    expect(
      agentHasPendingPermissionForAction(events, "resource.revoke", "acl-1")
    ).toBe(true)
    expect(
      agentHasPendingPermissionForAction(events, "project.update", "project-2")
    ).toBe(false)
    expect(agentHasPendingPermissionForAction(events, "org.create")).toBe(false)
  })
})

describe("filterChoiceGridOptions", () => {
  const options = [
    { value: "project-alpha", label: "Launch Plan" },
    { value: "org-research", label: "Research Team" },
    { value: "agent-support", label: "Support Coordinator" },
  ]

  it("filters choices by label or stable value without mutating empty queries", () => {
    expect(filterChoiceGridOptions(options, "")).toBe(options)
    expect(filterChoiceGridOptions(options, "research")).toEqual([
      { value: "org-research", label: "Research Team" },
    ])
    expect(filterChoiceGridOptions(options, "support")).toEqual([
      { value: "agent-support", label: "Support Coordinator" },
    ])
    expect(filterChoiceGridOptions(options, "missing")).toEqual([])
  })
})

describe("agentHasQueuedMessages", () => {
  it("only enables manual claiming when queued message work exists", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-running",
        status: "running",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-queued-word",
        status: "queued",
      }),
    ]

    expect(agentHasQueuedMessages(events)).toBe(false)
    expect(
      agentHasQueuedMessages([
        ...events,
        AgentChatEventSchema.parse({
          type: "message",
          messageID: "message-queued",
          status: "queued",
        }),
      ])
    ).toBe(true)
  })
})

describe("activeAgentQueueMessages", () => {
  it("keeps terminal messages out of active queue views", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "queued",
        status: "queued",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "running",
        status: "running",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "waiting",
        status: "waiting_permission",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "completed",
        status: "completed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "failed",
        status: "failed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "canceled",
        status: "canceled",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-queued-word",
        status: "queued",
      }),
    ]

    expect(
      activeAgentQueueMessages(events).map((event) => event.messageID)
    ).toEqual(["queued", "running", "waiting"])
  })
})

describe("agentCommandHistoryEvents", () => {
  it("keeps terminal queue messages and decided resource approvals in history", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "queued",
        status: "queued",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "completed",
        status: "completed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "failed",
        status: "failed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "canceled",
        status: "canceled",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "pending-project",
        actionType: "project.update",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "approved-project",
        actionType: "project.update",
        status: "approved",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "approved-untracked-action",
        actionType: "conversation.rename",
        status: "approved",
      }),
    ]

    expect(
      agentCommandHistoryEvents(events).map(
        (event) => event.messageID || event.permissionID
      )
    ).toEqual(["completed", "failed", "canceled", "approved-project"])
  })
})

describe("agent history labels", () => {
  it("uses user-facing status and outcome labels for queue and approval events", () => {
    expect(agentEventStatusLabel("waiting_permission")).toBe("Waiting")
    expect(agentEventStatusLabel("expired")).toBe("Expired")
    expect(agentEventStatusLabel("completed")).toBe("Done")

    expect(
      agentHistoryOutcomeLabel(
        AgentChatEventSchema.parse({
          type: "permission_request",
          actionType: "project.update",
          status: "approved",
        })
      )
    ).toBe("Approved and applied")
    expect(
      agentHistoryOutcomeLabel(
        AgentChatEventSchema.parse({
          type: "permission_request",
          actionType: "project.update",
          status: "expired",
        })
      )
    ).toBe("Expired before approval")
    expect(
      agentHistoryOutcomeLabel(
        AgentChatEventSchema.parse({
          type: "message",
          status: "canceled",
        })
      )
    ).toBe("Stopped before completion")
  })
})

describe("showCompactAgentHistory", () => {
  it("shows the compact preview outside the full history tab", () => {
    expect(showCompactAgentHistory("work", 2)).toBe(true)
    expect(showCompactAgentHistory("approvals", 1)).toBe(true)
    expect(showCompactAgentHistory("history", 2)).toBe(false)
    expect(showCompactAgentHistory("work", 0)).toBe(false)
  })
})

describe("agentThreadContextLayerLabel", () => {
  it("uses compact labels for the websocket context layers", () => {
    expect(
      agentThreadContextLayerLabel({
        type: "system",
        title: "System persona",
        content: "",
        payload: null,
      })
    ).toBe("System")
    expect(
      agentThreadContextLayerLabel({
        type: "compacted_state",
        title: "Overwritten compacted state",
        content: "",
        payload: { compactedCount: 12 },
      })
    ).toBe("Compacted")
    expect(
      agentThreadContextLayerLabel({
        type: "custom",
        title: "Custom layer",
        content: "",
        payload: null,
      })
    ).toBe("Custom layer")
  })
})

describe("agentQueueStatusCounts", () => {
  it("summarizes all queue terminal and active states", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "queued",
        status: "queued",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "running",
        status: "running",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "waiting",
        status: "waiting_permission",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "completed",
        status: "completed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "failed",
        status: "failed",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "canceled",
        status: "canceled",
      }),
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-failed-word",
        status: "failed",
      }),
    ]

    expect(agentQueueStatusCounts(events)).toEqual({
      queued: 1,
      running: 1,
      waiting: 1,
      completed: 1,
      failed: 1,
      canceled: 1,
    })
  })
})

describe("agentQueueApprovalPauseLabel", () => {
  it("explains when queued work is parked behind approvals", () => {
    expect(
      agentQueueApprovalPauseLabel({
        queued: 0,
        running: 0,
        waiting: 1,
        completed: 0,
        failed: 0,
        canceled: 0,
      })
    ).toBe("1 task paused until approval")
    expect(
      agentQueueApprovalPauseLabel({
        queued: 2,
        running: 1,
        waiting: 3,
        completed: 0,
        failed: 0,
        canceled: 0,
      })
    ).toBe("3 tasks parked for approval")
    expect(
      agentQueueApprovalPauseLabel({
        queued: 1,
        running: 0,
        waiting: 0,
        completed: 0,
        failed: 0,
        canceled: 0,
      })
    ).toBe("")
  })
})

describe("agentAutoProcessStateLabel", () => {
  it("distinguishes manual, active, paused, and idle auto runner states", () => {
    const baseCounts = {
      queued: 0,
      running: 0,
      waiting: 0,
      completed: 0,
      failed: 0,
      canceled: 0,
    }

    expect(agentAutoProcessStateLabel(false, baseCounts)).toBe("manual")
    expect(agentAutoProcessStateLabel(true, { ...baseCounts, queued: 2 })).toBe(
      "auto running"
    )
    expect(
      agentAutoProcessStateLabel(true, {
        ...baseCounts,
        queued: 2,
        waiting: 1,
      })
    ).toBe("auto paused")
    expect(agentAutoProcessStateLabel(true, baseCounts)).toBe("auto idle")
  })

  it("keeps the auto runner parked while any task waits on approval", () => {
    const baseCounts = {
      queued: 0,
      running: 0,
      waiting: 0,
      completed: 0,
      failed: 0,
      canceled: 0,
    }

    expect(agentAutoProcessShouldRun(false, { ...baseCounts, queued: 1 })).toBe(
      false
    )
    expect(agentAutoProcessShouldRun(true, baseCounts)).toBe(false)
    expect(agentAutoProcessShouldRun(true, { ...baseCounts, queued: 1 })).toBe(
      true
    )
    expect(agentAutoProcessShouldRun(true, { ...baseCounts, running: 1 })).toBe(
      true
    )
    expect(
      agentAutoProcessShouldRun(true, {
        ...baseCounts,
        queued: 3,
        running: 1,
        waiting: 1,
      })
    ).toBe(false)
  })
})

describe("agentApprovalActionsDisabled", () => {
  it("disables approval actions while work is pending or the permission is no longer pending", () => {
    const permission = AgentChatEventSchema.parse({
      type: "permission_request",
      permissionID: "permission-1",
      status: "pending",
    })

    expect(agentApprovalActionsDisabled(permission, false)).toBe(false)
    expect(agentApprovalActionsDisabled(permission, true)).toBe(true)
    expect(
      agentApprovalActionsDisabled(
        AgentChatEventSchema.parse({
          ...permission,
          status: "approved",
        }),
        false
      )
    ).toBe(true)
    expect(
      agentApprovalActionsDisabled(
        AgentChatEventSchema.parse({
          type: "permission_request",
          status: "pending",
        }),
        false
      )
    ).toBe(true)
  })
})

describe("agentApprovalDecisionLabel", () => {
  it("names only the approval action currently being submitted", () => {
    const permission = AgentChatEventSchema.parse({
      type: "permission_request",
      permissionID: "permission-1",
      status: "pending",
    })

    expect(agentApprovalDecisionLabel(null, permission, "approved")).toBe(
      "Approve"
    )
    expect(
      agentApprovalDecisionLabel(
        { permissionID: "permission-1", decision: "approved" },
        permission,
        "approved"
      )
    ).toBe("Approving")
    expect(
      agentApprovalDecisionLabel(
        { permissionID: "permission-1", decision: "approved" },
        permission,
        "denied"
      )
    ).toBe("Deny")
    expect(
      agentApprovalDecisionLabel(
        { permissionID: "permission-2", decision: "denied" },
        permission,
        "denied"
      )
    ).toBe("Deny")
  })
})

describe("upsertAgentChatEvent", () => {
  it("applies REST permission request responses with linked waiting messages", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-rest-permission",
        clientMessageID: "client-rest-permission",
        status: "queued",
        content: "Pause this after REST approval request.",
      }),
    ]

    const nextEvents = upsertAgentPermissionRequestResponse(
      events,
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-rest-create",
        messageID: "message-rest-permission",
        status: "pending",
        actionType: "project.create",
        title: "Create project",
        message: {
          type: "message",
          messageID: "message-rest-permission",
          clientMessageID: "client-rest-permission",
          status: "waiting_permission",
        },
      })
    )

    expect(
      nextEvents.find(
        (event) =>
          event.type === "message" &&
          event.messageID === "message-rest-permission"
      )?.status
    ).toBe("waiting_permission")
    expect(
      nextEvents.find(
        (event) => event.permissionID === "permission-rest-create"
      )?.status
    ).toBe("pending")
  })

  it("extracts websocket claim context without adding it to event history", () => {
    const context = agentThreadContextFromSocketEvent(
      AgentChatEventSchema.parse({
        type: "context",
        agentID: "main",
        threadID: "main",
        context: {
          seedPacket: { clientMessageID: "seed-1" },
          compactedState: null,
          contextLayers: [
            { type: "system", title: "System persona" },
            {
              type: "seed_packet",
              title: "Immutable seed packet",
              payload: { clientMessageID: "seed-1" },
            },
            {
              type: "raw_buffer",
              title: "Recent raw buffer",
              payload: { items: [] },
            },
          ],
          rawBuffer: [],
          rawBufferCount: 0,
          lastCompactedSequence: 0,
          compactionStatus: "idle",
        },
      })
    )

    expect(context?.seedPacket?.clientMessageID).toBe("seed-1")
    expect(context?.contextLayers.map((layer) => layer.type)).toEqual([
      "system",
      "seed_packet",
      "raw_buffer",
    ])
    expect(
      agentThreadContextFromSocketEvent(
        AgentChatEventSchema.parse({ type: "message", messageID: "message-1" })
      )
    ).toBeNull()
  })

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
        updatedAt: "2026-05-21T13:00:00Z",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-1"
      )?.status
    ).toBe("canceled")
    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-1"
      )?.updatedAt
    ).toBe("2026-05-21T13:00:00Z")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-1")?.status
    ).toBe("denied")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-1")
        ?.updatedAt
    ).toBe("2026-05-21T13:00:00Z")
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
        updatedAt: "2026-05-21T14:00:00Z",
      })
    )

    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-2"
      )?.status
    ).toBe("running")
    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-2"
      )?.updatedAt
    ).toBe("2026-05-21T14:00:00Z")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-2")?.status
    ).toBe("approved")
  })

  it("uses explicit linked message transitions from REST permission decisions", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-rest",
        messageID: "message-rest",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-rest",
        clientMessageID: "client-rest",
        status: "waiting_permission",
        content: "Use explicit REST response state.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_decision",
        permissionID: "permission-rest",
        messageID: "message-rest",
        status: "approved",
        updatedAt: "2026-05-22T14:00:00Z",
        message: {
          type: "message",
          messageID: "message-rest",
          clientMessageID: "client-rest",
          status: "completed",
          updatedAt: "2026-05-22T14:00:00Z",
        },
      })
    )

    expect(
      nextEvents.find(
        (event) =>
          event.type === "message" && event.messageID === "message-rest"
      )?.status
    ).toBe("completed")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-rest")
        ?.status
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
        updatedAt: "2026-05-21T15:00:00Z",
      })
    )

    expect(
      nextEvents.find((event) => event.permissionID === "permission-3")?.status
    ).toBe("canceled")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-3")
        ?.updatedAt
    ).toBe("2026-05-21T15:00:00Z")
    expect(
      nextEvents.find(
        (event) => event.type === "message" && event.messageID === "message-3"
      )?.status
    ).toBe("canceled")
  })

  it("keeps terminal messages terminal when canceled permission events arrive", () => {
    const events: AgentChatEvent[] = [
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-canceled",
        messageID: "message-canceled",
        status: "pending",
      }),
      AgentChatEventSchema.parse({
        type: "message",
        messageID: "message-canceled",
        clientMessageID: "client-canceled",
        status: "canceled",
        content: "This task already stopped.",
      }),
    ]

    const nextEvents = upsertAgentChatEvent(
      events,
      AgentChatEventSchema.parse({
        type: "permission_request",
        permissionID: "permission-canceled",
        messageID: "message-canceled",
        status: "canceled",
        updatedAt: "2026-05-22T20:00:00Z",
      })
    )

    expect(
      nextEvents.find(
        (event) =>
          event.type === "message" && event.messageID === "message-canceled"
      )?.status
    ).toBe("canceled")
    expect(
      nextEvents.find((event) => event.permissionID === "permission-canceled")
        ?.status
    ).toBe("canceled")
  })
})
