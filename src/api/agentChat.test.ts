import { describe, expect, it, vi } from "vitest"
import { fetchDittoAPIOrThrow as fetchSimulatorDittoAPIOrThrow } from "@/simulator/mockFetchDittoAPI"
import {
  ACLListSchema,
  CollaborationAgentListSchema,
  CollaborationAgentSchema,
  OrgListSchema,
  ProjectListSchema,
} from "./collaboration"
import {
  AgentChatContextSchema,
  type AgentChatEvent,
  AgentChatEventSchema,
  AgentChatQueueSummaryListSchema,
  agentChatSessionWebSocketURL,
  agentChatWebSocketURL,
  claimAgentChatMessages,
  connectAgentChat,
  connectAgentChatSession,
  decideAgentPermission,
  decideAgentPermissionRequest,
  enqueueAgentChatMessage,
  getAgentChatContext,
  listAgentChatMessages,
  listAgentChatQueueSummaries,
  listPendingAgentPermissions,
  requestAgentPermission,
  requestAgentPermissionRequest,
  sendAgentMessage,
  sendAgentMessageClaim,
  sendAgentMessageStatusUpdate,
  subscribeAgentChatThread,
  unsubscribeAgentChatThread,
  updateAgentChatMessageStatus,
} from "./agentChat"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))

describe("agent chat api", () => {
  it("builds websocket urls for v5 agent chat", () => {
    expect(agentChatWebSocketURL("main agent", "thread/one")).toBe(
      "wss://api.example.test/api/v5/agents/chat/ws"
    )
    expect(agentChatWebSocketURL("main", "thread", "token.123")).toBe(
      "wss://api.example.test/api/v5/agents/chat/ws?token=token.123"
    )
    expect(agentChatSessionWebSocketURL("token.123")).toBe(
      "wss://api.example.test/api/v5/agents/chat/ws?token=token.123"
    )
  })

  it("parses queue and permission events with stable defaults", () => {
    const message = AgentChatEventSchema.parse({
      type: "message",
      messageID: "msg-1",
      clientMessageID: "client-1",
      status: "queued",
      sequence: 7,
      content: "Queued content",
    })
    expect(message.error).toBe("")
    expect(message.sequence).toBe(7)
    expect(message.content).toBe("Queued content")
    expect(message.updatedAt).toBe("")

    const permission = AgentChatEventSchema.parse({
      type: "permission_request",
      permissionID: "permission-1",
      actionType: "project.create",
      title: "Create Launch Project",
      payload: { slug: "launch" },
    })
    expect(permission.status).toBe("")
    expect(permission.agentID).toBe("")
    expect(permission.payload?.slug).toBe("launch")
  })

  it("parses backend context layers with array payloads", () => {
    const context = AgentChatContextSchema.parse({
      seedPacket: { clientMessageID: "seed-1" },
      compactedState: { compactedCount: 1 },
      contextLayers: [
        {
          type: "system",
          title: "System persona",
          content: "Main Agent",
        },
        {
          type: "raw_buffer",
          title: "Recent raw buffer",
          payload: [
            {
              type: "message",
              messageID: "message-1",
              status: "queued",
            },
          ],
        },
      ],
      rawBuffer: [],
    })

    expect(context.contextLayers[1]?.payload).toEqual([
      expect.objectContaining({ messageID: "message-1" }),
    ])
  })

  it("parses permission decisions with linked message transitions", () => {
    const decision = AgentChatEventSchema.parse({
      type: "permission_decision",
      permissionID: "permission-1",
      messageID: "message-1",
      status: "approved",
      message: {
        type: "message",
        messageID: "message-1",
        clientMessageID: "client-1",
        status: "running",
      },
    })

    expect(decision.message?.status).toBe("running")
    expect(decision.message?.clientMessageID).toBe("client-1")
  })

  it("parses queue summaries with count defaults", () => {
    const summary = AgentChatQueueSummaryListSchema.parse({
      items: [
        {
          agentID: "ops-agent",
          threadID: "ops-agent",
          runningCount: 1,
        },
      ],
    })

    expect(summary.items[0]?.agentTitle).toBe("")
    expect(summary.items[0]?.queuedCount).toBe(0)
    expect(summary.items[0]?.runningCount).toBe(1)
    expect(summary.items[0]?.lastActivityAt).toBe("")
  })

  it("serializes websocket client events", () => {
    const sent: string[] = []
    const socket = {
      send: (value: string) => sent.push(value),
      close: () => undefined,
    }

    sendAgentMessage(socket, {
      clientMessageID: "client-1",
      content: "Queue this",
      metadata: { source: "test" },
    })
    requestAgentPermission(socket, {
      actionType: "project.create",
      title: "Create project",
      payload: { slug: "launch" },
    })
    decideAgentPermission(socket, {
      permissionID: "permission-1",
      decision: "approved",
    })

    expect(sent.map((value) => JSON.parse(value).type)).toEqual([
      "enqueue",
      "request_permission",
      "permission_decision",
    ])
    expect(JSON.parse(sent[2]).decision).toBe("approved")
  })

  it("serializes session websocket thread controls", () => {
    const sent: string[] = []
    const socket = {
      send: (value: string) => sent.push(value),
      close: () => undefined,
    }

    subscribeAgentChatThread(socket, {
      agentId: "research",
      threadId: "thread-a",
    })
    sendAgentMessage(socket, {
      agentId: "research",
      threadId: "thread-a",
      clientMessageID: "client-thread-a",
      content: "Queue this in thread A",
    })
    unsubscribeAgentChatThread(socket, {
      agentId: "research",
      threadId: "thread-a",
    })

    expect(sent.map((value) => JSON.parse(value).type)).toEqual([
      "subscribe_thread",
      "enqueue",
      "unsubscribe_thread",
    ])
    expect(JSON.parse(sent[1])).toMatchObject({
      agentID: "research",
      threadID: "thread-a",
    })
  })

  it("multiplexes simulator session websocket subscriptions", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChatSession("token", (event) =>
      received.push(event)
    )
    await Promise.resolve()

    subscribeAgentChatThread(socket, {
      agentId: "agent-a",
      threadId: "thread-a",
    })
    subscribeAgentChatThread(socket, {
      agentId: "agent-b",
      threadId: "thread-b",
    })
    sendAgentMessage(socket, {
      agentId: "agent-a",
      threadId: "thread-a",
      clientMessageID: "session-a",
      content: "Run A",
    })
    sendAgentMessage(socket, {
      agentId: "agent-b",
      threadId: "thread-b",
      clientMessageID: "session-b",
      content: "Run B",
    })

    const messages = received.filter((event) => event.type === "message")
    expect(messages.map((event) => event.agentID)).toEqual([
      "agent-a",
      "agent-b",
    ])
    expect(messages.map((event) => event.threadID)).toEqual([
      "thread-a",
      "thread-b",
    ])
    socket.close()
    vi.unstubAllEnvs()
  })

  it("shares simulator websocket events with history reads", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: string[] = []
    const socket = connectAgentChat("main", "thread-1", "token", (event) =>
      received.push(event.type)
    )

    await Promise.resolve()
    sendAgentMessage(socket, {
      clientMessageID: "client-sim-1",
      content: "Queue this",
      metadata: { source: "test" },
    })
    requestAgentPermission(socket, {
      actionType: "project.update",
      title: "Update project",
      payload: { resourceID: "project-sim-1" },
    })

    const history = await listAgentChatMessages("main", "thread-1")

    expect(received).toEqual(["ready", "message", "permission_request"])
    expect(history.items.map((item) => item.type)).toEqual([
      "message",
      "permission_request",
    ])

    const permission = history.items.find(
      (item) => item.type === "permission_request"
    )
    expect(permission?.status).toBe("pending")

    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })

    const decidedHistory = await listAgentChatMessages("main", "thread-1")
    const decidedPermission = decidedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    expect(decidedPermission?.status).toBe("approved")
    expect(decidedPermission?.payload?.resourceID).toBe("project-sim-1")
    expect(decidedPermission?.payload?.actionType).toBe("project.update")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("enqueues a simulator message and resolves the matching queue event", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")

    const event = await enqueueAgentChatMessage("main", "thread-helper", {
      clientMessageID: "client-helper-1",
      content: "Queue from composer",
      metadata: { source: "test" },
    })
    const history = await listAgentChatMessages("main", "thread-helper")

    expect(event.type).toBe("message")
    expect(event.status).toBe("queued")
    expect(event.clientMessageID).toBe("client-helper-1")
    expect(event.agentID).toBe("main")
    expect(event.threadID).toBe("thread-helper")
    expect(history.items).toHaveLength(1)
    expect(history.items[0]?.content).toBe("Queue from composer")
    expect(history.items[0]?.threadID).toBe("thread-helper")
    vi.unstubAllEnvs()
  })

  it("requests simulator permission over the REST helper and returns the linked waiting message", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")

    const queued = await enqueueAgentChatMessage("main", "thread-rest-perm", {
      clientMessageID: "client-rest-perm-1",
      content: "Pause for review",
    })
    const permission = await requestAgentPermissionRequest({
      agentId: "main",
      threadId: "thread-rest-perm",
      messageID: queued.messageID,
      actionType: "workflow.review",
      title: "Review queued message",
      payload: { scope: "simulator" },
    })
    const history = await listAgentChatMessages("main", "thread-rest-perm")

    expect(permission.type).toBe("permission_request")
    expect(permission.status).toBe("pending")
    expect(permission.expiresAt).toBe("")
    expect(permission.message?.status).toBe("waiting_permission")
    expect(
      history.items.find((item) => item.messageID === queued.messageID)?.status
    ).toBe("waiting_permission")
    vi.unstubAllEnvs()
  })

  it("approves simulator resource actions over REST and resumes the linked queue message", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")

    const queued = await enqueueAgentChatMessage("main", "thread-rest-action", {
      clientMessageID: "client-rest-action-1",
      content: "Create a project after approval",
    })
    const permission = await requestAgentPermissionRequest({
      agentId: "main",
      threadId: "thread-rest-action",
      messageID: queued.messageID,
      actionType: "project.create",
      title: "Create REST simulator project",
      payload: {
        title: "REST Simulator Project",
        slug: "rest-simulator-project",
        goals: "Exercise durable simulator approvals",
      },
    })

    expect(permission.status).toBe("pending")
    expect(permission.expiresAt).toBe("")
    expect(permission.message?.status).toBe("waiting_permission")

    const decision = await decideAgentPermissionRequest({
      permissionID: permission.permissionID,
      agentId: "main",
      threadId: "thread-rest-action",
      decision: "approved",
      payload: { decidedFrom: "rest-command-center" },
    })
    const history = await listAgentChatMessages("main", "thread-rest-action")
    const projects = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/projects",
      ProjectListSchema
    )
    const pending = await listPendingAgentPermissions({
      agentId: "main",
      threadId: "thread-rest-action",
    })

    expect(decision.status).toBe("approved")
    expect(decision.message?.messageID).toBe(queued.messageID)
    expect(decision.message?.status).toBe("queued")
    expect(decision.payload?.resourceType).toBe("project")
    expect(decision.payload?.actionType).toBe("project.create")
    expect(
      projects.items.some(
        (project) => project.id === decision.payload?.resourceID
      )
    ).toBe(true)
    expect(
      history.items.find((item) => item.messageID === queued.messageID)?.status
    ).toBe("queued")
    expect(pending.items).toHaveLength(0)
    vi.unstubAllEnvs()
  })

  it("denies simulator resource actions over REST and cancels the linked queue message", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")

    const queued = await enqueueAgentChatMessage("main", "thread-rest-deny", {
      clientMessageID: "client-rest-deny-1",
      content: "Create a project only if approved",
    })
    const permission = await requestAgentPermissionRequest({
      agentId: "main",
      threadId: "thread-rest-deny",
      messageID: queued.messageID,
      actionType: "project.create",
      title: "Create denied simulator project",
      payload: {
        title: "Denied REST Simulator Project",
        slug: "denied-rest-simulator-project",
      },
    })

    const decision = await decideAgentPermissionRequest({
      permissionID: permission.permissionID,
      agentId: "main",
      threadId: "thread-rest-deny",
      decision: "denied",
      payload: { reason: "not now" },
    })
    const history = await listAgentChatMessages("main", "thread-rest-deny")
    const projects = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/projects",
      ProjectListSchema
    )
    const pending = await listPendingAgentPermissions({
      agentId: "main",
      threadId: "thread-rest-deny",
    })

    expect(decision.status).toBe("denied")
    expect(decision.message?.messageID).toBe(queued.messageID)
    expect(decision.message?.status).toBe("canceled")
    expect(decision.payload?.reason).toBe("not now")
    expect(decision.payload?.resourceType).toBeUndefined()
    expect(
      history.items.find((item) => item.messageID === queued.messageID)?.status
    ).toBe("canceled")
    expect(
      projects.items.some(
        (project) => project.slug === "denied-rest-simulator-project"
      )
    ).toBe(false)
    expect(pending.items).toHaveLength(0)
    vi.unstubAllEnvs()
  })

  it("records alternateInstruction in the denied decision payload and enqueues a follow-up user message", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")

    const queued = await enqueueAgentChatMessage("main", "thread-alt-instr", {
      clientMessageID: "client-alt-1",
      content: "Delete the Atlas project.",
    })
    const permission = await requestAgentPermissionRequest({
      agentId: "main",
      threadId: "thread-alt-instr",
      messageID: queued.messageID,
      actionType: "project.delete",
      title: "Delete project Atlas",
      payload: { projectID: "atlas-project-id" },
    })

    // User clicks "Tell Ditto to do something different" — frontend sends a
    // denied decision with alternateInstruction in the payload, then enqueues
    // the alternate instruction as a new user message so the agent picks it up.
    const decision = await decideAgentPermissionRequest({
      permissionID: permission.permissionID,
      agentId: "main",
      threadId: "thread-alt-instr",
      decision: "denied",
      payload: {
        decidedFrom: "collaboration-command-center",
        alternateInstruction: "Archive it instead — keep the data around.",
      },
    })
    const followUp = await enqueueAgentChatMessage("main", "thread-alt-instr", {
      clientMessageID: "client-alt-followup",
      content: "Archive it instead — keep the data around.",
      metadata: {
        source: "collaboration-command-center",
        alternateInstruction: true,
        priorPermissionID: permission.permissionID,
        priorActionType: "project.delete",
      },
    })
    const history = await listAgentChatMessages("main", "thread-alt-instr")

    expect(decision.status).toBe("denied")
    expect(decision.payload?.alternateInstruction).toBe(
      "Archive it instead — keep the data around."
    )
    expect(decision.message?.status).toBe("canceled")
    expect(followUp.status).toBe("queued")
    expect(followUp.content).toBe("Archive it instead — keep the data around.")
    expect(followUp.role).toBe("user")
    expect(
      history.items.some(
        (item) => item.clientMessageID === "client-alt-followup"
      )
    ).toBe(true)
    expect(
      history.items.find((item) => item.messageID === queued.messageID)?.status
    ).toBe("canceled")
    vi.unstubAllEnvs()
  })

  it("returns simulator thread context with seed, compacted state, and raw buffer", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const agentId = "context-agent"
    const threadId = "thread-context"
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(agentId, threadId, "token", (event) =>
      received.push(event)
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "workflow.stale",
      title: "Old decided approval",
      payload: { scope: "stale" },
    })
    requestAgentPermission(socket, {
      actionType: "workflow.pending",
      title: "Old pending approval",
      payload: { scope: "pending" },
    })
    const stalePermission = received.find(
      (event) => event.title === "Old decided approval"
    )
    const pendingPermission = received.find(
      (event) => event.title === "Old pending approval"
    )
    await decideAgentPermissionRequest({
      permissionID: stalePermission?.permissionID ?? "",
      decision: "denied",
      payload: { reason: "stale" },
    })

    for (let index = 1; index <= 13; index++) {
      sendAgentMessage(socket, {
        clientMessageID: `context-${index}`,
        content: `Context task ${index}`,
      })
    }
    const claimed = await claimAgentChatMessages({
      agentId,
      threadId,
      limit: 25,
    })
    expect(claimed.context?.contextLayers.map((layer) => layer.type)).toEqual([
      "system",
      "seed_packet",
      "raw_buffer",
    ])
    expect(claimed.context?.rawBuffer.length).toBeGreaterThanOrEqual(13)
    for (const item of claimed.items) {
      await updateAgentChatMessageStatus({
        agentId,
        threadId,
        messageID: item.messageID,
        status: "completed",
      })
    }
    requestAgentPermission(socket, {
      actionType: "workflow.recent",
      title: "Recent decided approval",
      requestedAt: "2999-01-01T00:00:00.000Z",
      payload: { scope: "recent" },
    })
    const recentPermission = received.find(
      (event) => event.title === "Recent decided approval"
    )
    await decideAgentPermissionRequest({
      permissionID: recentPermission?.permissionID ?? "",
      decision: "approved",
      payload: { result: "ok" },
    })

    const context = await getAgentChatContext(agentId, threadId)

    expect(context.seedPacket?.clientMessageID).toBe("context-1")
    expect(context.compactedState?.compactedCount).toBeGreaterThan(0)
    expect(context.compactedState?.summary).toContain("Compacted tasks")
    expect(context.compactedState?.summary).toContain("workflow.stale denied")
    expect(context.compactedState?.totalCompactedCount).toBeGreaterThan(0)
    expect(context.compactedState?.compactedPermissionCount).toBe(1)
    expect(context.compactedState?.compactedPermissions).toEqual([
      expect.objectContaining({
        permissionID: stalePermission?.permissionID,
        actionType: "workflow.stale",
        status: "denied",
      }),
    ])
    expect(context.compactedState?.previous).toBeUndefined()
    expect(context.contextLayers.map((layer) => layer.type)).toEqual([
      "system",
      "seed_packet",
      "compacted_state",
      "raw_buffer",
    ])
    expect(context.lastCompactedSequence).toBeGreaterThan(0)
    expect(context.rawBuffer.length).toBeLessThanOrEqual(8)
    expect(
      context.rawBuffer
        .filter((event) => event.type === "message")
        .every((event) => event.sequence > context.lastCompactedSequence)
    ).toBe(true)
    expect(
      context.rawBuffer.some(
        (event) => event.permissionID === stalePermission?.permissionID
      )
    ).toBe(false)
    expect(
      context.rawBuffer.some(
        (event) => event.permissionID === pendingPermission?.permissionID
      )
    ).toBe(true)
    expect(
      context.rawBuffer.some(
        (event) => event.permissionID === recentPermission?.permissionID
      )
    ).toBe(true)
    expect(
      context.rawBuffer.find(
        (event) => event.permissionID === pendingPermission?.permissionID
      )?.status
    ).toBe("pending")
    expect(
      context.rawBuffer.find(
        (event) => event.permissionID === recentPermission?.permissionID
      )?.status
    ).toBe("approved")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("keeps simulator enqueue retries idempotent by client message id", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "duplicate-agent",
      "thread-duplicate",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "duplicate-sim-1",
      content: "Original simulator task",
      metadata: { attempt: "first" },
    })
    const claimed = await claimAgentChatMessages({
      agentId: "duplicate-agent",
      threadId: "thread-duplicate",
      limit: 1,
    })
    expect(claimed.items[0]?.status).toBe("running")
    expect(claimed.items[0]?.agentID).toBe("duplicate-agent")
    expect(claimed.items[0]?.threadID).toBe("thread-duplicate")

    sendAgentMessage(socket, {
      clientMessageID: "duplicate-sim-1",
      content: "Retry should not mutate the running task",
      metadata: { attempt: "retry" },
    })

    const messageEvents = received.filter((event) => event.type === "message")
    expect(messageEvents).toHaveLength(2)
    expect(messageEvents[1]?.messageID).toBe(messageEvents[0]?.messageID)
    expect(messageEvents[1]?.content).toBe("Original simulator task")
    expect(messageEvents[1]?.status).toBe("running")
    expect(messageEvents[1]?.payload?.attempt).toBe("first")

    const history = await listAgentChatMessages(
      "duplicate-agent",
      "thread-duplicate"
    )
    expect(
      history.items.filter((item) => item.type === "message")
    ).toHaveLength(1)
    expect(history.items[0]?.content).toBe("Original simulator task")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("claims and updates simulator queue messages in sequence", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "claim-agent",
      "thread-claim",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "claim-sim-1",
      content: "First simulator task",
    })
    sendAgentMessage(socket, {
      clientMessageID: "claim-sim-2",
      content: "Second simulator task",
    })
    sendAgentMessage(socket, {
      clientMessageID: "claim-sim-3",
      content: "Third simulator task",
    })

    const claimed = await claimAgentChatMessages({
      agentId: "claim-agent",
      threadId: "thread-claim",
      limit: 2,
    })

    expect(claimed.items.map((item) => item.clientMessageID)).toEqual([
      "claim-sim-1",
      "claim-sim-2",
    ])
    expect(claimed.items[0]?.status).toBe("running")
    expect(claimed.items[0]?.content).toBe("First simulator task")

    const completed = await updateAgentChatMessageStatus({
      agentId: "claim-agent",
      threadId: "thread-claim",
      messageID: claimed.items[0]?.messageID ?? "",
      status: "completed",
    })
    expect(completed.status).toBe("completed")
    expect(completed.updatedAt).not.toBe("")

    const secondClaim = await claimAgentChatMessages({
      agentId: "claim-agent",
      threadId: "thread-claim",
      limit: 10,
    })
    expect(secondClaim.items.map((item) => item.clientMessageID)).toEqual([
      "claim-sim-3",
    ])

    const history = await listAgentChatMessages("claim-agent", "thread-claim")
    expect(history.items.map((item) => item.clientMessageID)).toEqual([
      "claim-sim-1",
      "claim-sim-2",
      "claim-sim-3",
    ])
    const statuses = Object.fromEntries(
      history.items.map((item) => [item.clientMessageID, item.status])
    )
    expect(statuses["claim-sim-1"]).toBe("completed")
    expect(statuses["claim-sim-2"]).toBe("running")
    expect(statuses["claim-sim-3"]).toBe("running")
    const completedHistoryItem = history.items.find(
      (item) => item.clientMessageID === "claim-sim-1"
    )
    expect(completedHistoryItem?.updatedAt).toBe(completed.updatedAt)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("summarizes active simulator queue work across threads", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "summary-agent",
      "summary-agent",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "summary-sim-1",
      content: "Running simulator task",
    })
    sendAgentMessage(socket, {
      clientMessageID: "summary-sim-2",
      content: "Queued simulator task",
    })

    await claimAgentChatMessages({
      agentId: "summary-agent",
      threadId: "summary-agent",
      limit: 1,
    })

    const approvalSocket = connectAgentChat(
      "summary-agent",
      "approval-thread",
      "token",
      () => undefined
    )
    await Promise.resolve()
    requestAgentPermission(approvalSocket, {
      actionType: "approval.review",
      title: "Review simulator work",
    })

    const summaries = await listAgentChatQueueSummaries({
      agentId: "summary-agent",
    })
    const byThread = Object.fromEntries(
      summaries.items.map((item) => [item.threadID, item])
    )

    expect(byThread["summary-agent"]).toMatchObject({
      queuedCount: 1,
      runningCount: 1,
      waitingCount: 0,
      pendingPermissionCount: 0,
    })
    expect(byThread["approval-thread"]).toMatchObject({
      queuedCount: 0,
      runningCount: 0,
      waitingCount: 0,
      pendingPermissionCount: 1,
    })

    socket.close()
    approvalSocket.close()
    vi.unstubAllEnvs()
  })

  it("removes denied linked approvals from simulator queue summaries", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "summary-deny-agent",
      "summary-deny-thread",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "summary-deny-sim-1",
      content: "Wait for approval before continuing.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "summary-deny-agent",
      threadId: "summary-deny-thread",
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.review",
      title: "Review before continuing",
    })

    const waitingSummaries = await listAgentChatQueueSummaries({
      agentId: "summary-deny-agent",
    })
    expect(waitingSummaries.items[0]).toMatchObject({
      agentID: "summary-deny-agent",
      threadID: "summary-deny-thread",
      queuedCount: 0,
      runningCount: 0,
      waitingCount: 1,
      pendingPermissionCount: 1,
    })

    const waitingHistory = await listAgentChatMessages(
      "summary-deny-agent",
      "summary-deny-thread"
    )
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    await decideAgentPermissionRequest({
      permissionID: permission?.permissionID ?? "",
      decision: "denied",
      payload: { reason: "not now" },
      agentId: "summary-deny-agent",
      threadId: "summary-deny-thread",
    })

    const deniedSummaries = await listAgentChatQueueSummaries({
      agentId: "summary-deny-agent",
    })
    expect(
      deniedSummaries.items.some(
        (item) => item.threadID === "summary-deny-thread"
      )
    ).toBe(false)

    socket.close()
    vi.unstubAllEnvs()
  })

  it("resumes approved linked approvals in simulator queue summaries", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "summary-approve-agent",
      "summary-approve-thread",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "summary-approve-sim-1",
      content: "Continue after approval.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "summary-approve-agent",
      threadId: "summary-approve-thread",
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.review",
      title: "Review before continuing",
    })

    const waitingSummaries = await listAgentChatQueueSummaries({
      agentId: "summary-approve-agent",
    })
    expect(waitingSummaries.items[0]).toMatchObject({
      queuedCount: 0,
      runningCount: 0,
      waitingCount: 1,
      pendingPermissionCount: 1,
    })

    const waitingHistory = await listAgentChatMessages(
      "summary-approve-agent",
      "summary-approve-thread"
    )
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    await decideAgentPermissionRequest({
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
      agentId: "summary-approve-agent",
      threadId: "summary-approve-thread",
    })

    const approvedSummaries = await listAgentChatQueueSummaries({
      agentId: "summary-approve-agent",
    })
    expect(approvedSummaries.items[0]).toMatchObject({
      agentID: "summary-approve-agent",
      threadID: "summary-approve-thread",
      queuedCount: 1,
      runningCount: 0,
      waitingCount: 0,
      pendingPermissionCount: 0,
    })

    socket.close()
    vi.unstubAllEnvs()
  })

  it("preserves simulator queue summaries for thread IDs with colons", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const threadId = "project:launch:thread"
    const socket = connectAgentChat(
      "colon-summary-agent",
      threadId,
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "colon-summary-sim-1",
      content: "Queue work on a colon-delimited thread.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "colon-summary-agent",
      threadId,
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.review",
      title: "Review colon-delimited thread",
    })

    const summaries = await listAgentChatQueueSummaries({
      agentId: "colon-summary-agent",
    })
    expect(summaries.items[0]).toMatchObject({
      agentID: "colon-summary-agent",
      threadID: threadId,
      queuedCount: 0,
      runningCount: 0,
      waitingCount: 1,
      pendingPermissionCount: 1,
    })

    const pending = await listPendingAgentPermissions({
      agentId: "colon-summary-agent",
      threadId,
    })
    expect(pending.items).toHaveLength(1)
    expect(pending.items[0]?.threadID).toBe(threadId)

    socket.close()
    vi.unstubAllEnvs()
  })

  it("updates simulator queue messages over the websocket", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const events: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "ws-status-agent",
      "thread-ws",
      "token",
      (event) => events.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "ws-status-sim-1",
      content: "Complete from the simulator websocket",
    })
    sendAgentMessageClaim(socket, { limit: 1, includeContext: true })
    await Promise.resolve()
    const contextEvent = events.find((event) => event.type === "context")
    expect(contextEvent?.context?.contextLayers[1]?.type).toBe("seed_packet")
    const claimed = events.find(
      (event) =>
        event.type === "message" &&
        event.clientMessageID === "ws-status-sim-1" &&
        event.status === "running"
    )

    sendAgentMessageStatusUpdate(socket, {
      messageID: claimed?.messageID ?? "",
      status: "completed",
    })
    await Promise.resolve()

    const completed = events.find(
      (event) =>
        event.type === "message" &&
        event.clientMessageID === "ws-status-sim-1" &&
        event.status === "completed"
    )
    expect(completed?.messageID).toBe(claimed?.messageID)

    sendAgentMessageStatusUpdate(socket, {
      messageID: claimed?.messageID ?? "",
      status: "running",
    })
    await Promise.resolve()
    expect(events.at(-1)?.type).toBe("error")
    expect(events.at(-1)?.error).toContain(
      'message status "completed" is terminal'
    )
    socket.close()
    vi.unstubAllEnvs()
  })

  it("claims large simulator queue bursts in order", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "burst-agent",
      "thread-burst",
      "token",
      () => undefined
    )
    await Promise.resolve()

    const queuedCount = 60
    for (let index = 1; index <= queuedCount; index += 1) {
      sendAgentMessage(socket, {
        clientMessageID: `burst-sim-${index}`,
        content: `Queued simulator burst task ${index}`,
      })
    }

    const claimedIDs: string[] = []
    for (const limit of [25, 25, 25]) {
      const claimed = await claimAgentChatMessages({
        agentId: "burst-agent",
        threadId: "thread-burst",
        limit,
      })
      claimedIDs.push(...claimed.items.map((item) => item.clientMessageID))
      expect(claimed.items.every((item) => item.status === "running")).toBe(
        true
      )
    }

    expect(claimedIDs).toEqual(
      Array.from(
        { length: queuedCount },
        (_, index) => `burst-sim-${index + 1}`
      )
    )

    const emptyClaim = await claimAgentChatMessages({
      agentId: "burst-agent",
      threadId: "thread-burst",
      limit: 25,
    })
    expect(emptyClaim.items).toEqual([])

    const history = await listAgentChatMessages("burst-agent", "thread-burst")
    expect(history.items.map((item) => item.clientMessageID)).toEqual(
      Array.from(
        { length: queuedCount },
        (_, index) => `burst-sim-${index + 1}`
      )
    )
    expect(history.items.filter((item) => item.status === "queued")).toEqual([])
    expect(
      history.items.filter((item) => item.status === "running")
    ).toHaveLength(queuedCount)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects simulator status updates outside the agent thread", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "scoped-agent",
      "thread-scoped",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "scoped-sim-1",
      content: "Keep this status scoped",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "scoped-agent",
      threadId: "thread-scoped",
      limit: 1,
    })

    await expect(
      updateAgentChatMessageStatus({
        agentId: "other-agent",
        threadId: "thread-scoped",
        messageID: claimed.items[0]?.messageID ?? "",
        status: "completed",
      })
    ).rejects.toThrow("message does not belong to this agent thread")

    await expect(
      updateAgentChatMessageStatus({
        agentId: "scoped-agent",
        threadId: "wrong-thread",
        messageID: claimed.items[0]?.messageID ?? "",
        status: "completed",
      })
    ).rejects.toThrow("message does not belong to this agent thread")

    const history = await listAgentChatMessages("scoped-agent", "thread-scoped")
    expect(history.items[0]?.status).toBe("running")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects invalid simulator message status transitions", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "transition-agent",
      "thread-transition",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "transition-sim-1",
      content: "Complete this once",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "transition-agent",
      threadId: "thread-transition",
      limit: 1,
    })
    const messageID = claimed.items[0]?.messageID ?? ""

    await updateAgentChatMessageStatus({
      agentId: "transition-agent",
      threadId: "thread-transition",
      messageID,
      status: "completed",
    })

    await expect(
      updateAgentChatMessageStatus({
        agentId: "transition-agent",
        threadId: "thread-transition",
        messageID,
        status: "running",
      })
    ).rejects.toThrow('message status "completed" is terminal')
    await expect(
      updateAgentChatMessageStatus({
        agentId: "transition-agent",
        threadId: "thread-transition",
        messageID: "missing-message",
        status: "running",
      })
    ).rejects.toThrow("message does not belong to this agent thread")

    const history = await listAgentChatMessages(
      "transition-agent",
      "thread-transition"
    )
    expect(history.items[0]?.status).toBe("completed")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("parks linked simulator messages while permission is pending", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "wait-agent",
      "thread-wait",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "wait-sim-1",
      content: "Create the project after approval",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "wait-agent",
      threadId: "thread-wait",
      limit: 1,
    })
    expect(claimed.items[0]?.status).toBe("running")

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Create simulator project",
      payload: { title: "Simulator Project" },
    })

    const waitingHistory = await listAgentChatMessages(
      "wait-agent",
      "thread-wait"
    )
    const waitingMessage = waitingHistory.items.find(
      (item) => item.clientMessageID === "wait-sim-1"
    )
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    expect(waitingMessage?.status).toBe("waiting_permission")
    expect(permission?.messageID).toBe(claimed.items[0]?.messageID)
    expect(
      received.some(
        (item) =>
          item.type === "message" &&
          item.messageID === claimed.items[0]?.messageID &&
          item.status === "waiting_permission"
      )
    ).toBe(true)

    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })
    const decisionEvent = received.find(
      (item) =>
        item.type === "permission_decision" &&
        item.permissionID === permission?.permissionID
    )
    const resumedEvent = received.find(
      (item) =>
        item.type === "message" &&
        item.messageID === claimed.items[0]?.messageID &&
        item.status === "queued"
    )
    expect(decisionEvent?.status).toBe("approved")
    expect(resumedEvent?.status).toBe("queued")
    const resumedHistory = await listAgentChatMessages(
      "wait-agent",
      "thread-wait"
    )
    const resumedMessage = resumedHistory.items.find(
      (item) => item.clientMessageID === "wait-sim-1"
    )
    expect(resumedMessage?.status).toBe("queued")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("cancels linked simulator messages when permission is denied", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "deny-agent",
      "thread-deny",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "deny-sim-1",
      content: "Only continue if this approval passes",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "deny-agent",
      threadId: "thread-deny",
      limit: 1,
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Continue simulator task",
    })

    const waitingHistory = await listAgentChatMessages(
      "deny-agent",
      "thread-deny"
    )
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    expect(
      waitingHistory.items.find((item) => item.clientMessageID === "deny-sim-1")
        ?.status
    ).toBe("waiting_permission")
    expect(
      received.some(
        (item) =>
          item.type === "message" &&
          item.messageID === claimed.items[0]?.messageID &&
          item.status === "waiting_permission"
      )
    ).toBe(true)

    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "denied",
    })

    const deniedEvent = received.find(
      (item) =>
        item.type === "permission_decision" &&
        item.permissionID === permission?.permissionID
    )
    const canceledEvent = received.find(
      (item) =>
        item.type === "message" &&
        item.messageID === claimed.items[0]?.messageID &&
        item.status === "canceled"
    )
    expect(deniedEvent?.status).toBe("denied")
    expect(canceledEvent?.status).toBe("canceled")

    const deniedHistory = await listAgentChatMessages(
      "deny-agent",
      "thread-deny"
    )
    expect(
      deniedHistory.items.find((item) => item.clientMessageID === "deny-sim-1")
        ?.status
    ).toBe("canceled")
    const context = await getAgentChatContext("deny-agent", "thread-deny")
    const canceledContextMessage = context.rawBuffer.find(
      (item) => item.type === "message" && item.clientMessageID === "deny-sim-1"
    )
    expect(context.rawBufferCount).toBe(1)
    expect(canceledContextMessage?.status).toBe("canceled")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("clears simulator queue summaries when terminal messages cancel linked approvals", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "terminal-summary-agent",
      "thread-terminal-summary",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "terminal-summary-1",
      content: "Cancel this waiting task directly",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "terminal-summary-agent",
      threadId: "thread-terminal-summary",
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Approve terminal summary task",
    })

    const waitingSummary = await listAgentChatQueueSummaries({
      agentId: "terminal-summary-agent",
    })
    expect(waitingSummary.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentID: "terminal-summary-agent",
          threadID: "thread-terminal-summary",
          waitingCount: 1,
          pendingPermissionCount: 1,
        }),
      ])
    )

    await updateAgentChatMessageStatus({
      agentId: "terminal-summary-agent",
      threadId: "thread-terminal-summary",
      messageID: claimed.items[0]?.messageID ?? "",
      status: "canceled",
    })

    const history = await listAgentChatMessages(
      "terminal-summary-agent",
      "thread-terminal-summary"
    )
    expect(
      history.items.find((item) => item.type === "permission_request")?.status
    ).toBe("canceled")
    const clearedSummary = await listAgentChatQueueSummaries({
      agentId: "terminal-summary-agent",
    })
    expect(
      clearedSummary.items.some(
        (item) => item.threadID === "thread-terminal-summary"
      )
    ).toBe(false)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("emits canceled simulator approvals after websocket terminal status updates", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "terminal-event-agent",
      "thread-terminal-event",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "terminal-event-1",
      content: "Cancel this waiting task over the websocket",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "terminal-event-agent",
      threadId: "thread-terminal-event",
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Approve terminal event task",
    })

    const permission = received.find(
      (event) => event.type === "permission_request"
    )
    expect(permission?.status).toBe("pending")

    sendAgentMessageStatusUpdate(socket, {
      messageID: claimed.items[0]?.messageID ?? "",
      status: "canceled",
    })

    expect(
      received.some(
        (event) =>
          event.type === "message" &&
          event.messageID === claimed.items[0]?.messageID &&
          event.status === "canceled"
      )
    ).toBe(true)
    expect(
      received.some(
        (event) =>
          event.type === "permission_request" &&
          event.permissionID === permission?.permissionID &&
          event.status === "canceled"
      )
    ).toBe(true)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects simulator resource approvals from non-main agents", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "support-agent",
      "thread-support",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "support-sim-1",
      content: "Try to create a project from a helper agent",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "support-agent",
      threadId: "thread-support",
      limit: 1,
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "project.create",
      title: "Create project",
      payload: { title: "Support Project", slug: "support-project" },
    })

    const error = received.find((event) => event.type === "error")
    expect(error?.error).toContain("only the main agent")

    const history = await listAgentChatMessages(
      "support-agent",
      "thread-support"
    )
    expect(
      history.items.some((item) => item.type === "permission_request")
    ).toBe(false)
    expect(history.items[0]?.status).toBe("running")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects malformed simulator resource approval payloads", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "main",
      "thread-malformed-resource-approval",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    const malformedRequests = [
      {
        actionType: "project.create",
        payload: { title: "Missing slug" },
        error: "project.create requires title and slug",
      },
      {
        actionType: "project.update",
        payload: { title: "Missing id" },
        error: "project.update requires resourceID or projectID",
      },
      {
        actionType: "org.create",
        payload: { slug: "missing-name" },
        error: "org.create requires slug and name",
      },
      {
        actionType: "org.update",
        payload: { name: "Missing id" },
        error: "org.update requires resourceID or orgID",
      },
      {
        actionType: "agent.create",
        payload: { slug: "missing-title" },
        error: "agent.create requires title",
      },
      {
        actionType: "agent.update",
        payload: { title: "Missing id" },
        error: "agent.update requires resourceID or agentID",
      },
      {
        actionType: "resource.grant",
        payload: { role: "runner" },
        error: "resource.grant requires resourceID or projectID",
      },
      {
        actionType: "resource.grant",
        payload: {
          resourceID: "project-1",
          agentID: "missing-agent",
          role: "runner",
        },
        error: "resource.grant target agent is not manageable",
      },
      {
        actionType: "resource.revoke",
        payload: { role: "runner" },
        error: "resource.revoke requires aclID or resourceID",
      },
    ]

    for (const request of malformedRequests) {
      requestAgentPermission(socket, {
        actionType: request.actionType,
        title: `Malformed ${request.actionType}`,
        payload: request.payload,
      })
    }

    const errors = received.filter((event) => event.type === "error")
    expect(errors.map((event) => event.error)).toEqual(
      malformedRequests.map((request) => request.error)
    )
    expect(received.some((event) => event.type === "permission_request")).toBe(
      false
    )

    const history = await listAgentChatMessages(
      "main",
      "thread-malformed-resource-approval"
    )
    expect(
      history.items.some((item) => item.type === "permission_request")
    ).toBe(false)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects simulator permissions with invalid expiry timestamps", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "main",
      "thread-invalid-expiry",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "workflow.update",
      title: "Update workflow",
      expiresAt: "tomorrow",
      payload: { resourceID: "workflow-invalid-expiry" },
    })

    const error = received.find((event) => event.type === "error")
    expect(error?.error).toContain("expiresAt must be RFC3339")

    const history = await listAgentChatMessages("main", "thread-invalid-expiry")
    expect(
      history.items.some((item) => item.type === "permission_request")
    ).toBe(false)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("expires past-due simulator permissions before listing or deciding", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-expired-permission",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "expired-permission-sim-1",
      content: "Only continue while approval is still fresh.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "main",
      threadId: "thread-expired-permission",
      limit: 1,
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.update",
      title: "Update workflow",
      expiresAt: "2026-01-01T00:00:00.000Z",
      payload: { resourceID: "workflow-expired" },
    })

    const summaries = await listAgentChatQueueSummaries({ agentId: "main" })
    expect(
      summaries.items.some(
        (item) => item.threadID === "thread-expired-permission"
      )
    ).toBe(false)

    const pending = await listPendingAgentPermissions()
    expect(pending.items.some((item) => item.title === "Update workflow")).toBe(
      false
    )

    const history = await listAgentChatMessages(
      "main",
      "thread-expired-permission"
    )
    const permission = history.items.find(
      (item) => item.type === "permission_request"
    )
    expect(permission?.status).toBe("expired")
    expect(
      history.items.find(
        (item) => item.clientMessageID === "expired-permission-sim-1"
      )?.status
    ).toBe("canceled")
    const context = await getAgentChatContext(
      "main",
      "thread-expired-permission"
    )
    expect(context.rawBufferCount).toBe(1)
    expect(
      context.rawBuffer.find(
        (item) => item.clientMessageID === "expired-permission-sim-1"
      )?.status
    ).toBe("canceled")
    await expect(
      decideAgentPermissionRequest({
        permissionID: permission?.permissionID ?? "",
        decision: "approved",
      })
    ).rejects.toThrow("permission request is not pending")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects simulator resource approvals when main lacks project capability", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/main",
      CollaborationAgentSchema,
      {
        method: "PATCH",
        body: { canCreateProjects: false },
      }
    )
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "main",
      "thread-resource-capability",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    try {
      requestAgentPermission(socket, {
        actionType: "resource.grant",
        title: "Link simulator project",
        payload: {
          resourceType: "project",
          resourceID: "44444444-4444-4444-8444-444444444444",
          role: "runner",
        },
      })

      expect(received.some((item) => item.type === "permission_request")).toBe(
        false
      )
      expect(
        received.some(
          (item) =>
            item.type === "error" &&
            item.error.includes("project resource approvals")
        )
      ).toBe(true)
      const history = await listAgentChatMessages(
        "main",
        "thread-resource-capability"
      )
      expect(
        history.items.some((item) => item.type === "permission_request")
      ).toBe(false)
    } finally {
      socket.close()
      await fetchSimulatorDittoAPIOrThrow(
        () => "/api/v5/agents/main",
        CollaborationAgentSchema,
        {
          method: "PATCH",
          body: { canCreateProjects: true },
        }
      )
      vi.unstubAllEnvs()
    }
  })

  it("does not persist simulator permissions when linked messages cannot wait", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "invalid-wait-agent",
      "thread-invalid-wait",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "invalid-wait-sim-1",
      content: "Finish this before asking for approval",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "invalid-wait-agent",
      threadId: "thread-invalid-wait",
      limit: 1,
    })
    await updateAgentChatMessageStatus({
      agentId: "invalid-wait-agent",
      threadId: "thread-invalid-wait",
      messageID: claimed.items[0]?.messageID ?? "",
      status: "completed",
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.update",
      title: "Update completed simulator work",
      payload: { resourceID: "project-invalid-wait" },
    })

    const error = received.find((event) => event.type === "error")
    expect(error?.error).toContain('message status "completed" is terminal')

    const history = await listAgentChatMessages(
      "invalid-wait-agent",
      "thread-invalid-wait"
    )
    expect(
      history.items.some((item) => item.type === "permission_request")
    ).toBe(false)
    expect(history.items[0]?.status).toBe("completed")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("leaves simulator approvals pending when the agent action fails", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-fail",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "fail-sim-1",
      content: "Update the project after approval",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "main",
      threadId: "thread-fail",
      limit: 1,
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "project.update",
      title: "Update simulator project",
      payload: { resourceID: "project-fail", simulateFailure: true },
    })

    const waitingHistory = await listAgentChatMessages("main", "thread-fail")
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    expect(permission?.status).toBe("pending")

    await expect(
      decideAgentPermissionRequest({
        permissionID: permission?.permissionID ?? "",
        decision: "approved",
      })
    ).rejects.toThrow("Simulated agent action failure")

    const failedHistory = await listAgentChatMessages("main", "thread-fail")
    const failedPermission = failedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    const waitingMessage = failedHistory.items.find(
      (item) => item.clientMessageID === "fail-sim-1"
    )
    expect(failedPermission?.status).toBe("pending")
    expect(failedPermission?.payload?.resourceID).toBe("project-fail")
    expect(waitingMessage?.status).toBe("waiting_permission")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects duplicate simulator permissions for the same linked message", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "main",
      "thread-duplicate-permission",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "duplicate-permission-sim-1",
      content: "Only ask once before continuing.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "main",
      threadId: "thread-duplicate-permission",
      limit: 1,
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Approve simulator task",
    })
    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "workflow.approve",
      title: "Approve simulator task again",
    })

    expect(
      received.filter((item) => item.type === "permission_request")
    ).toHaveLength(1)
    expect(
      received.some(
        (item) =>
          item.type === "error" &&
          item.error.includes("pending permission request")
      )
    ).toBe(true)

    const history = await listAgentChatMessages(
      "main",
      "thread-duplicate-permission"
    )
    expect(
      history.items.filter((item) => item.type === "permission_request")
    ).toHaveLength(1)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects duplicate simulator resource approvals for the same pending action", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "main",
      "thread-duplicate-resource-permission",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "project.update",
      title: "Update simulator project",
      payload: {
        resourceID: "project-sim-duplicate",
        goals: "Draft the launch plan",
      },
    })
    requestAgentPermission(socket, {
      actionType: "project.update",
      title: "Update simulator project again",
      payload: {
        resourceID: "project-sim-duplicate",
        goals: "Draft the launch plan again",
      },
    })

    expect(
      received.filter((item) => item.type === "permission_request")
    ).toHaveLength(1)
    expect(
      received.some(
        (item) =>
          item.type === "error" &&
          item.error.includes("pending project.update approval")
      )
    ).toBe(true)

    const history = await listAgentChatMessages(
      "main",
      "thread-duplicate-resource-permission"
    )
    expect(
      history.items.filter((item) => item.type === "permission_request")
    ).toHaveLength(1)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("does not apply simulator approvals after linked messages are canceled", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-canceled-before-approval",
      "token",
      () => undefined
    )
    await Promise.resolve()

    sendAgentMessage(socket, {
      clientMessageID: "cancel-before-approval-sim-1",
      content: "Create this project only if the task stays active.",
    })
    const claimed = await claimAgentChatMessages({
      agentId: "main",
      threadId: "thread-canceled-before-approval",
      limit: 1,
    })

    requestAgentPermission(socket, {
      messageID: claimed.items[0]?.messageID,
      actionType: "project.create",
      title: "Create canceled simulator project",
      payload: {
        title: "Canceled Simulator Project",
        slug: "canceled-simulator-project",
      },
    })

    const waitingHistory = await listAgentChatMessages(
      "main",
      "thread-canceled-before-approval"
    )
    const permission = waitingHistory.items.find(
      (item) => item.type === "permission_request"
    )
    expect(permission?.status).toBe("pending")

    await updateAgentChatMessageStatus({
      agentId: "main",
      threadId: "thread-canceled-before-approval",
      messageID: claimed.items[0]?.messageID ?? "",
      status: "canceled",
    })

    await expect(
      decideAgentPermissionRequest({
        permissionID: permission?.permissionID ?? "",
        decision: "approved",
      })
    ).rejects.toThrow("permission request is not pending")

    const failedHistory = await listAgentChatMessages(
      "main",
      "thread-canceled-before-approval"
    )
    expect(
      failedHistory.items.find(
        (item) => item.permissionID === permission?.permissionID
      )?.status
    ).toBe("canceled")
    expect(
      failedHistory.items.find(
        (item) => item.clientMessageID === "cancel-before-approval-sim-1"
      )?.status
    ).toBe("canceled")

    const pending = await listPendingAgentPermissions()
    expect(
      pending.items.some(
        (item) => item.permissionID === permission?.permissionID
      )
    ).toBe(false)

    const projects = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/projects",
      ProjectListSchema
    )
    expect(
      projects.items.some(
        (project) => project.slug === "canceled-simulator-project"
      )
    ).toBe(false)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("rejects simulator decisions for missing or already decided permissions", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: AgentChatEvent[] = []
    const socket = connectAgentChat(
      "decision-agent",
      "thread-decision",
      "token",
      (event) => received.push(event)
    )
    await Promise.resolve()

    await expect(
      decideAgentPermissionRequest({
        permissionID: "sim-missing-permission",
        decision: "approved",
      })
    ).rejects.toThrow("permission request not found")

    requestAgentPermission(socket, {
      actionType: "workflow.approve",
      title: "Create simulator project",
      payload: { title: "Decision Project" },
    })
    const history = await listAgentChatMessages(
      "decision-agent",
      "thread-decision"
    )
    const permission = history.items.find(
      (item) => item.type === "permission_request"
    )
    await decideAgentPermissionRequest({
      permissionID: permission?.permissionID ?? "",
      decision: "denied",
    })
    await expect(
      decideAgentPermissionRequest({
        permissionID: permission?.permissionID ?? "",
        decision: "approved",
      })
    ).rejects.toThrow("permission request is not pending")

    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })
    const error = received.find(
      (event) =>
        event.type === "error" &&
        event.error === "permission request is not pending"
    )
    expect(error).toBeTruthy()
    socket.close()
    vi.unstubAllEnvs()
  })

  it("returns simulator resource action payloads for approved agent actions", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-action",
      "token",
      () => undefined
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "agent.create",
      title: "Create helper agent",
      payload: {
        id: "helper-agent",
        title: "Helper agent",
      },
    })

    const history = await listAgentChatMessages("main", "thread-action")
    const permission = history.items.find(
      (item) => item.actionType === "agent.create"
    )
    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })

    const decidedHistory = await listAgentChatMessages("main", "thread-action")
    const decidedPermission = decidedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    expect(decidedPermission?.payload?.resourceType).toBe("agent")
    expect(decidedPermission?.payload?.resourceID).toBe("helper-agent")
    expect(decidedPermission?.payload?.actionType).toBe("agent.create")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("returns simulator resource revoke results using the access grant id", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-resource-revoke",
      "token",
      () => undefined
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "resource.revoke",
      title: "Unlink project",
      payload: {
        aclID: "acl-resource-1",
        resourceID: "project-resource-1",
        resourceTitle: "Launch Project",
      },
    })

    const history = await listAgentChatMessages(
      "main",
      "thread-resource-revoke"
    )
    const permission = history.items.find(
      (item) => item.actionType === "resource.revoke"
    )
    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })

    const decidedHistory = await listAgentChatMessages(
      "main",
      "thread-resource-revoke"
    )
    const decidedPermission = decidedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    expect(decidedPermission?.payload?.resourceType).toBe("resource")
    expect(decidedPermission?.payload?.resourceID).toBe("acl-resource-1")
    expect(decidedPermission?.payload?.actionType).toBe("resource.revoke")
    socket.close()
    vi.unstubAllEnvs()
  })

  it("returns simulator org create payloads for approved agent actions", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-org-action",
      "token",
      () => undefined
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "org.create",
      title: "Create team",
      payload: {
        name: "Research Team",
        slug: "research-team",
        description: "Created after approval",
      },
    })

    const history = await listAgentChatMessages("main", "thread-org-action")
    const permission = history.items.find(
      (item) => item.actionType === "org.create"
    )
    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })

    const decidedHistory = await listAgentChatMessages(
      "main",
      "thread-org-action"
    )
    const decidedPermission = decidedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    expect(decidedPermission?.payload?.resourceType).toBe("org")
    expect(decidedPermission?.payload?.actionType).toBe("org.create")
    expect(decidedPermission?.payload?.resource).toMatchObject({
      name: "Research Team",
      slug: "research-team",
    })
    socket.close()
    vi.unstubAllEnvs()
  })

  it("applies approved simulator agent actions to collaboration resources", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const socket = connectAgentChat(
      "main",
      "thread-resource-state",
      "token",
      () => undefined
    )
    await Promise.resolve()

    requestAgentPermission(socket, {
      actionType: "project.create",
      title: "Create simulator project",
      payload: {
        title: "Agent State Project",
        slug: "agent-state-project",
        goals: "Persist through simulator approval",
      },
    })
    const projectHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const projectPermission = projectHistory.items.find(
      (item) => item.actionType === "project.create"
    )
    const projectDecision = await decideAgentPermissionRequest({
      permissionID: projectPermission?.permissionID ?? "",
      decision: "approved",
    })
    const projects = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/projects",
      ProjectListSchema
    )
    expect(
      projects.items.some(
        (project) => project.id === projectDecision.payload?.resourceID
      )
    ).toBe(true)

    requestAgentPermission(socket, {
      actionType: "project.update",
      title: "Update simulator project",
      payload: {
        projectID: projectDecision.payload?.resourceID,
        title: "Agent State Project Updated",
        description: "",
        goals: "",
      },
    })
    const projectUpdateHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const projectUpdatePermission = projectUpdateHistory.items.find(
      (item) => item.actionType === "project.update"
    )
    const projectUpdateDecision = await decideAgentPermissionRequest({
      permissionID: projectUpdatePermission?.permissionID ?? "",
      decision: "approved",
    })
    const updatedProjects = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/projects",
      ProjectListSchema
    )
    const updatedProject = updatedProjects.items.find(
      (project) => project.id === projectUpdateDecision.payload?.resourceID
    )
    expect(updatedProject?.title).toBe("Agent State Project Updated")
    expect(updatedProject?.description).toBe("")
    expect(updatedProject?.goals).toBe("")

    requestAgentPermission(socket, {
      actionType: "org.create",
      title: "Create simulator team",
      payload: {
        name: "Agent State Team",
        slug: "agent-state-team",
      },
    })
    const orgHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const orgPermission = orgHistory.items.find(
      (item) => item.actionType === "org.create"
    )
    const orgDecision = await decideAgentPermissionRequest({
      permissionID: orgPermission?.permissionID ?? "",
      decision: "approved",
    })
    const orgs = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/orgs",
      OrgListSchema
    )
    expect(
      orgs.items.some((org) => org.id === orgDecision.payload?.resourceID)
    ).toBe(true)

    requestAgentPermission(socket, {
      actionType: "org.update",
      title: "Update simulator team",
      payload: {
        orgID: orgDecision.payload?.resourceID,
        name: "Agent State Team Updated",
        description: "",
      },
    })
    const orgUpdateHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const orgUpdatePermission = orgUpdateHistory.items.find(
      (item) => item.actionType === "org.update"
    )
    const orgUpdateDecision = await decideAgentPermissionRequest({
      permissionID: orgUpdatePermission?.permissionID ?? "",
      decision: "approved",
    })
    const updatedOrgs = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/orgs",
      OrgListSchema
    )
    const updatedOrg = updatedOrgs.items.find(
      (org) => org.id === orgUpdateDecision.payload?.resourceID
    )
    expect(updatedOrg?.name).toBe("Agent State Team Updated")
    expect(updatedOrg?.description).toBe("")

    requestAgentPermission(socket, {
      actionType: "agent.create",
      title: "Create simulator agent",
      payload: {
        id: "agent-state-helper",
        title: "Agent State Helper",
        instructions: "Help with simulator state checks",
      },
    })
    const agentHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const agentPermission = agentHistory.items.find(
      (item) => item.actionType === "agent.create"
    )
    const agentDecision = await decideAgentPermissionRequest({
      permissionID: agentPermission?.permissionID ?? "",
      decision: "approved",
    })
    const agents = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents",
      CollaborationAgentListSchema
    )
    expect(
      agents.items.some(
        (agent) => agent.id === agentDecision.payload?.resourceID
      )
    ).toBe(true)

    requestAgentPermission(socket, {
      actionType: "agent.update",
      title: "Update simulator agent",
      payload: {
        agentID: agentDecision.payload?.resourceID,
        title: "Agent State Helper Updated",
        instructions: "",
        canCreateProjects: true,
      },
    })
    const agentUpdateHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const agentUpdatePermission = agentUpdateHistory.items.find(
      (item) => item.actionType === "agent.update"
    )
    const agentUpdateDecision = await decideAgentPermissionRequest({
      permissionID: agentUpdatePermission?.permissionID ?? "",
      decision: "approved",
    })
    const updatedAgents = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents",
      CollaborationAgentListSchema
    )
    const updatedAgent = updatedAgents.items.find(
      (agent) => agent.id === agentUpdateDecision.payload?.resourceID
    )
    expect(updatedAgent?.title).toBe("Agent State Helper Updated")
    expect(updatedAgent?.instructions).toBe("")
    expect(updatedAgent?.canCreateProjects).toBe(true)

    requestAgentPermission(socket, {
      actionType: "resource.grant",
      title: "Link simulator project",
      payload: {
        agentID: "main",
        resourceType: "project",
        projectID: projectDecision.payload?.resourceID,
        role: "runner",
      },
    })
    const resourceHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const resourcePermission = resourceHistory.items.find(
      (item) => item.actionType === "resource.grant"
    )
    const resourceDecision = await decideAgentPermissionRequest({
      permissionID: resourcePermission?.permissionID ?? "",
      decision: "approved",
    })
    expect(resourceDecision.payload?.resourceID).not.toBe(
      projectDecision.payload?.resourceID
    )
    const resources = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/main/resources",
      ACLListSchema
    )
    const resourceGrant = resources.items.find(
      (resource) => resource.id === resourceDecision.payload?.resourceID
    )
    expect(resourceGrant?.resourceID).toBe(projectDecision.payload?.resourceID)

    requestAgentPermission(socket, {
      actionType: "resource.grant",
      title: "Link simulator project to helper",
      payload: {
        agentID: agentDecision.payload?.resourceID,
        resourceType: "project",
        projectID: projectDecision.payload?.resourceID,
        role: "runner",
      },
    })
    const helperResourceHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const helperResourcePermission = helperResourceHistory.items.find(
      (item) =>
        item.actionType === "resource.grant" &&
        item.permissionID !== resourcePermission?.permissionID
    )
    const helperResourceDecision = await decideAgentPermissionRequest({
      permissionID: helperResourcePermission?.permissionID ?? "",
      decision: "approved",
    })
    const helperResources = await fetchSimulatorDittoAPIOrThrow(
      () => `/api/v5/agents/${agentDecision.payload?.resourceID}/resources`,
      ACLListSchema
    )
    const helperResourceGrant = helperResources.items.find(
      (resource) => resource.id === helperResourceDecision.payload?.resourceID
    )
    expect(helperResourceGrant?.resourceID).toBe(
      projectDecision.payload?.resourceID
    )

    requestAgentPermission(socket, {
      actionType: "resource.grant",
      title: "Promote simulator project link",
      payload: {
        agentID: "main",
        resourceType: "project",
        resourceID: projectDecision.payload?.resourceID,
        role: "editor",
        metadata: { reason: "approval update" },
      },
    })
    const duplicateResourceHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const duplicateResourcePermission = duplicateResourceHistory.items.find(
      (item) =>
        item.actionType === "resource.grant" &&
        item.permissionID !== resourcePermission?.permissionID &&
        item.permissionID !== helperResourcePermission?.permissionID
    )
    const duplicateResourceDecision = await decideAgentPermissionRequest({
      permissionID: duplicateResourcePermission?.permissionID ?? "",
      decision: "approved",
    })
    expect(duplicateResourceDecision.payload?.resourceID).toBe(
      resourceDecision.payload?.resourceID
    )
    const resourcesAfterDuplicate = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/main/resources",
      ACLListSchema
    )
    const duplicateProjectGrants = resourcesAfterDuplicate.items.filter(
      (resource) => resource.resourceID === projectDecision.payload?.resourceID
    )
    expect(duplicateProjectGrants).toHaveLength(1)
    expect(duplicateProjectGrants[0]?.id).toBe(
      resourceDecision.payload?.resourceID
    )
    expect(duplicateProjectGrants[0]?.role).toBe("editor")

    requestAgentPermission(socket, {
      actionType: "resource.revoke",
      title: "Unlink simulator project",
      payload: {
        aclID: duplicateResourceDecision.payload?.resourceID,
        resourceID: projectDecision.payload?.resourceID,
      },
    })
    const revokeHistory = await listAgentChatMessages(
      "main",
      "thread-resource-state"
    )
    const revokePermission = revokeHistory.items.find(
      (item) => item.actionType === "resource.revoke"
    )
    const revokeDecision = await decideAgentPermissionRequest({
      permissionID: revokePermission?.permissionID ?? "",
      decision: "approved",
    })
    expect(revokeDecision.payload?.resourceID).toBe(
      duplicateResourceDecision.payload?.resourceID
    )
    const resourcesAfterRevoke = await fetchSimulatorDittoAPIOrThrow(
      () => "/api/v5/agents/main/resources",
      ACLListSchema
    )
    expect(
      resourcesAfterRevoke.items.some(
        (resource) =>
          resource.id === duplicateResourceDecision.payload?.resourceID
      )
    ).toBe(false)
    socket.close()
    vi.unstubAllEnvs()
  })

  it("lists and decides simulator permissions across agent threads", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const mainSocket = connectAgentChat(
      "global-main",
      "thread-main",
      "token",
      () => undefined
    )
    const opsSocket = connectAgentChat(
      "global-ops",
      "thread-ops",
      "token",
      () => undefined
    )
    await Promise.resolve()

    requestAgentPermission(mainSocket, {
      actionType: "workflow.create",
      title: "Create roadmap",
      payload: { title: "Roadmap" },
    })
    requestAgentPermission(opsSocket, {
      actionType: "workflow.update",
      title: "Update ops",
      requestedAt: "2026-02-21T00:00:00.000Z",
      expiresAt: "2030-03-21T00:00:00.000Z",
      payload: {
        resourceID: "org-ops",
      },
    })

    const pending = await listPendingAgentPermissions()
    expect(pending.items.map((item) => item.agentID)).toContain("global-main")
    expect(pending.items.map((item) => item.agentID)).toContain("global-ops")
    const scopedOpsPending = await listPendingAgentPermissions({
      agentId: "global-ops",
      threadId: "thread-ops",
    })
    expect(scopedOpsPending.items).toHaveLength(1)
    expect(scopedOpsPending.items[0]?.agentID).toBe("global-ops")
    const wrongThreadPending = await listPendingAgentPermissions({
      agentId: "global-ops",
      threadId: "thread-main",
    })
    expect(wrongThreadPending.items).toEqual([])

    const opsPermission = pending.items.find(
      (item) => item.agentID === "global-ops"
    )
    expect(opsPermission?.createdAt).toBe("2026-02-21T00:00:00.000Z")
    expect(opsPermission?.expiresAt).toBe("2030-03-21T00:00:00.000Z")

    const mainEvents: AgentChatEvent[] = []
    const scopedMainSocket = connectAgentChat(
      "global-main",
      "thread-main",
      "token",
      (event) => mainEvents.push(event)
    )
    await Promise.resolve()
    decideAgentPermission(scopedMainSocket, {
      permissionID: opsPermission?.permissionID ?? "",
      decision: "approved",
    })
    await Promise.resolve()
    expect(
      mainEvents.some(
        (event) =>
          event.type === "error" &&
          event.error.includes("permission request does not belong")
      )
    ).toBe(true)
    const stillPending = await listPendingAgentPermissions({
      agentId: "global-ops",
      threadId: "thread-ops",
    })
    expect(stillPending.items.map((item) => item.permissionID)).toContain(
      opsPermission?.permissionID
    )

    await expect(
      decideAgentPermissionRequest({
        permissionID: opsPermission?.permissionID ?? "",
        decision: "approved",
        payload: { resourceID: "org-ops" },
        agentId: "global-main",
        threadId: "thread-main",
      })
    ).rejects.toThrow("permission request does not belong")

    const decision = await decideAgentPermissionRequest({
      permissionID: opsPermission?.permissionID ?? "",
      decision: "approved",
      payload: { resourceID: "org-ops" },
      agentId: "global-ops",
      threadId: "thread-ops",
    })
    expect(decision.status).toBe("approved")
    expect(decision.agentID).toBe("global-ops")
    expect(decision.threadID).toBe("thread-ops")
    expect(decision.payload?.resourceID).toBe("org-ops")

    const afterDecision = await listPendingAgentPermissions()
    expect(
      afterDecision.items.some(
        (item) => item.permissionID === opsPermission?.permissionID
      )
    ).toBe(false)
    mainSocket.close()
    scopedMainSocket.close()
    opsSocket.close()
    vi.unstubAllEnvs()
  })
})
