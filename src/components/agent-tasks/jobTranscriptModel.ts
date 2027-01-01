import type { TokenUsage } from "@/api/LLM"
import type { AgentJob, AgentJobEvent } from "@/api/agentJobs"
import type { ContentV2 } from "@/types/memory"

/**
 * A job's recorded events as a conversation, so a task that is not a Ditto
 * Router thread renders with the chat's own message components (tool calls,
 * results, reasoning, text) instead of a parallel event-card log.
 *
 * Mapping, in event order:
 * - the task prompt (and every later steer/ask) → a user turn;
 * - `agent_action` → a `tool_call` part, and the `agent_observation` that
 *   follows it → that call's `tool_result`;
 * - "think"/"message"/"finish" actions, `agent_answer` and DOCX progress → text;
 * - pi's streamed prose: `Assistant` actions → the reply's text and
 *   `Reasoning` actions → reasoning, each run of adjacent fragments joined
 *   back into one part exactly as streamed;
 * - status, startup and harness bookkeeping events → dropped (the task bar
 *   shows the run's status).
 * The job's final output closes the transcript when no event carried it and
 * it is prose — never a harness's raw session log (see isHarnessSessionLog).
 * The run's usage rides on the last reply as the chat's `token_usage` part, so
 * it opens from that reply's menu exactly like a chat reply's.
 *
 * Salvaged from ditto-assistant/ditto-app#3057 (Stage D of the Code ↔ Chat
 * unification).
 */
export interface JobTranscriptTurn {
  id: string
  role: "user" | "assistant"
  parts: ContentV2[]
  at: string
}

const NOISE_PATTERNS = [
  "No observation",
  "IMPORTANT: YOU SHOULD NEVER ASK FOR HUMAN RESPONSE",
  "Please continue on whatever approach you think is suitable",
  "please finish the interaction",
]

const DROPPED_TYPES = new Set([
  "status",
  "status_change",
  "startup_phase",
  "iteration",
  "heartbeat",
  "error",
])

const stringField = (payload: Record<string, unknown>, key: string) =>
  typeof payload[key] === "string" ? (payload[key] as string) : ""

function eventText(event: AgentJobEvent): string {
  const p = event.payload
  return (
    stringField(p, "content") ||
    stringField(p, "message") ||
    stringField(p, "action") ||
    stringField(p, "observation") ||
    stringField(p, "answer") ||
    stringField(p, "error")
  ).trim()
}

function isNoise(event: AgentJobEvent, text: string): boolean {
  const label = stringField(event.payload, "label").trim().toLowerCase()
  if (["null", "system", "recall"].includes(label)) return true
  if (!text || text === "null") return true
  return NOISE_PATTERNS.some((pattern) => text.includes(pattern))
}

/**
 * pi streams its reply and its reasoning as `agent_action` rows labelled
 * `Assistant` and `Reasoning`, one row per fragment, split anywhere (mid-word,
 * mid-code-span). They are prose, not tool calls.
 */
function streamedProseKind(event: AgentJobEvent): "text" | "reasoning" | null {
  if (event.eventType !== "agent_action") return null
  const label = stringField(event.payload, "label").trim().toLowerCase()
  if (label === "assistant") return "text"
  if (label === "reasoning") return "reasoning"
  return null
}

/**
 * Pi can persist the same agent_action twice before a single result (distinct
 * row ids); only adjacent, byte-identical action rows are safe to collapse —
 * a real retry is separated by its observation.
 */
export function collapseAdjacentDuplicateActions(
  events: readonly AgentJobEvent[]
): AgentJobEvent[] {
  const collapsed: AgentJobEvent[] = []
  for (const event of events) {
    const previous = collapsed.at(-1)
    if (
      // Streamed prose repeats legitimately (" the", " the"): never collapse it.
      streamedProseKind(event) === null &&
      previous?.eventType === "agent_action" &&
      event.eventType === "agent_action" &&
      previous.payload.label === event.payload.label &&
      previous.payload.content === event.payload.content
    ) {
      continue
    }
    collapsed.push(event)
  }
  return collapsed
}

export interface SeenJobEvents {
  jobId: string
  events: readonly AgentJobEvent[]
}

/**
 * Within one job the events only grow: merge a poll into what was already
 * seen, by id, so a blank or reset read keeps the run on screen. Unchanged
 * input returns the previous value, so nothing downstream recomputes.
 */
export function mergeJobEvents(
  previous: SeenJobEvents | undefined,
  jobId: string,
  incoming: readonly AgentJobEvent[]
): SeenJobEvents {
  if (previous?.jobId !== jobId) return { jobId, events: incoming }
  // Rows are append-only: an id already seen is already right.
  const byId = new Map(previous.events.map((event) => [event.id, event]))
  for (const event of incoming)
    if (!byId.has(event.id)) byId.set(event.id, event)
  if (byId.size === previous.events.length) return previous
  return {
    jobId,
    events: [...byId.values()].sort((a, b) => a.id - b.id),
  }
}

const text = (content: string): ContentV2 => ({ type: "text", content })

/**
 * Agent actions that are the agent talking, not a tool: OpenHands' think,
 * message and finish (also as `AgentThinkAction` and the like). A tool whose
 * name merely contains one (`send_message`, `finish_task`) is still a tool.
 */
const PROSE_ACTION = /^(agent)?(think|message|finish)(action)?$/

function isProseAction(label: string): boolean {
  return PROSE_ACTION.test(label.toLowerCase().replace(/[^a-z]/g, ""))
}

/**
 * Whether a job's `output` is a harness's raw session log rather than the
 * answer. pi's runner stores the last ~4,000 characters of its session JSONL
 * there: a tail dense with JSON keys (`"role":`, `"stopReason":`), sometimes
 * one level escaped (`\"role\":`). Prose — even prose that quotes some JSON in
 * a code block — has almost no quoted keys outside its code fences, so the
 * test is key density with fenced code removed plus a record boundary, not a
 * list of field names.
 */
export function isHarnessSessionLog(output: string): boolean {
  const prose = output.replace(/```[\s\S]*?(```|$)/g, "")
  const keys = prose.match(/\\?"[A-Za-z_][\w-]*\\?"\s*:/g)?.length ?? 0
  if (keys < 6) return false
  // A log runs record into record (`},{`, or `}` then a new line and `{`);
  // prose that quotes one JSON object inline has no such boundary.
  if (!/\}\s*[,\n]\s*\{/.test(prose)) return false
  return keys / Math.max(prose.length, 1) >= 1 / 120
}

/**
 * Ditto refusing the key of a run that is already over. A stopped run's harness
 * lives a moment longer and records the refusal of its next model call, which
 * says nothing about the task.
 */
function isEndedRunRefusal(content: string): boolean {
  return /^403\b[\s\S]*(code_task_ended|This Ditto Code run has ended)/.test(
    content
  )
}

/** A tool call's arguments: the action's JSON as-is, else its text. */
function toolArgs(content: string): string {
  try {
    const parsed: unknown = JSON.parse(content)
    if (parsed && typeof parsed === "object") return content
  } catch {
    // Not JSON: wrap the text so the renderer still shows it.
  }
  return JSON.stringify({ input: content })
}

/**
 * The run's usage in the chat's own shape. A task Ditto Router metered
 * carries `taskUsage` (billed credits, the figure its recovery line shows);
 * otherwise the job's own estimate, in millicents (1/100,000 USD), converts
 * to credits (1/1,000,000,000 USD). On a weekly plan it is a share of the
 * week, with the credits that paid the rest.
 */
export function jobTokenUsage(
  job: Pick<
    AgentJob,
    | "model"
    | "billingMode"
    | "modelCalls"
    | "inputTokens"
    | "outputTokens"
    | "estimatedCostMillicents"
    | "taskUsage"
  >
): TokenUsage | null {
  const metered = job.taskUsage
  const calls = metered?.modelCalls ?? job.modelCalls
  const input = metered?.inputTokens ?? job.inputTokens
  const output = metered?.outputTokens ?? job.outputTokens
  if (calls <= 0 && input + output <= 0) return null
  const byok = job.billingMode.startsWith("byok")
  return {
    model: job.model,
    agentTurns: calls,
    inputTokens: input,
    outputTokens: output,
    costCredits: metered
      ? metered.billedDittoTokens
      : job.estimatedCostMillicents * 10_000,
    billed: !byok,
    costAvailable: !metered?.usageUnknown,
    byok,
    ...(metered?.weekly && {
      planShare: metered.planShare ?? 0,
      walletCredits: metered.walletCredits ?? 0,
    }),
  }
}

export function jobTranscript(input: {
  jobId: string
  prompt: string
  createdAt: string
  output?: string | null
  usage?: TokenUsage | null
  events: readonly AgentJobEvent[]
}): JobTranscriptTurn[] {
  const turns: JobTranscriptTurn[] = []
  if (input.prompt.trim()) {
    turns.push({
      id: `${input.jobId}:prompt`,
      role: "user",
      parts: [text(input.prompt)],
      at: input.createdAt,
    })
  }
  let assistant: JobTranscriptTurn | null = null
  let openCall: string | null = null
  // The streamed-prose part being extended, with its untrimmed source: pi's
  // fragments carry their own leading spaces (" current", " memory").
  let prose: { part: ContentV2; raw: string } | null = null
  const reply = (event: AgentJobEvent): JobTranscriptTurn => {
    if (!assistant) {
      assistant = {
        id: `${input.jobId}:reply:${event.id}`,
        role: "assistant",
        parts: [],
        at: event.createdAt,
      }
      turns.push(assistant)
    }
    return assistant
  }
  const closeOpenCall = (event: AgentJobEvent) => {
    if (!openCall) return
    reply(event).parts.push({
      type: "tool_result",
      content: "",
      toolCallResponse: { id: openCall, output: "" },
    })
    openCall = null
  }

  for (const event of collapseAdjacentDuplicateActions(input.events)) {
    const type = event.eventType
    if (DROPPED_TYPES.has(type)) continue
    const kind = streamedProseKind(event)
    if (kind) {
      const fragment = stringField(event.payload, "content")
      if (!fragment) continue
      const turn = reply(event)
      if (
        prose &&
        prose.part.type === kind &&
        turn.parts.at(-1) === prose.part
      ) {
        // A new reasoning block opens with its bold title; keep it apart.
        const joiner =
          kind === "reasoning" && fragment.startsWith("**") ? "\n\n" : ""
        prose.raw += joiner + fragment
      } else {
        prose = { part: { type: kind, content: "" }, raw: fragment }
        turn.parts.push(prose.part)
      }
      prose.part.content = prose.raw.trim()
      continue
    }
    prose = null
    const body = eventText(event)
    if (type === "user_message") {
      if (!body) continue
      // A steer ends the reply: a call still open there gets no result now.
      closeOpenCall(event)
      assistant = null
      turns.push({
        id: `${input.jobId}:user:${event.id}`,
        role: "user",
        parts: [text(body)],
        at: event.createdAt,
      })
      continue
    }
    if (type.startsWith("docx_")) {
      if (body) reply(event).parts.push(text(body))
      continue
    }
    if (
      isNoise(event, body) ||
      (type === "agent_observation" && isEndedRunRefusal(body))
    ) {
      // The call still ended: close it rather than leave it running.
      if (type === "agent_observation") closeOpenCall(event)
      continue
    }
    const label = stringField(event.payload, "label").trim()
    if (type === "agent_action") {
      if (isProseAction(label)) {
        reply(event).parts.push(text(body))
        continue
      }
      openCall = `job-${input.jobId}-evt-${event.id}`
      reply(event).parts.push({
        type: "tool_call",
        content: "",
        toolCall: {
          id: openCall,
          name: label || "action",
          args: toolArgs(body),
        },
      })
      continue
    }
    if (type === "agent_observation") {
      if (openCall) {
        reply(event).parts.push({
          type: "tool_result",
          content: "",
          toolCallResponse: { id: openCall, output: body },
        })
        openCall = null
      } else {
        reply(event).parts.push(text(body))
      }
      continue
    }
    // agent_answer and anything else with words in it.
    reply(event).parts.push(text(body))
  }

  const output = (input.output ?? "").trim()
  if (output && !isHarnessSessionLog(output) && !isEndedRunRefusal(output)) {
    const last = turns.at(-1)
    const lastText =
      last?.role === "assistant"
        ? last.parts.filter((part) => part.type === "text").at(-1)?.content
        : undefined
    if (lastText?.trim() !== output) {
      if (last?.role === "assistant") last.parts.push(text(output))
      else
        turns.push({
          id: `${input.jobId}:output`,
          role: "assistant",
          parts: [text(output)],
          // After the last thing that happened, never before a steer.
          at: input.events.at(-1)?.createdAt ?? input.createdAt,
        })
    }
  }
  const visible = turns.filter(
    (turn) =>
      turn.parts.length > 0 &&
      turn.parts.some((part) => part.type !== "text" || part.content !== "")
  )
  const lastReply = visible.findLast((turn) => turn.role === "assistant")
  if (lastReply && input.usage) {
    lastReply.parts.push({
      type: "token_usage",
      content: JSON.stringify(input.usage),
    })
  }
  return visible
}
