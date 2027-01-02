import {
  type Accessor,
  createEffect,
  createRenderEffect,
  createRoot,
  createSignal,
  onCleanup,
  runWithOwner,
} from "solid-js"
import { parseThreadTopic } from "@/api/chatSocket"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import { getMemoryText } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"
import {
  findLiveDestination,
  type LiveDestination,
  liveDestinationSummaries,
  type LiveDestinationSummary,
} from "@/lib/liveDestinations"

/**
 * Live Mode as an orchestrator over the app: the backend's Gemini Live tools
 * send `client_action` frames on the live socket, and this module carries them
 * out against the real app mechanisms (surface coordinator, router, the chat
 * composer) and answers each with exactly one `client_action_result`.
 *
 * The contract lives in the live-orchestrator CONTRACT.md (v1). Its two rules
 * that shape this file:
 *  - every action gets a result, and the result is idempotent per action id —
 *    a repeated id is answered from the ledger, never executed again, so a
 *    `prompt_agent` already sent is never replayed after a reconnect;
 *  - results only travel on the socket that delivered the action. The server
 *    resolves pending actions as `timeout` when that socket drops.
 *
 * LiveModeProvider sits above the Router and the composer, so it cannot drive
 * either itself. A bridge mounted inside the Router registers a
 * `LiveActionDriver`; this module only talks to that interface, which keeps
 * the protocol logic testable without the app around it.
 */

export type LiveHistoryDirection = "back" | "forward"

/** The slice of the Navigation API (`window.navigation`) history steps read. */
export interface LiveNavigationLike {
  currentEntry?: { index: number } | null
  entries?: () => ReadonlyArray<{ index: number; sameDocument?: boolean }>
}

/**
 * Whether a history step stays in this document. Stepping into another
 * document — another site, or a same-origin entry from before a full load —
 * reloads the page and ends the voice session, so it is refused. The
 * Navigation API says so per entry (`sameDocument`; its `canGoBack` alone
 * also counts other same-origin documents). Without it, the router's
 * per-entry `_depth` bounded by the depths this document has seen.
 */
export function canStepWithinDocument(
  direction: LiveHistoryDirection,
  history: {
    navigation?: LiveNavigationLike
    depth: number | null
    loadDepth: number | null
    maxDepth: number | null
  }
): boolean {
  const nav = history.navigation
  const current = nav?.currentEntry
  if (current && typeof nav.entries === "function") {
    const target = current.index + (direction === "back" ? -1 : 1)
    const entry = nav.entries().find((candidate) => candidate.index === target)
    return entry?.sameDocument === true
  }
  const { depth, loadDepth, maxDepth } = history
  if (depth === null || loadDepth === null || maxDepth === null) return false
  return direction === "back" ? depth > loadDepth : depth < maxDepth
}

/** Reserved `navigate` destinations (contract v1.1); never listed. */
export function liveHistoryDirection(
  destination: string
): LiveHistoryDirection | null {
  if (destination === "history.back") return "back"
  if (destination === "history.forward") return "forward"
  return null
}

export type LiveClientAction =
  | { kind: "navigate"; destination: string }
  | { kind: "open_agent"; agentId: string; newChat: boolean }
  | { kind: "new_chat"; agentId: string | null }
  | {
      kind: "prompt_agent"
      agentId: string | null
      text: string
      awaitReply: boolean
    }

export type LiveActionErrorCode =
  | "unknown_destination"
  | "unknown_agent"
  | "not_allowed"
  | "busy"
  | "timeout"
  | "send_failed"
  | "unsupported"

export interface LiveClientActionResult {
  type: "client_action_result"
  id: string
  ok: boolean
  summary: string
  error: LiveActionErrorCode | null
  reply: string | null
}

export interface LiveClientContextMessage {
  type: "client_context"
  route: string
  surface: string
  activeAgentId: string | null
  activeThreadId: string | null
  destinations: LiveDestinationSummary[]
}

export const MAX_ACTION_ID_CHARS = 200
export const MAX_ACTION_SUMMARY_CHARS = 500
export const MAX_ACTION_REPLY_CHARS = 4000
export const PROMPT_REPLY_CAP_MS = 75_000
/** How long an unknown agent id may wait on a refetch of the agent list. */
export const AGENT_REFRESH_TIMEOUT_MS = 3000
export const CLIENT_CONTEXT_DEBOUNCE_MS = 250
/**
 * How long a finished action id stays remembered. Idempotency must hold for
 * every redelivery the protocol allows: the server waits at most 90s for an
 * action and resolves it as `timeout` when its socket drops, so it never
 * re-sends an id this late. Running actions are never forgotten.
 */
export const LEDGER_RETENTION_MS = 15 * 60_000

declare global {
  interface Window {
    /** Simulator builds only; see createLiveClientActions. */
    __dittoLiveActions?: {
      /** Times a provider created a session. More than one means a remount. */
      providers: number
      handle?: (frame: unknown) => Promise<LiveClientActionResult>
      context?: () => LiveClientContextMessage | null
    }
  }
}
const MAX_PROMPT_CHARS = 8000

// ---------------------------------------------------------------------------
// Driver: implemented by LiveActionBridge inside the Router.

export interface LiveClientSnapshot {
  route: string
  surface: string
  activeAgentId: string | null
  activeThreadId: string | null
}

export interface LiveAgentRef {
  agentId: string
  name: string
  /** Main Ditto opens through its own command, not a thread id. */
  main: boolean
}

/** A turn's reply, possibly cut short by the cap. */
export interface LiveReplyOutcome {
  text: string
  status: "completed" | "failed" | "partial"
}

export interface LiveReplyWatcher {
  /** Resolves when the turn the receipt names finishes, fails, or the cap hits. */
  wait: (
    receipt: ComposeSubmitReceipt,
    capMs: number
  ) => Promise<LiveReplyOutcome>
  cancel: () => void
}

export interface LiveActionDriver {
  /** Reactive: read inside an effect to follow navigation and agent changes. */
  snapshot: Accessor<LiveClientSnapshot>
  /** `false` when a leave guard (an unsaved-changes prompt) held the move. */
  navigate: (destination: LiveDestination) => Promise<boolean>
  /**
   * Step the router's history. Resolves to the label of where it landed, or
   * `null` when there is no in-app entry that way (never leaves the app: a
   * cross-document step would end the voice session).
   */
  history: (direction: LiveHistoryDirection) => Promise<string | null>
  /** `null` agent id means the active agent. */
  resolveAgent: (agentId: string | null) => LiveAgentRef | null
  /** Changes when an in-flight lookup must no longer act in the same scope. */
  agentScope?: () => string
  /**
   * Refetch the agent list (and the sidebar that shows it). The server may
   * name an agent it just created — `create_agent` then `open_agent` — before
   * this client's cached list has it.
   */
  refreshAgents: () => Promise<void>
  openAgent: (
    agent: LiveAgentRef,
    options: { newChat: boolean }
  ) => Promise<boolean>
  /**
   * Make the agent's chat the open composer target. Returns the thread the
   * send must land in (undefined for an unsent draft target).
   */
  focusAgent: (
    agent: LiveAgentRef
  ) => Promise<{ ok: boolean; threadId?: string }>
  /** Starts observing before the send so no early frame is missed. */
  watchReply: (target: { threadId?: string; text: string }) => LiveReplyWatcher
  /** Must stop retrying, and never submit, once `signal` aborts. */
  submit: (
    text: string,
    threadId: string | undefined,
    signal: AbortSignal
  ) => Promise<ComposeSubmitReceipt>
}

const [activeDriver, setActiveDriver] = createSignal<LiveActionDriver | null>(
  null
)

/** Register the in-router driver. Returns an unregister function. */
export function registerLiveActionDriver(driver: LiveActionDriver): () => void {
  setActiveDriver(() => driver)
  return () => {
    setActiveDriver((current) => (current === driver ? null : current))
  }
}

export const liveActionDriver = activeDriver

// ---------------------------------------------------------------------------
// Wire parsing.

export type ParsedClientAction =
  | { ok: true; id: string; action: LiveClientAction }
  | { ok: false; id: string; error: LiveActionErrorCode; summary: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

const optionalId = (value: unknown): string | null | undefined =>
  value === null || value === undefined
    ? null
    : typeof value === "string" && value.trim() !== ""
      ? value
      : undefined

/** Validate a `client_action` frame. `null` when it has no usable id. */
export function parseClientAction(data: unknown): ParsedClientAction | null {
  if (!isRecord(data)) return null
  const id = data.id
  if (typeof id !== "string" || id.trim() === "") return null
  const unsupported = (summary: string): ParsedClientAction => ({
    ok: false,
    id,
    error: "unsupported",
    summary,
  })
  // A correlatable id always gets an answer, even one this client refuses.
  if (id.length > MAX_ACTION_ID_CHARS)
    return unsupported("That action's id was too long.")
  const action = data.action
  if (!isRecord(action)) return unsupported("That action was malformed.")
  switch (action.kind) {
    case "navigate":
      return typeof action.destination === "string"
        ? {
            ok: true,
            id,
            action: { kind: "navigate", destination: action.destination },
          }
        : unsupported("That navigation had no destination.")
    case "open_agent": {
      const agentId = optionalId(action.agentId)
      return agentId
        ? {
            ok: true,
            id,
            action: {
              kind: "open_agent",
              agentId,
              newChat: action.newChat === true,
            },
          }
        : unsupported("That request named no agent.")
    }
    case "new_chat": {
      const agentId = optionalId(action.agentId)
      return agentId === undefined
        ? unsupported("That request named an invalid agent.")
        : { ok: true, id, action: { kind: "new_chat", agentId } }
    }
    case "prompt_agent": {
      const agentId = optionalId(action.agentId)
      const text = typeof action.text === "string" ? action.text.trim() : ""
      if (agentId === undefined)
        return unsupported("That request named an invalid agent.")
      if (!text || text.length > MAX_PROMPT_CHARS)
        return unsupported("That message was empty or too long.")
      return {
        ok: true,
        id,
        action: {
          kind: "prompt_agent",
          agentId,
          text,
          awaitReply: action.awaitReply !== false,
        },
      }
    }
    default:
      return unsupported("Live Mode can't do that in this version of the app.")
  }
}

// ---------------------------------------------------------------------------
// Results.

function clip(value: string, max: number): string {
  const text = value.trim()
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

export function actionResult(
  id: string,
  outcome:
    | { ok: true; summary: string; reply?: string | null }
    | { ok: false; error: LiveActionErrorCode; summary: string }
): LiveClientActionResult {
  return {
    type: "client_action_result",
    id,
    ok: outcome.ok,
    summary: clip(outcome.summary, MAX_ACTION_SUMMARY_CHARS),
    error: outcome.ok ? null : outcome.error,
    reply:
      // No captured text is no reply, not an empty one.
      outcome.ok && typeof outcome.reply === "string" && outcome.reply.trim()
        ? clip(outcome.reply, MAX_ACTION_REPLY_CHARS)
        : null,
  }
}

const failure = (error: LiveActionErrorCode, summary: string) =>
  ({ ok: false, error, summary }) as const

/** The session this action belonged to is over; its socket is gone too. */
const sessionEnded = () => failure("timeout", "Live Mode ended first.")

// ---------------------------------------------------------------------------
// Execution.

export interface LiveActionEnvironment {
  driver: () => LiveActionDriver | null
  promptCapMs?: number
}

type Outcome = Parameters<typeof actionResult>[1]

/**
 * Resolve an agent, refetching the agent list once (bounded) when an explicit
 * id is unknown. `null` (the active agent) never needs a refetch.
 */
async function resolveAgentFresh(
  driver: LiveActionDriver,
  agentId: string | null,
  signal?: AbortSignal
): Promise<LiveAgentRef | null> {
  if (signal?.aborted) return null
  const scope = driver.agentScope?.()
  const known = driver.resolveAgent(agentId)
  if (known || agentId === null) return known
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    await Promise.race([
      driver.refreshAgents().catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, AGENT_REFRESH_TIMEOUT_MS)
      }),
      ...(signal
        ? [
            new Promise<void>((resolve) => {
              if (signal.aborted) return resolve()
              onAbort = () => resolve()
              signal.addEventListener("abort", onAbort, { once: true })
            }),
          ]
        : []),
    ])
  } finally {
    clearTimeout(timer)
    if (signal && onAbort) signal.removeEventListener("abort", onAbort)
  }
  if (signal?.aborted) return null
  if (driver.agentScope?.() !== scope) return null
  return driver.resolveAgent(agentId)
}

/** Run one action. Exported for tests; production goes through the session. */
export async function executeLiveAction(
  action: LiveClientAction,
  env: LiveActionEnvironment,
  state: { promptInFlight: boolean },
  /** Aborts when the Live session ends; nothing more is sent after that. */
  signal: AbortSignal = new AbortController().signal
): Promise<Outcome> {
  const driver = env.driver()
  if (!driver)
    return failure("unsupported", "The app isn't ready to be controlled yet.")
  if (signal.aborted) return sessionEnded()

  switch (action.kind) {
    case "navigate": {
      const direction = liveHistoryDirection(action.destination)
      if (direction) {
        const landed = await driver.history(direction)
        if (landed === null)
          return failure(
            "unsupported",
            direction === "back"
              ? "There's no earlier page to go back to."
              : "There's no page to go forward to."
          )
        return {
          ok: true,
          summary:
            direction === "back"
              ? `Went back to ${landed}.`
              : `Went forward to ${landed}.`,
        }
      }
      const destination = findLiveDestination(action.destination)
      if (!destination)
        return failure(
          "unknown_destination",
          "I couldn't find that place in the app."
        )
      const moved = await driver.navigate(destination)
      return moved
        ? { ok: true, summary: `Opened ${destination.label}.` }
        : failure(
            "busy",
            "Something on screen needs an answer before I can leave it."
          )
    }
    case "open_agent":
    case "new_chat": {
      const agent = await resolveAgentFresh(driver, action.agentId, signal)
      // Do not navigate after sessionEnded aborts refresh (TLA+ counterexample:
      // Init -> receiveOpenAgent -> endSession -> finishOpenAgentRefresh).
      if (signal.aborted) return sessionEnded()
      if (!agent) return failure("unknown_agent", "I couldn't find that agent.")
      const newChat = action.kind === "new_chat" || action.newChat
      const opened = await driver.openAgent(agent, { newChat })
      if (!opened)
        return failure(
          "busy",
          "Something on screen needs an answer before I can leave it."
        )
      return {
        ok: true,
        summary: newChat
          ? `Started a new chat with ${agent.name}.`
          : `Opened ${agent.name}.`,
      }
    }
    case "prompt_agent": {
      if (state.promptInFlight)
        return failure(
          "busy",
          "I'm still waiting on the last message I sent for you."
        )
      // Claim the composer before the first await: resolving the agent
      // yields, and a second prompt arriving then must see it taken.
      state.promptInFlight = true
      let watcher: LiveReplyWatcher | null = null
      try {
        const agent = await resolveAgentFresh(driver, action.agentId, signal)
        // Guard focusAgent against abort during refresh (TLA+ counterexample:
        // Init -> receivePromptP1 -> endSession -> finishPromptRefresh).
        if (signal.aborted) return sessionEnded()
        if (!agent)
          return failure("unknown_agent", "I couldn't find that agent.")
        const target = await driver.focusAgent(agent)
        if (!target.ok)
          return failure(
            "busy",
            "Something on screen needs an answer before I can send that."
          )
        if (signal.aborted) return sessionEnded()
        watcher = action.awaitReply
          ? driver.watchReply({ threadId: target.threadId, text: action.text })
          : null
        const receipt = await driver.submit(
          action.text,
          target.threadId,
          signal
        )
        if (signal.aborted && receipt.status === "cancelled")
          return sessionEnded()
        if (
          receipt.status !== "started" &&
          receipt.status !== "queued" &&
          receipt.status !== "completed"
        ) {
          return failure(
            receipt.status === "blocked" ? "not_allowed" : "send_failed",
            `The message to ${agent.name} didn't send.`
          )
        }
        if (!watcher)
          return { ok: true, summary: `Sent your message to ${agent.name}.` }
        // The session signal lives as long as the session; detach from it
        // once this race settles, however it settles.
        let onAbort: (() => void) | undefined
        const ended = new Promise<null>((resolve) => {
          if (signal.aborted) return resolve(null)
          onAbort = () => resolve(null)
          signal.addEventListener("abort", onAbort, { once: true })
        })
        let reply: LiveReplyOutcome | null
        try {
          reply = await Promise.race([
            watcher.wait(receipt, env.promptCapMs ?? PROMPT_REPLY_CAP_MS),
            ended,
          ])
        } finally {
          if (onAbort) signal.removeEventListener("abort", onAbort)
        }
        if (reply === null) return sessionEnded()
        watcher = null
        if (reply.status === "failed")
          return failure(
            "send_failed",
            `${agent.name} couldn't finish replying.`
          )
        return {
          ok: true,
          summary:
            reply.status === "completed"
              ? `${agent.name} replied.`
              : `${agent.name} is still working; this is the reply so far.`,
          reply: reply.text,
        }
      } finally {
        watcher?.cancel()
        state.promptInFlight = false
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The per-provider session: ledger, context updates and dispatch.

export type LiveActionReply = (result: LiveClientActionResult) => void

export interface LiveClientActionsOptions extends LiveActionEnvironment {
  /** Send on the current socket; must drop the message when it is not open. */
  sendContext: (message: LiveClientContextMessage) => void
  /** True once the current socket has received `session_started`. */
  sessionReady: () => boolean
  debounceMs?: number
}

export interface LiveClientActions {
  /** Call on every `session_started`, including resumed sessions. */
  sessionStarted: () => void
  /**
   * Call when the Live session ends (End, end_call, failure): running actions
   * stop, and a prompt not yet submitted is never sent.
   */
  sessionEnded: () => void
  /** Handle a `client_action` frame; `reply` is bound to its socket. */
  handle: (data: unknown, reply: LiveActionReply) => void
}

export function buildClientContext(
  snapshot: LiveClientSnapshot
): LiveClientContextMessage {
  return {
    type: "client_context",
    route: snapshot.route,
    surface: snapshot.surface,
    activeAgentId: snapshot.activeAgentId,
    activeThreadId: snapshot.activeThreadId,
    destinations: liveDestinationSummaries(),
  }
}

/** Must be created inside a reactive owner (the provider's body). */
export function createLiveClientActions(
  options: LiveClientActionsOptions
): LiveClientActions {
  // Every id seen, with each delivery's reply callback while it runs: a
  // replay on a reconnected socket must be answered there too.
  const ledger = new Map<
    string,
    {
      result: LiveClientActionResult | null
      replies: LiveActionReply[]
      finishedAt: number
    }
  >()
  const state = { promptInFlight: false }
  let sessionSignal = new AbortController()
  let contextTimer: ReturnType<typeof setTimeout> | null = null
  let lastSentContext = ""

  const snapshot = (): LiveClientSnapshot | null =>
    options.driver()?.snapshot() ?? null

  const flushContext = (force: boolean): void => {
    if (contextTimer) clearTimeout(contextTimer)
    contextTimer = null
    if (!options.sessionReady()) return
    const current = snapshot()
    if (!current) return
    const message = buildClientContext(current)
    const serialized = JSON.stringify(message)
    if (!force && serialized === lastSentContext) return
    lastSentContext = serialized
    options.sendContext(message)
  }

  createEffect(
    () => {
      const current = snapshot()
      return current
        ? `${current.route}\n${current.surface}\n${current.activeAgentId}\n${current.activeThreadId}`
        : ""
    },
    (key, previous) => {
      if (previous === undefined || !key || !options.sessionReady()) return
      if (contextTimer) clearTimeout(contextTimer)
      contextTimer = setTimeout(
        () => flushContext(false),
        options.debounceMs ?? CLIENT_CONTEXT_DEBOUNCE_MS
      )
    }
  )
  // Back/Forward is a navigation the server did not ask for. Resend the
  // context once the router and shell have applied it — even if the snapshot
  // looks unchanged, the server may hold a stale route from before the jump.
  let popstateTimer: ReturnType<typeof setTimeout> | null = null
  const onPopState = (): void => {
    if (popstateTimer) clearTimeout(popstateTimer)
    popstateTimer = setTimeout(() => {
      popstateTimer = null
      flushContext(true)
    }, options.debounceMs ?? CLIENT_CONTEXT_DEBOUNCE_MS)
  }
  if (typeof window !== "undefined")
    window.addEventListener("popstate", onPopState)
  onCleanup(() => {
    // Abort in-flight actions when the provider unmounts (TLA+ counterexample:
    // Init -> receivePromptP1 -> disposeProvider -> finishPromptRefresh ->
    // finishPromptFocus -> finishPromptSubmit).
    sessionSignal.abort()
    if (contextTimer) clearTimeout(contextTimer)
    if (popstateTimer) clearTimeout(popstateTimer)
    if (typeof window !== "undefined")
      window.removeEventListener("popstate", onPopState)
  })

  const pruneLedger = (): void => {
    const cutoff = Date.now() - LEDGER_RETENTION_MS
    for (const [id, entry] of ledger) {
      if (entry.result && entry.finishedAt < cutoff) ledger.delete(id)
    }
  }

  // Contract v1.1: a fresh, undebounced client_context goes out right before
  // every result, so the location the server attaches to the tool result is
  // where the action left the user, not where it started.
  const answer = (
    replies: readonly LiveActionReply[],
    result: LiveClientActionResult
  ) => {
    flushContext(true)
    for (const reply of replies) reply(result)
  }

  const handle = (data: unknown, reply: LiveActionReply): void => {
    const parsed = parseClientAction(data)
    if (!parsed) return
    pruneLedger()
    const seen = ledger.get(parsed.id)
    if (seen) {
      // Never run an action twice. A finished one is answered again from the
      // ledger; a running one answers every delivery when it finishes (each
      // reply is bound to its own socket, so a dead one drops it).
      if (seen.result) answer([reply], seen.result)
      else seen.replies.push(reply)
      return
    }
    if (!parsed.ok) {
      const result = actionResult(
        parsed.id,
        failure(parsed.error, parsed.summary)
      )
      ledger.set(parsed.id, { result, replies: [], finishedAt: Date.now() })
      answer([reply], result)
      return
    }
    const entry = {
      result: null as LiveClientActionResult | null,
      replies: [reply],
      finishedAt: 0,
    }
    ledger.set(parsed.id, entry)
    void executeLiveAction(parsed.action, options, state, sessionSignal.signal)
      .catch(
        (): Outcome =>
          failure("send_failed", "Something went wrong doing that.")
      )
      .then((outcome) => {
        const result = actionResult(parsed.id, outcome)
        entry.result = result
        entry.finishedAt = Date.now()
        answer(entry.replies.splice(0), result)
      })
  }

  // The simulator has no realtime backend, so QA injects client_action frames
  // here instead of on a socket: same ledger, executor and bridge. The static
  // env check keeps this out of production bundles.
  if (import.meta.env.VITE_SIMULATOR && typeof window !== "undefined") {
    const debug = (window.__dittoLiveActions ??= { providers: 0 })
    debug.providers += 1
    const debugHandle = (frame: unknown): Promise<LiveClientActionResult> =>
      new Promise((resolve) => handle(frame, resolve))
    const debugContext = (): LiveClientContextMessage | null => {
      const current = snapshot()
      return current ? buildClientContext(current) : null
    }
    debug.handle = debugHandle
    debug.context = debugContext
    // A disposed provider must stop taking frames. Only clear hooks that are
    // still this provider's, so an old provider cannot erase a newer one's.
    onCleanup(() => {
      if (debug.handle === debugHandle) debug.handle = undefined
      if (debug.context === debugContext) debug.context = undefined
    })
  }

  return {
    sessionStarted: () => {
      lastSentContext = ""
      flushContext(true)
    },
    sessionEnded: () => {
      sessionSignal.abort()
      sessionSignal = new AbortController()
    },
    handle,
  }
}

// ---------------------------------------------------------------------------
// Reply watching over chat-socket frames.

/** The fields of a chat-socket frame the watcher reads. */
export interface LiveReplyFrame {
  type: string
  turnID?: string
  messageID?: string
  threadID?: string
  agentID?: string
  /** `thread:<owner>\0<threadID>` frames name their thread only here. */
  topic?: string
  status?: string
  content?: string
  data?: unknown
}

function frameText(frame: LiveReplyFrame): string {
  if (frame.content) return frame.content
  if (typeof frame.data === "string") return frame.data
  if (isRecord(frame.data)) {
    for (const key of ["data", "content", "text"]) {
      const value = frame.data[key]
      if (typeof value === "string") return value
    }
  }
  return ""
}

/**
 * Listen to whichever chat-socket client is current: attach when one
 * appears (signed in late, or reconnecting), rebind when it is replaced, and
 * detach everything when the returned function is called. Reading the client
 * once would leave a watcher created without one deaf for its whole life.
 */
export function followClientEvents<Frame>(
  client: Accessor<{
    onEvent: (listener: (frame: Frame) => void) => () => void
  } | null>,
  listener: (frame: Frame) => void
): () => void {
  return runWithOwner(null, () =>
    createRoot((dispose) => {
      createRenderEffect(client, (current) => {
        if (current) return current.onEvent(listener)
      })
      return dispose
    })
  )
}

/**
 * The reply to `prompt` in a thread's cached feed (the pages of
 * `["conversations", uid, kgID, sessionId]`), read from the cache so it works
 * for a thread that is no longer on screen. The newest pair whose prompt is
 * the one sent; null when there is none, or it has no reply text yet.
 */
export function replyFromFeed(
  feed: { pages?: ReadonlyArray<{ items?: readonly Memory[] }> } | undefined,
  prompt: string
): string | null {
  const items = feed?.pages?.flatMap((page) => page.items ?? []) ?? []
  const time = (memory: Memory) => new Date(memory.timestamp).getTime() || 0
  const sent = prompt.trim()
  const matching = items.filter(
    (memory) => getMemoryText(memory).prompt.trim() === sent
  )
  // Another exchange's answer is never this prompt's reply: without a match
  // (stale feed, or stored text that differs), report no reply.
  const newest = matching.reduce<Memory | null>(
    (best, memory) => (!best || time(memory) >= time(best) ? memory : best),
    null
  )
  const reply = newest ? getMemoryText(newest).response.trim() : ""
  return reply || null
}

/** The user prompt a `stream.start` frame says its turn answers, if any. */
function streamStartPrompt(frame: LiveReplyFrame): string {
  if (isRecord(frame.data) && Array.isArray(frame.data.input)) {
    return frame.data.input
      .filter(
        (part): part is { type: string; content: string } =>
          isRecord(part) &&
          part.type === "text" &&
          typeof part.content === "string"
      )
      .map((part) => part.content)
      .join("\n")
  }
  if (frame.content) return frame.content
  if (isRecord(frame.data)) {
    for (const key of ["content", "input", "message", "prompt"]) {
      const value = frame.data[key]
      if (typeof value === "string") return value
    }
  }
  return ""
}

export interface ReplyWatcherOptions {
  subscribe: (listener: (frame: LiveReplyFrame) => void) => () => void
  threadId?: string
  /**
   * The prompt that was sent. Without a turnID from the receipt, a stream is
   * only adopted when its stream.start names this prompt.
   */
  prompt?: string
  /** Read the finished reply from the feed when frames carried no text. */
  readFinalReply?: () => string | null
  /** Polled fallback for sends that stream outside the socket (legacy SSE). */
  isStreaming?: () => boolean
  pollMs?: number
}

/**
 * Follow one turn on the chat socket. Frames are buffered from creation,
 * before the send, then matched to the receipt's turn: by `turnID` when the
 * queue path named it, otherwise the `stream.start` on the target thread
 * that names the sent prompt. Text is the concatenated `chat.content` deltas.
 */
export function createReplyWatcher(
  options: ReplyWatcherOptions
): LiveReplyWatcher {
  const buffered: LiveReplyFrame[] = []
  let cancelled = false
  let onFrame: ((frame: LiveReplyFrame) => void) | null = null
  let unsubscribe: (() => void) | null = options.subscribe((frame) => {
    if (onFrame) onFrame(frame)
    else if (!cancelled) buffered.push(frame)
  })
  let cleanup: (() => void) | null = null

  const cancel = (): void => {
    cancelled = true
    buffered.length = 0
    unsubscribe?.()
    unsubscribe = null
    cleanup?.()
    cleanup = null
    onFrame = null
  }

  const wait = (
    receipt: ComposeSubmitReceipt,
    capMs: number
  ): Promise<LiveReplyOutcome> =>
    new Promise<LiveReplyOutcome>((resolve) => {
      // Do not arm cap/poll timers if cancel() already ran (TLA+ counterexample:
      // Init -> createWatcher -> cancelWatcher -> startWatcherWait).
      if (cancelled) {
        resolve({ text: "", status: "partial" })
        return
      }
      let turnID = receipt.turnID
      let started = false
      let text = ""
      let settled = false
      let sawStreaming = false

      const finish = (status: LiveReplyOutcome["status"]): void => {
        if (settled) return
        settled = true
        if (status === "completed" && !text.trim()) {
          text = options.readFinalReply?.() ?? ""
        }
        cancel()
        resolve({ text, status })
      }

      const belongs = (frame: LiveReplyFrame): boolean => {
        const frameTurn = frame.turnID || frame.messageID
        if (turnID) return frameTurn === turnID
        // Every thread identity the frame carries must be the target's: a
        // thread-topic frame may name its thread only in the topic.
        const threads = [
          frame.threadID,
          frame.agentID,
          frame.topic ? parseThreadTopic(frame.topic)?.threadID : undefined,
        ].filter((id): id is string => !!id)
        if (options.threadId && threads.some((id) => id !== options.threadId))
          return false
        if (frame.type === "stream.start") {
          // Same thread is not proof: another send there (or, with no
          // threadId, anywhere) starts streams too. Adopt only a stream that
          // says it answers this prompt; otherwise leave it to the
          // streaming fallback and the prompt-matched feed read.
          const sent = options.prompt?.trim()
          if (!sent || streamStartPrompt(frame).trim() !== sent) return false
          turnID = frameTurn || undefined
          return true
        }
        return started && (!frameTurn || frameTurn === turnID)
      }

      onFrame = (frame: LiveReplyFrame): void => {
        if (settled || !belongs(frame)) return
        switch (frame.type) {
          case "stream.start":
            started = true
            break
          case "chat.content":
            started = true
            text += frameText(frame)
            break
          case "stream.done":
          case "stream.chat.done":
            if (!text) text = frameText(frame)
            finish("completed")
            break
          case "stream.error":
            finish("failed")
            break
          case "message":
            if (frame.status === "completed") finish("completed")
            else if (frame.status === "failed" || frame.status === "canceled")
              finish("failed")
            break
        }
      }
      for (const frame of buffered.splice(0)) onFrame(frame)
      if (settled) return

      // The legacy prompt path only resolves its receipt after the reply has
      // streamed, outside the socket. Its reply is already in the feed.
      if (receipt.status === "completed" && !receipt.turnID && !started) {
        finish("completed")
        return
      }

      const timer = setTimeout(() => finish("partial"), capMs)
      const poll =
        options.isStreaming &&
        setInterval(() => {
          if (options.isStreaming!()) sawStreaming = true
          else if (sawStreaming && !started) finish("completed")
        }, options.pollMs ?? 400)
      cleanup = () => {
        clearTimeout(timer)
        if (poll) clearInterval(poll)
      }
    })

  return { wait, cancel }
}
