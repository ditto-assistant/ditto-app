/**
 * Agent phone numbers (`/api/v5/chat-agents/:id/phone…`, DITTO-742). Each
 * agent starts without a number; searching offers fixture numbers, buying one
 * is idempotent per key like the backend, and the Activity tab shows one
 * captured call and one captured text thread once a number exists. Calls and
 * texts placed here are recorded but nothing is dialed.
 */
import type {
  AgentPhone,
  AgentPhoneCall,
  AgentPhoneNumber,
  AgentPhoneSettings,
  AgentPhoneSmsThread,
} from "@/api/agentPhone"
import { failure, route, type SimulatorRoute } from "./router"

const BOOT = Date.now()
const ago = (minutes: number) => new Date(BOOT - minutes * 60_000).toISOString()

interface AgentPhoneState {
  revision: number
  settings: AgentPhoneSettings
  number: AgentPhoneNumber | null
  calls: AgentPhoneCall[]
  threads: AgentPhoneSmsThread[]
}

const agents = new Map<string, AgentPhoneState>()
const purchases = new Map<string, AgentPhoneNumber>()

const defaultSettings = (): AgentPhoneSettings => ({
  enabled: false,
  inboundVoiceEnabled: true,
  outboundVoiceEnabled: false,
  smsEnabled: false,
  greeting: "",
  collectionGoal: "",
  collectionFields: [],
  memoryKgId: "",
  voice: "",
  maxCallSeconds: 600,
  maxConcurrentCalls: 2,
  outboundDailyLimit: 20,
  smsDailyLimit: 50,
  recordingEnabled: false,
  recordingDisclosure: "",
  liveNotesEnabled: true,
  intakeMode: "flexible",
  intakeScript: [],
  humanTakeoverEnabled: false,
  humanTakeoverPhoneNumber: "",
  humanTakeoverWhisper: "",
})

function stateFor(agentId: string): AgentPhoneState {
  let state = agents.get(agentId)
  if (!state) {
    state = {
      revision: 0,
      settings: defaultSettings(),
      number: null,
      calls: [],
      threads: [],
    }
    agents.set(agentId, state)
  }
  return state
}

function sampleHistory(): Pick<AgentPhoneState, "calls" | "threads"> {
  const capture = {
    title: "Roof repair quote request",
    summary:
      "The caller, who gave her name as Jane Doe, asked for a quote to repair storm damage and wants a call back tomorrow morning.",
    fields: [
      {
        key: "name",
        label: "Full name",
        value: "Jane Doe",
        status: "provided",
      },
      {
        key: "callback_number",
        label: "Callback number",
        value: "+1 415 555 0142",
        status: "provided",
      },
      {
        key: "reason",
        label: "Reason for calling",
        value: "Roof repair quote",
        status: "provided",
      },
      {
        key: "follow_up",
        label: "Requested follow-up",
        value: "",
        status: "missing",
      },
    ],
    followUps: ["Call back tomorrow before 10am"],
    openQuestions: [],
  }
  return {
    calls: [
      {
        id: "sim-call-1",
        direction: "inbound",
        status: "completed",
        outcome: "completed",
        participant: "+14155550142",
        objective: "",
        endReason: "agent_ended",
        captureStatus: "saved",
        captureError: "",
        memoryKgId: "",
        memoryPairId: "sim-pair-call-1",
        durationSeconds: 143,
        createdAt: ago(35),
        endedAt: ago(33),
        recording: {
          status: "completed",
          durationSeconds: 141,
          available: true,
          completedAt: ago(33),
        },
        liveNotes: {
          updatedAt: ago(33),
          summary:
            "Caller Jane Doe requested a roof repair quote for storm damage and asked for a callback tomorrow morning.",
          keyPoints: ["Caller: Jane Doe", "Callback: +1 415 555 0142"],
          capturedFields: [],
          openQuestions: [],
          turnCount: 4,
        },
        capture,
        transcript: [
          {
            at: ago(35),
            caller: "",
            agent: "Thanks for calling. Who am I speaking with?",
          },
          {
            at: ago(34),
            caller: "Hi, I'm Jane Doe. I need a quote for my roof.",
            agent: "Thanks Jane. What's the best number to reach you?",
          },
          {
            at: ago(34),
            caller: "415 555 0142.",
            agent: "That's 4 1 5, 5 5 5, 0 1 4 2. Anything else?",
          },
          { at: ago(33), caller: "No, bye.", agent: "Goodbye Jane!" },
        ],
      },
    ],
    threads: [
      {
        id: "sim-thread-1",
        participant: "+14155550177",
        captureStatus: "failed",
        captureError:
          "The agent can no longer save to its memory destination. Restore access or choose another graph, then retry.",
        memoryKgId: "",
        memoryPairId: "",
        openedAt: ago(60 * 9),
        lastMessageAt: ago(60 * 7),
        closedAt: ago(60),
      },
    ],
  }
}

function view(agentId: string): AgentPhone {
  const state = stateFor(agentId)
  const number = state.number
  const issues: AgentPhone["issues"] = []
  if (!number) {
    issues.push({
      code: "no_number",
      severity: "error",
      message: "Get a phone number for this agent.",
    })
  }
  if (!state.settings.enabled) {
    issues.push({
      code: "disabled",
      severity: "warning",
      message: "Phone is turned off for this agent.",
    })
  }
  const ready = Boolean(
    number && number.status === "active" && state.settings.enabled
  )
  return {
    agentId,
    kgId: "",
    revision: state.revision,
    settings: state.settings,
    number,
    providerConfigured: true,
    memoryWritable: true,
    voiceReady: ready && state.settings.inboundVoiceEnabled,
    outboundReady: ready && state.settings.outboundVoiceEnabled,
    smsReady: ready && state.settings.smsEnabled,
    issues,
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

export const agentPhoneRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/chat-agents/:agentId/phone", ({ params }) =>
    view(params.agentId)
  ),
  route("PUT", "/api/v5/chat-agents/:agentId/phone", ({ params, body }) => {
    const state = stateFor(params.agentId)
    if (Number(body.expectedRevision ?? 0) !== state.revision) {
      return failure(
        409,
        "These phone settings changed somewhere else. Reload and try again."
      )
    }
    const { expectedRevision: _ignored, ...settings } = body
    state.settings = {
      ...state.settings,
      ...(settings as Partial<AgentPhoneSettings>),
    }
    state.revision += 1
    return view(params.agentId)
  }),
  route("GET", "/api/v5/phone/available-numbers", ({ query }) => {
    const area = text(query.get("areaCode")) || "415"
    return {
      numbers: [11, 27, 63].map((suffix) => ({
        phoneNumber: `+1${area}55501${suffix}`,
        friendlyName: `(${area}) 555-01${suffix}`,
        locality: "San Francisco",
        region: "CA",
        country: "US",
        voice: true,
        sms: true,
      })),
      monthlyPrice: "1.15",
      priceUnit: "USD",
    }
  }),
  route("GET", "/api/v5/phone/provider", () => ({
    configured: true,
    reachable: true,
    trial: false,
    accountStatus: "active",
    accountType: "Full",
  })),
  route("GET", "/api/v5/phone/numbers", () => ({
    numbers: [...agents.values()].flatMap((s) => (s.number ? [s.number] : [])),
  })),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/number",
    ({ params, body }) => {
      const state = stateFor(params.agentId)
      const key = text(body.idempotencyKey)
      const replay = purchases.get(key)
      if (replay) return replay
      if (state.number && state.number.status === "active") {
        return failure(400, "This agent already has a number. Detach it first.")
      }
      const number: AgentPhoneNumber = {
        id: `sim-number-${params.agentId}`,
        phoneNumber: text(body.phoneNumber) || "+14155550111",
        status: "active",
        source: text(body.source) === "attach" ? "attached" : "purchased",
        lastError: "",
        agentId: params.agentId,
        voiceCapable: true,
        smsCapable: true,
        createdAt: new Date().toISOString(),
      }
      purchases.set(key, number)
      state.number = number
      Object.assign(state, sampleHistory())
      return number
    }
  ),
  route("DELETE", "/api/v5/chat-agents/:agentId/phone/number", ({ params }) => {
    const state = stateFor(params.agentId)
    if (!state.number)
      return failure(404, "That call, message or number wasn't found.")
    state.number = { ...state.number, status: "detached", agentId: "" }
    const detached = state.number
    state.number = null
    return detached
  }),
  route("POST", "/api/v5/phone/numbers/:numberId/release", ({ params }) =>
    failure(404, `Number ${params.numberId} is not held by the simulator.`)
  ),
  route("GET", "/api/v5/chat-agents/:agentId/phone/history", ({ params }) => {
    const state = stateFor(params.agentId)
    return { calls: state.calls, smsThreads: state.threads }
  }),
  route(
    "GET",
    "/api/v5/chat-agents/:agentId/phone/sms-threads/:threadId/messages",
    ({ params }) => {
      const thread = stateFor(params.agentId).threads.find(
        (t) => t.id === params.threadId
      )
      if (!thread)
        return failure(404, "That call, message or number wasn't found.")
      return {
        thread,
        messages: [
          {
            id: "sim-sms-1",
            direction: "inbound",
            body: "Hi, is this the intake line?",
            status: "received",
            createdAt: thread.openedAt,
          },
          {
            id: "sim-sms-2",
            direction: "outbound",
            body: "Yes! I'm Intake, an AI assistant. What's your name?",
            status: "delivered",
            createdAt: thread.lastMessageAt,
          },
        ],
      }
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/calls",
    ({ params, body }) => {
      const state = stateFor(params.agentId)
      const call: AgentPhoneCall = {
        id: `sim-call-${state.calls.length + 1}`,
        direction: "outbound",
        status: "queued",
        outcome: "in_progress",
        participant: text(body.to),
        objective: text(body.objective),
        endReason: "",
        captureStatus: "none",
        captureError: "",
        memoryKgId: state.settings.memoryKgId,
        memoryPairId: "",
        durationSeconds: 0,
        createdAt: new Date().toISOString(),
      }
      state.calls = [call, ...state.calls]
      return call
    }
  ),
  route(
    "GET",
    "/api/v5/chat-agents/:agentId/phone/calls/:callId",
    ({ params }) => {
      const call = stateFor(params.agentId).calls.find(
        (c) => c.id === params.callId
      )
      if (!call)
        return failure(404, "That call, message or number wasn't found.")
      return call
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/calls/:callId/takeover",
    ({ params, body }) => {
      const state = stateFor(params.agentId)
      const call = state.calls.find((c) => c.id === params.callId)
      if (!call)
        return failure(404, "That call, message or number wasn't found.")
      const target =
        text(body.targetPhoneNumber) || state.settings.humanTakeoverPhoneNumber
      if (!target) {
        return failure(400, "Configure a human takeover phone number first.")
      }
      call.takeover = {
        status: "transferring",
        targetPhoneNumber: target,
        reason: text(body.reason) || "Human takeover requested",
        requestedBy: "sim-user",
        requestedAt: new Date().toISOString(),
      }
      return call
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/calls/:callId/end",
    ({ params }) => {
      const state = stateFor(params.agentId)
      const call = state.calls.find((c) => c.id === params.callId)
      if (!call)
        return failure(404, "That call, message or number wasn't found.")
      call.status = "canceled"
      call.outcome = "canceled"
      return call
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/calls/:callId/retry-capture",
    ({ params }) => {
      const call = stateFor(params.agentId).calls.find(
        (c) => c.id === params.callId
      )
      if (!call || call.captureStatus !== "failed") {
        return failure(400, "Only a failed capture can be retried.")
      }
      call.captureStatus = "pending"
      call.captureError = ""
      return call
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/sms-threads/:threadId/retry-capture",
    ({ params }) => {
      const thread = stateFor(params.agentId).threads.find(
        (t) => t.id === params.threadId
      )
      if (!thread || thread.captureStatus !== "failed") {
        return failure(400, "Only a failed capture can be retried.")
      }
      thread.captureStatus = "pending"
      thread.captureError = ""
      return thread
    }
  ),
  route(
    "POST",
    "/api/v5/chat-agents/:agentId/phone/messages",
    ({ params, body }) => {
      const state = stateFor(params.agentId)
      return {
        id: `sim-sms-out-${Date.now()}`,
        status: "queued",
        to: text(body.to),
        threadId: state.threads[0]?.id ?? "sim-thread-new",
      }
    }
  ),
  route("GET", "/api/v5/graphs/writable", () => ({
    graphs: [
      {
        kgID: "user_memories_sim",
        name: "Personal",
        isMain: true,
        role: "owner",
      },
    ],
  })),
]
