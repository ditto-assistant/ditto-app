/**
 * The paid-ad cross-tool setup (`/api/v5/onboarding/cross-tool`), held in
 * memory for the simulator (DITTO-2748).
 *
 * There is no real AI tool here, so the simulator stands in for one: a
 * reported connection attempt connects that tool, and a few seconds later it
 * "reads" the saved brief. On a real backend both are observed from live
 * OAuth grants and MCP tool calls, never from anything the app reports.
 */
import { simulatorOnboardingIntent } from "./onboarding"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"

const SETUP_TOOLS = new Set([
  "claude",
  "chatgpt",
  "cursor",
  "claude-code",
  "codex",
])
const NAMES: Record<string, string> = {
  claude: "Claude",
  chatgpt: "ChatGPT",
  cursor: "Cursor",
  "claude-code": "Claude Code",
  codex: "Codex",
}
const READ_DELAY_MS = 3_000

type Brief = {
  project: string
  decision: string
  nextStep: string
  handoff: string
}
type State = {
  plan: { tools: string[]; leaving: string }
  brief:
    | (Brief & { memoryId: string; revision: number; savedAt: string })
    | null
  connectedAt: Record<string, number>
  sampleViewed: boolean
}

const fresh = (): State => ({
  plan: { tools: [], leaving: "" },
  brief: null,
  connectedAt: {},
  sampleViewed: false,
})
let state = fresh()

const required = (intent: string) => (intent === "one-memory" ? 2 : 1)

const view = () => {
  const intent = simulatorOnboardingIntent()
  const now = Date.now()
  const tools = new Set([
    ...state.plan.tools,
    ...Object.keys(state.connectedAt),
  ])
  const connections = [...tools].map((tool) => {
    const connected = state.connectedAt[tool]
    const read = connected && state.brief && now - connected >= READ_DELAY_MS
    return {
      tool,
      name: NAMES[tool] ?? tool,
      connectedAt: connected ? new Date(connected).toISOString() : null,
      lastUsedAt: null,
      retrievedAt: read
        ? new Date(connected + READ_DELAY_MS).toISOString()
        : null,
    }
  })
  const counted = connections.filter(
    (c) =>
      c.retrievedAt &&
      state.plan.tools.includes(c.tool) &&
      (intent !== "switch-ai" || c.tool === state.plan.tools[0])
  )
  const completed = !!intent && counted.length >= required(intent)
  return {
    intent,
    campaign: intent ? "nov26_static" : "",
    creative: "",
    plan: state.plan,
    brief: state.brief,
    connections,
    outcome: {
      completed,
      at: completed ? (counted.at(-1)?.retrievedAt ?? null) : null,
      tools: counted.map((c) => c.tool),
    },
    required: required(intent),
    sampleViewed: state.sampleViewed,
  }
}

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : ""

export const crossToolRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/onboarding/cross-tool", () => reply(view())),
  route("PUT", "/api/v5/onboarding/cross-tool/plan", ({ body }) => {
    const intent = simulatorOnboardingIntent()
    const tools = Array.isArray(body.tools)
      ? body.tools.filter((t): t is string => typeof t === "string")
      : []
    if (!intent) return failure(400, "no cross-tool setup for this account")
    if (
      tools.length === 0 ||
      tools.length > required(intent) ||
      !tools.every((t) => SETUP_TOOLS.has(t))
    )
      return failure(400, "choose supported tools")
    state = { ...state, plan: { tools, leaving: text(body.leaving, 40) } }
    return reply(view())
  }),
  route("PUT", "/api/v5/onboarding/cross-tool/brief", ({ body }) => {
    const brief = {
      project: text(body.project, 200),
      decision: text(body.decision, 300),
      nextStep: text(body.nextStep, 300),
      handoff: text(body.handoff, 2000),
    }
    if (!brief.project || !brief.decision || !brief.nextStep)
      return failure(400, "brief incomplete")
    state = {
      ...state,
      brief: {
        ...brief,
        memoryId: `sim-brief-${(state.brief?.revision ?? 0) + 1}`,
        revision: (state.brief?.revision ?? 0) + 1,
        savedAt: new Date().toISOString(),
      },
    }
    return reply(view())
  }),
  route("DELETE", "/api/v5/onboarding/cross-tool/brief", () => {
    state = { ...state, brief: null }
    return reply(view())
  }),
  route("POST", "/api/v5/onboarding/events", ({ body }) => {
    const props = (body.props ?? {}) as Record<string, unknown>
    if (
      body.event === "connection_attempted" &&
      typeof props.tool === "string" &&
      SETUP_TOOLS.has(props.tool)
    ) {
      state.connectedAt[props.tool] ??= Date.now()
    }
    if (body.event === "sample_viewed") state.sampleViewed = true
    return noContent()
  }),
]

/** Test-only: forget the simulated setup. */
export function resetSimulatorCrossTool(): void {
  state = fresh()
}
