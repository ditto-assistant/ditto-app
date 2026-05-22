import { describe, expect, it, vi } from "vitest"
import {
  AgentChatEventSchema,
  agentChatWebSocketURL,
  connectAgentChat,
  decideAgentPermission,
  listAgentChatMessages,
  requestAgentPermission,
  sendAgentMessage,
} from "./agentChat"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))

describe("agent chat api", () => {
  it("builds websocket urls for v5 agent chat", () => {
    expect(agentChatWebSocketURL("main agent", "thread/one")).toBe(
      "wss://api.example.test/api/v5/agents/main%20agent/chat/ws?thread_id=thread%2Fone"
    )
    expect(agentChatWebSocketURL("main", "thread", "token.123")).toBe(
      "wss://api.example.test/api/v5/agents/main/chat/ws?thread_id=thread&token=token.123"
    )
  })

  it("parses queue and permission events with stable defaults", () => {
    const message = AgentChatEventSchema.parse({
      type: "message",
      messageID: "msg-1",
      clientMessageID: "client-1",
      status: "queued",
      sequence: 7,
    })
    expect(message.error).toBe("")
    expect(message.sequence).toBe(7)

    const permission = AgentChatEventSchema.parse({
      type: "permission_request",
      permissionID: "permission-1",
      actionType: "project.create",
      title: "Create Launch Project",
      payload: { slug: "launch" },
    })
    expect(permission.status).toBe("")
    expect(permission.payload?.slug).toBe("launch")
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

  it("shares simulator websocket events with history reads", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const received: string[] = []
    const socket = connectAgentChat(
      "test-agent",
      "thread-1",
      "token",
      (event) => received.push(event.type)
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

    const history = await listAgentChatMessages("test-agent", "thread-1")

    expect(received).toEqual(["ready", "message", "permission_request"])
    expect(history.items.map((item) => item.type)).toEqual([
      "permission_request",
      "message",
    ])

    const permission = history.items.find(
      (item) => item.type === "permission_request"
    )
    expect(permission?.status).toBe("pending")

    decideAgentPermission(socket, {
      permissionID: permission?.permissionID ?? "",
      decision: "approved",
    })

    const decidedHistory = await listAgentChatMessages("test-agent", "thread-1")
    const decidedPermission = decidedHistory.items.find(
      (item) => item.permissionID === permission?.permissionID
    )
    expect(decidedPermission?.status).toBe("approved")
    expect(decidedPermission?.payload?.resourceID).toBe("project-sim-1")
    expect(decidedPermission?.payload?.actionType).toBe("project.update")
    socket.close()
    vi.unstubAllEnvs()
  })
})
