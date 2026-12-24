/**
 * This oracle owns what a connected chat shows as a message's reactions while
 * a tap on a reaction is in flight: the row drawn the moment the tap lands,
 * the rows the newest tap keeps on screen as HTTP responses, socket frames
 * and refetches come back in any order, the rollback when a tap fails, and
 * the row it settles on. It owns `beginConnectorReactionIntent`,
 * `reconcileConnectorReactionMessage`, `failConnectorReactionIntent` and
 * `expireConnectorReactionIntent` in
 * `src/lib/connectorReactionReconciliation.ts`.
 *
 * ```ts
 * beginConnectorReactionIntent(scope, row, "👍", "request-1") // → row with 👍 as mine, sequence 1
 * reconcileConnectorReactionMessage(scope, staleRow, "refetch") // → staleRow with 👍 still mine
 * reconcileConnectorReactionMessage(scope, olderResponse, "http", 0) // → null: an older tap's response is ignored
 * failConnectorReactionIntent(scope, 1) // → { acknowledged: false, rollback: row as it was before the tap }
 * ```
 *
 * Why would a reaction flicker or lie? The hook (`useConnectorMessages.tsx`,
 * `prepareReaction` to `runReaction`) draws the tap at once, then writes
 * every HTTP response, refetched page and socket frame
 * (`ChatSocketContext.tsx`) through this module. Those
 * arrive in any order: a refetch can carry a row read before the tap, an
 * older tap's response can land after a newer tap. If one of them is written
 * as it came, the reaction the user just chose disappears, comes back, or
 * stays wrong.
 *
 * The moving parts are the taps, the provider and the client's row. A tap
 * sends one request: an emoji, a GroupMe key, or "" to clear. The provider
 * handles requests in order and keeps one reaction per person on these
 * chats; it applies a request or rejects it, and its HTTP response can carry
 * the row after the change, the row before it, or be lost after it applied.
 * Every change produces a socket frame; frames arrive in order and can
 * repeat. A refetch reads the provider at some moment after it starts and
 * arrives later. Every 5 s of clock fires the hook's 15 s expiry timers.
 *
 * Laws. From the moment a tap lands until its 15 s pass or its own request
 * fails, the reaction the user sees as theirs is that tap's choice, whatever
 * arrives (newest choice). A row confirms a tap when it shows the tap's
 * choice and is the tap's own response, or when no earlier tap asked for that
 * choice and the user did not hold it when the tap landed; any other row
 * showing the choice may come from an earlier request. When the newest
 * request fails before any row confirmed it, the row goes back to what it
 * was before that tap, and the failure of an older request changes nothing
 * (rollback); when the provider rejected it and does not hold its choice,
 * the user is told (rejection reported). Once every
 * request is answered, every timer has fired and a fresh refetch arrives,
 * the row is the provider's (settles). The row drawn for a tap is the row
 * the provider holds once it applies that tap (optimistic row). An HTTP
 * response for any tap but the newest live one changes nothing, and once no
 * tap is live, frames and refetches show as they came (stale responses).
 * The newest tap's timer asks for a fresh read unless that tap failed
 * unconfirmed or a row settled it after its 15 s; older timers never do
 * (expiry refresh).
 *
 * How the oracle knows. The provider is simulated: each history is a row of
 * other people's reactions, the user's own one, and up to 16 events (tap,
 * provider applies, rejects or loses a request, an HTTP response carrying
 * the row after or before the change, an in-order or repeated socket frame,
 * a refetch read at any moment after it started, someone else reacting, 5 s
 * passing, the hook's timers firing late). `resolve` turns that into the
 * rows each response, frame and refetch carries and ends every history by
 * answering everything, firing every timer and refetching. The model reads
 * only those rows and taps. The driver runs the module the way the hook does
 * (`prepareReaction` to `runReaction`): it draws the tap, writes non-null
 * reconciled rows, applies a rollback, shows a failure toast unless the
 * failure was confirmed, and refetches when a timer's expiry says so. It
 * observes the visible reactions, the toast and the refetch after every
 * event.
 *
 * Limits. The driver replays the hook's glue rather than mounting the hook,
 * so a change to that glue is not seen. One message in one chat for one user
 * is simulated; scope keys are not. Rows are compared as the pills they draw
 * (identity, whether the key is custom, count, mine); their order and the
 * `emoji` text of a custom reaction are not compared. The module's
 * `console.debug` diagnostics are not observed (a unit test checks they
 * carry ids only), and a `null` return is treated like `undefined`, as
 * every caller does. The clock is passed explicitly, so the `Date.now()`
 * defaults are not exercised.
 *
 * Discord is different: a person holds several reactions and a tap toggles
 * one of them (backend `reactDesktopDiscordMessage`), so the surface begins
 * those taps in `toggle` mode. The optimistic row on Discord is its own law
 * (optimistic row on Discord, DITTO-3892); the protocol laws model one
 * reaction per person only.
 *
 * Before DITTO-3893, any row showing a tap's choice confirmed it, whichever
 * request produced it: after add, clear, add, a frame from the first add
 * confirmed the third, so when the provider rejected the third no failure
 * was shown and the reaction stayed drawn for up to 15 s. The rejection
 * reported law is the one that caught it.
 */
import fc from "fast-check"
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type { Observation, Verdict } from "@tanstack/oracles"
import type { ConnectorMessage, ConnectorReaction } from "@/api/connectors"
import {
  beginConnectorReactionIntent,
  CONNECTOR_REACTION_INTENT_TTL_MS,
  type ConnectorReactionMode,
  expireConnectorReactionIntent,
  failConnectorReactionIntent,
  reconcileConnectorReactionMessage,
  resetConnectorReactionReconciliationForTests,
} from "./connectorReactionReconciliation"

const SCOPE = {
  uid: "oracle-uid",
  sessionID: "external:telegram:oracle",
  messageID: "message-1",
}
const TICK_MS = 5_000

// Reaction keys a tap can send on a one-reaction chat (Telegram, Slack,
// GroupMe): plain emoji and GroupMe's typed keys. "" clears.
const KEYS = ["👍", "❤️", "🔥", "groupme:emoji:1:52", "groupme:emoji:2:7"]

// The provider's row: other people's counts and the keys the user holds.
interface ProviderState {
  others: Array<[string, number]>
  mine: string[]
}

// How the provider stores a key (backend chatconnect: GroupMe keys and
// Discord custom keys live in customEmojiId, plain emoji in emoji).
function stored(key: string, count: number, byMe: boolean): ConnectorReaction {
  if (key.startsWith("groupme:"))
    return { emoji: "", customEmojiId: key, count, byMe }
  const discord = /^discord:(?:a:)?([^:]+):/.exec(key)
  if (discord)
    return { emoji: `:${discord[1]}:`, customEmojiId: key, count, byMe }
  return { emoji: key, customEmojiId: "", count, byMe }
}

function rowOf(state: ProviderState): ConnectorReaction[] {
  const keys = [
    ...state.others.map(([key]) => key),
    ...state.mine.filter((key) => !state.others.some(([k]) => k === key)),
  ]
  return keys.map((key) => {
    const others = state.others.find(([k]) => k === key)?.[1] ?? 0
    const mine = state.mine.includes(key)
    return stored(key, others + (mine ? 1 : 0), mine)
  })
}

// One reaction per person: a key replaces the user's reaction, "" clears it.
const applySingle = (state: ProviderState, key: string): ProviderState => ({
  ...state,
  mine: key ? [key] : [],
})

// Discord (backend `reactDesktopDiscordMessage` and `applyDesktopReactionDelta`):
// a key toggles that one reaction and leaves the user's others; "" removes
// the first reaction the user holds, in the row's order.
const applyDiscord = (state: ProviderState, key: string): ProviderState => {
  const first = rowOf(state).find((r) => r.byMe)
  const target = key || (first ? first.customEmojiId || first.emoji : "")
  if (!target) return state
  return {
    ...state,
    mine: state.mine.includes(target)
      ? state.mine.filter((k) => k !== target)
      : [...state.mine, target],
  }
}

// Discord: plain emoji and custom keys, still and animated
// (`connectorReactionIdentity.ts:13`).
const DISCORD_KEYS = [
  "👍",
  "❤️",
  "discord:party:123456789012345678",
  "discord:a:wave:223456789012345678",
]

// What a reaction pill draws: identity, custom or text, count, mine.
type Pill = [
  identity: string,
  kind: "custom" | "text",
  count: number,
  mine: boolean,
]
const pills = (rows: readonly ConnectorReaction[]): Pill[] =>
  rows
    .filter((r) => r.count > 0)
    .map(
      (r): Pill => [
        r.customEmojiId || r.emoji,
        r.customEmojiId ? "custom" : "text",
        r.count,
        r.byMe,
      ]
    )
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
const ownOf = (visible: readonly Pill[]) =>
  visible.filter((p) => p[3]).map((p) => p[0])

// The user's own key in a row: the first reaction marked mine.
const ownKey = (rows: readonly ConnectorReaction[]) => {
  const own = rows.find((r) => r.byMe)
  return own ? own.customEmojiId || own.emoji : ""
}

const messageOf = (reactions: ConnectorReaction[]): ConnectorMessage => ({
  id: "row-1",
  messageId: SCOPE.messageID,
  clientActionId: "",
  senderId: "sender-1",
  senderName: "Sender",
  senderAvatarUrl: "",
  text: "",
  sentAt: "2026-12-12T00:00:00Z",
  editedAt: "",
  replyToMessageId: "",
  reactions,
  isFromSelf: false,
  attachments: [],
})

const attempt = <T>(read: () => T): T | { thrown: string } => {
  try {
    return read()
  } catch (error) {
    return { thrown: String(error) }
  }
}

// The module logs ids and ordering to console.debug on every call.
function quietly<T>(run: () => T): T {
  const debug = console.debug
  console.debug = () => {}
  try {
    return run()
  } finally {
    console.debug = debug
  }
}

// ---------------------------------------------------------------------------
// The optimistic row: one tap on a settled row.

interface TapHistory {
  others: Array<[number, number]>
  mine: number[]
  choice: number
}
interface TapPlan {
  start: ProviderState
  key: string
  mode: ConnectorReactionMode
  apply: (state: ProviderState, key: string) => ProviderState
}

const tapHistoryArb = (keys: readonly string[]): fc.Arbitrary<TapHistory> =>
  fc.record({
    others: fc.array(
      fc.tuple(
        fc.nat({ max: keys.length - 1 }),
        fc.integer({ min: 1, max: 3 })
      ),
      { maxLength: 3 }
    ),
    mine: fc.array(fc.nat({ max: keys.length - 1 }), { maxLength: 2 }),
    choice: fc.nat({ max: keys.length }),
  })

function othersOf(
  keys: readonly string[],
  others: Array<[number, number]>
): Array<[string, number]> {
  const out: Array<[string, number]> = []
  for (const [index, count] of others) {
    const key = keys[index]!
    if (!out.some(([k]) => k === key)) out.push([key, count])
  }
  return out
}

// One-reaction chats: at most one own reaction; choice keys.length clears.
function resolveSingleTap(history: TapHistory): TapPlan {
  return {
    start: {
      others: othersOf(KEYS, history.others),
      mine: history.mine.slice(0, 1).map((index) => KEYS[index]!),
    },
    key: KEYS[history.choice] ?? "",
    mode: "replace",
    apply: applySingle,
  }
}

// Discord: up to two own reactions; choice keys.length sends "" (a quick
// double tap on a reacted row, `ConnectorChatSurface.tsx` quick-react remove).
function resolveDiscordTap(history: TapHistory): TapPlan {
  return {
    start: {
      others: othersOf(DISCORD_KEYS, history.others),
      mine: [...new Set(history.mine.map((index) => DISCORD_KEYS[index]!))],
    },
    key: DISCORD_KEYS[history.choice] ?? "",
    mode: "toggle",
    apply: applyDiscord,
  }
}

const tapModel = (plan: TapPlan) =>
  pills(rowOf(plan.apply(plan.start, plan.key)))

function tapDriver(
  plan: TapPlan,
  observe: (checkpoint: string, value: unknown) => void
) {
  quietly(() => {
    resetConnectorReactionReconciliationForTests()
    try {
      const drawn = attempt(
        () =>
          beginConnectorReactionIntent(
            SCOPE,
            messageOf(rowOf(plan.start)),
            plan.key,
            "request-0",
            0,
            plan.mode
          ).message.reactions
      )
      observe("tap", Array.isArray(drawn) ? pills(drawn) : drawn)
    } finally {
      resetConnectorReactionReconciliationForTests()
    }
  })
}

function tapCheck(
  _plan: TapPlan,
  trace: ReadonlyArray<Observation>,
  expected: Pill[]
): Verdict {
  const seen = trace.find((o) => o.checkpoint === "tap")?.value
  return (
    differs("tap", "optimistic row", seen ?? "no observation", expected) ?? pass
  )
}

const TAP_STATES = {
  replaces: "a tap replaces the user's own reaction",
  clears: "a tap clears the user's own reaction",
  joins: "a tap joins a reaction other people already gave",
  fresh: "a tap adds a reaction nobody gave",
  custom: "a tap sends a custom key",
} as const

function tapReached(plan: TapPlan): string[] {
  const states: string[] = []
  const others = plan.start.others.some(([k]) => k === plan.key)
  if (!plan.key) {
    if (plan.start.mine.length > 0) states.push(TAP_STATES.clears)
    return states
  }
  if (plan.start.mine.length > 0 && !plan.start.mine.includes(plan.key))
    states.push(TAP_STATES.replaces)
  states.push(others ? TAP_STATES.joins : TAP_STATES.fresh)
  if (plan.key.includes(":")) states.push(TAP_STATES.custom)
  return states
}

const tapConstructed = {
  replaces: {
    name: TAP_STATES.replaces,
    enters: [TAP_STATES.replaces],
    build: (): TapHistory => ({ others: [[0, 2]], mine: [0], choice: 1 }),
  },
  clears: {
    name: TAP_STATES.clears,
    enters: [TAP_STATES.clears],
    build: (): TapHistory => ({
      others: [[1, 1]],
      mine: [1],
      choice: KEYS.length,
    }),
  },
  joins: {
    name: TAP_STATES.joins,
    enters: [TAP_STATES.joins, TAP_STATES.custom],
    build: (): TapHistory => ({ others: [[3, 2]], mine: [], choice: 3 }),
  },
}

oracleProperty({
  id: "connector-reactions.optimistic-row",
  law: {
    statement:
      "On a chat where each person holds one reaction, for every row and every tap, the row drawn the moment the tap lands draws the same pills as the row the provider holds once it applies that tap: the chosen key as the user's own (or none for a clear), the user's previous reaction given back, other people's counts unchanged, and a GroupMe key stored as a custom key.",
    authority:
      "src/lib/connectorReactionReconciliation.ts optimisticConnectorReactions (the optimistic row) and beginConnectorReactionIntent (applies it); src/lib/connectorReactionIdentity.ts:33 (custom identity must survive canonical acknowledgements and optimistic rows); .agents/skills/connector-reaction-reconciliation/SKILL.md (apply the newest intent optimistically). The provider's storage is backend pkg/services/chatconnect (custom keys in customEmojiId).",
    limits:
      "One reaction per person: Discord's toggle and several reactions per person are not generated here. Pills are compared, not the order of reactions or the emoji text of a custom key.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#optimisticConnectorReactions",
    "src/lib/connectorReactionReconciliation.ts#beginConnectorReactionIntent",
  ],
  histories: {
    arbitrary: tapHistoryArb(KEYS),
    runs: 200,
    fixedSeeds: [20261212],
    states: [
      TAP_STATES.replaces,
      TAP_STATES.clears,
      TAP_STATES.joins,
      TAP_STATES.custom,
    ],
    measured: [TAP_STATES.fresh],
    constructed: [
      tapConstructed.replaces,
      tapConstructed.clears,
      tapConstructed.joins,
    ],
  },
  resolve: resolveSingleTap,
  model: tapModel,
  reached: tapReached,
  driver: tapDriver,
  check: tapCheck,
  calibrations: [
    {
      name: "the previous reaction is not given back",
      law: "optimistic row",
      history: { constructed: TAP_STATES.replaces },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "tap"
            ? {
                ...o,
                value: (o.value as Pill[]).map((p) =>
                  p[0] === "👍" ? [p[0], p[1], p[2] + 1, true] : p
                ),
              }
            : o
        ),
    },
  ],
})

// The optimistic row on Discord, where a person holds several reactions.

const DISCORD_TAP_STATES = {
  removes: "a tap removes one of the user's reactions",
  addsBeside: "a tap adds a reaction beside the user's own",
  removesFirst: "an empty tap removes the user's first reaction",
  joins: "a tap joins a reaction other people already gave",
  fresh: "a tap adds a reaction nobody gave",
  custom: "a tap sends a Discord custom key",
} as const

function discordTapReached(plan: TapPlan): string[] {
  const states: string[] = []
  if (!plan.key) {
    if (plan.start.mine.length > 0) states.push(DISCORD_TAP_STATES.removesFirst)
    return states
  }
  if (plan.start.mine.includes(plan.key)) {
    states.push(DISCORD_TAP_STATES.removes)
  } else {
    if (plan.start.mine.length > 0) states.push(DISCORD_TAP_STATES.addsBeside)
    states.push(
      plan.start.others.some(([k]) => k === plan.key)
        ? DISCORD_TAP_STATES.joins
        : DISCORD_TAP_STATES.fresh
    )
  }
  if (plan.key.startsWith("discord:")) states.push(DISCORD_TAP_STATES.custom)
  return states
}

oracleProperty({
  id: "connector-reactions.optimistic-row-discord",
  law: {
    statement:
      "On Discord, for every row and every tap, the row drawn the moment the tap lands draws the same pills as the row the provider holds once it applies that tap: the tapped key toggled as the user's own (an empty tap removes the user's first reaction), the user's other reactions kept, other people's counts unchanged, and a Discord custom key stored as a custom key.",
    authority:
      "src/components/shell/ConnectorChatSurface.tsx connectorReactionMode (on Discord a pill sends its key both ways, never a clear); backend pkg/services/chatconnect/desktop_remote.go reactDesktopDiscordMessage and applyDesktopReactionDelta (a key toggles that reaction and leaves the others, an empty key removes the first one the user holds, custom keys are stored in customEmojiId); src/lib/connectorReactionIdentity.ts:13 and :33. DITTO-3892.",
    limits:
      "Pills are compared, not the order of reactions or the emoji text of a custom key. A custom key is matched by its full text; the backend also matches two spellings of one Discord emoji id.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#optimisticConnectorReactions",
    "src/lib/connectorReactionReconciliation.ts#beginConnectorReactionIntent",
  ],
  histories: {
    arbitrary: tapHistoryArb(DISCORD_KEYS),
    runs: 200,
    fixedSeeds: [20261212],
    states: [
      DISCORD_TAP_STATES.removes,
      DISCORD_TAP_STATES.addsBeside,
      DISCORD_TAP_STATES.removesFirst,
      DISCORD_TAP_STATES.custom,
    ],
    measured: [DISCORD_TAP_STATES.joins, DISCORD_TAP_STATES.fresh],
    constructed: [
      {
        name: "removing your own custom reaction",
        enters: [DISCORD_TAP_STATES.removes, DISCORD_TAP_STATES.custom],
        build: (): TapHistory => ({ others: [], mine: [2], choice: 2 }),
      },
      {
        name: "a second reaction",
        enters: [DISCORD_TAP_STATES.addsBeside],
        build: (): TapHistory => ({ others: [], mine: [0], choice: 1 }),
      },
      {
        name: "an empty tap with two reactions",
        enters: [DISCORD_TAP_STATES.removesFirst],
        build: (): TapHistory => ({
          others: [[0, 1]],
          mine: [1, 0],
          choice: DISCORD_KEYS.length,
        }),
      },
    ],
  },
  resolve: resolveDiscordTap,
  model: tapModel,
  reached: discordTapReached,
  driver: tapDriver,
  check: tapCheck,
  calibrations: [
    {
      name: "a second reaction hides the first",
      law: "optimistic row",
      history: { constructed: "a second reaction" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "tap"
            ? { ...o, value: (o.value as Pill[]).filter((p) => p[0] !== "👍") }
            : o
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// The protocol: taps, provider, responses, frames, refetches and time.

type EventKind =
  | "tap"
  | "apply"
  | "http"
  | "socket"
  | "socketAgain"
  | "refetchStart"
  | "refetchArrive"
  | "tick"
  | "timer"
  | "other"
interface Event {
  kind: EventKind
  a: number
  b: number
}
interface History {
  others: Array<[number, number]>
  mine: number
  events: Event[]
}

// How the provider answers a request: applied with the row after it in the
// HTTP response, applied with the row before it (a delayed pre-mutation
// read), rejected, or applied with the response lost.
const OUTCOMES = ["fresh", "fresh", "stale", "rejected", "lost"] as const
type Outcome = (typeof OUTCOMES)[number]

const eventArb: fc.Arbitrary<Event> = fc.record({
  kind: fc.oneof(
    { arbitrary: fc.constant<EventKind>("tap"), weight: 4 },
    { arbitrary: fc.constant<EventKind>("apply"), weight: 3 },
    { arbitrary: fc.constant<EventKind>("http"), weight: 3 },
    { arbitrary: fc.constant<EventKind>("socket"), weight: 2 },
    { arbitrary: fc.constant<EventKind>("socketAgain"), weight: 1 },
    { arbitrary: fc.constant<EventKind>("refetchStart"), weight: 1 },
    { arbitrary: fc.constant<EventKind>("refetchArrive"), weight: 2 },
    { arbitrary: fc.constant<EventKind>("tick"), weight: 2 },
    { arbitrary: fc.constant<EventKind>("timer"), weight: 1 },
    { arbitrary: fc.constant<EventKind>("other"), weight: 2 }
  ),
  a: fc.nat({ max: 7 }),
  b: fc.nat({ max: 4 }),
})

const historyArb: fc.Arbitrary<History> = fc.record({
  others: fc.array(
    fc.tuple(fc.nat({ max: KEYS.length - 1 }), fc.integer({ min: 1, max: 2 })),
    { maxLength: 2 }
  ),
  mine: fc.integer({ min: -1, max: KEYS.length - 1 }),
  events: fc.array(eventArb, { maxLength: 16 }),
})

type Step =
  | { kind: "tap"; request: number; key: string }
  | {
      kind: "http"
      request: number
      outcome: Outcome
      row: ConnectorReaction[] | null
      /** The user's own key at the provider when this response arrives. */
      holds: string
    }
  | { kind: "socket"; row: ConnectorReaction[]; again: boolean }
  | {
      kind: "refetch"
      row: ConnectorReaction[]
      startedBeforeTap: number
      last: boolean
    }
  | { kind: "tick"; clock: number }
  | { kind: "timer"; due: number[] }
interface Plan {
  start: ConnectorReaction[]
  final: ConnectorReaction[]
  steps: Step[]
}

function resolve(history: History): Plan {
  let state: ProviderState = {
    others: othersOf(KEYS, history.others),
    mine: history.mine >= 0 ? [KEYS[history.mine]!] : [],
  }
  const versions = [rowOf(state)]
  const requests: Array<{
    key: string
    outcome?: Outcome
    http?: ConnectorReaction[] | null
  }> = []
  const awaiting: number[] = []
  const frames: ConnectorReaction[][] = []
  const timers: Array<{ request: number; due: number; fired: boolean }> = []
  const steps: Step[] = []
  let handled = 0
  let delivered = 0
  let clock = 0
  let refetch: { from: number; taps: number } | null = null

  const startRefetch = () => {
    refetch = { from: versions.length - 1, taps: requests.length }
  }
  const handle = (outcome: Outcome) => {
    const request = requests[handled]!
    const before = versions.at(-1)!
    request.outcome = outcome
    if (outcome !== "rejected") {
      state = applySingle(state, request.key)
      const after = rowOf(state)
      versions.push(after)
      frames.push(after)
      request.http =
        outcome === "fresh" ? after : outcome === "stale" ? before : null
    } else request.http = null
    awaiting.push(handled)
    handled++
  }
  const answer = (index: number) => {
    const [request] = awaiting.splice(index, 1)
    const r = requests[request!]!
    steps.push({
      kind: "http",
      request: request!,
      outcome: r.outcome!,
      row: r.http ?? null,
      holds: ownKey(versions.at(-1)!),
    })
    // The hook invalidates the query after a failure (useConnectorMessages.tsx failReaction).
    if (!r.http) startRefetch()
  }
  const arrive = (pick: number, last = false) => {
    if (!refetch) return
    const { from, taps } = refetch
    const version = last
      ? versions.length - 1
      : from + (pick % (versions.length - from))
    steps.push({
      kind: "refetch",
      row: versions[version]!,
      startedBeforeTap: requests.length - taps,
      last,
    })
    refetch = null
  }
  const tick = () => {
    clock += TICK_MS
    steps.push({ kind: "tick", clock })
  }
  // The hook's 15 s timers run late, never early: rows can arrive after a
  // tap's 15 s and before its timer fires.
  const fireTimers = () => {
    const due = timers.filter((t) => !t.fired && t.due <= clock)
    if (due.length === 0) return
    for (const t of due) t.fired = true
    steps.push({ kind: "timer", due: due.map((t) => t.request) })
    // The newest tap's timer invalidates the query (useConnectorMessages.tsx prepareReaction).
    if (due.some((t) => t.request === requests.length - 1)) startRefetch()
  }

  for (const event of history.events) {
    switch (event.kind) {
      case "tap": {
        const key = KEYS[event.a % (KEYS.length + 1)] ?? ""
        requests.push({ key })
        timers.push({
          request: requests.length - 1,
          due: clock + CONNECTOR_REACTION_INTENT_TTL_MS,
          fired: false,
        })
        steps.push({ kind: "tap", request: requests.length - 1, key })
        break
      }
      case "apply":
        if (handled < requests.length)
          handle(OUTCOMES[event.b % OUTCOMES.length]!)
        break
      case "http":
        if (awaiting.length > 0) answer(event.a % awaiting.length)
        break
      case "socket":
        if (delivered < frames.length)
          steps.push({
            kind: "socket",
            row: frames[delivered++]!,
            again: false,
          })
        break
      case "socketAgain":
        // A duplicate stale frame: any frame already delivered.
        if (delivered > 0)
          steps.push({
            kind: "socket",
            row: frames[event.a % delivered]!,
            again: true,
          })
        break
      case "refetchStart":
        startRefetch()
        break
      case "refetchArrive":
        arrive(event.a)
        break
      case "tick":
        tick()
        break
      case "timer":
        fireTimers()
        break
      case "other": {
        // Someone else adds or removes a reaction at the provider.
        const key = KEYS[event.a % KEYS.length]!
        const count = state.others.find(([k]) => k === key)?.[1] ?? 0
        const next = event.b % 2 === 0 ? count + 1 : count - 1
        if (next < 0) break
        state = {
          ...state,
          others: [
            ...state.others.filter(([k]) => k !== key),
            ...(next > 0 ? [[key, next] as [string, number]] : []),
          ],
        }
        versions.push(rowOf(state))
        frames.push(rowOf(state))
        break
      }
    }
  }
  // Settle: every request handled and answered, every frame delivered,
  // every timer fired, then a fresh refetch.
  while (handled < requests.length) handle("fresh")
  while (awaiting.length > 0) answer(0)
  while (delivered < frames.length)
    steps.push({ kind: "socket", row: frames[delivered++]!, again: false })
  while (timers.some((t) => !t.fired && t.due > clock)) tick()
  fireTimers()
  arrive(0)
  startRefetch()
  arrive(0, true)
  return { start: versions[0]!, final: versions.at(-1)!, steps }
}

// The model: what each law owes at each step, from the plan alone.
interface Owed {
  /** The newest tap is live: the user's own reaction must be this. */
  live: string | null
  /** A row arrived while the tap is live: it must be drawn as this. */
  projected: Pill[] | null
  /** Rollback: the row must equal the row seen at this checkpoint. */
  sameAs: string | null
  /** Stale responses: the row must not change from this checkpoint. */
  unchanged: string | null
  /** Stale responses: the row must be this row, as it came. */
  asCame: Pill[] | null
  /** A failure toast must be shown. */
  toast: boolean
  /** The settled row. */
  settled: Pill[] | null
  /** Expiry refresh: the taps whose timer must ask for a fresh read. */
  refresh: number[] | null
}

// A row as the provider would hold it with `key` as the user's reaction:
// other people's counts as the row says, the user's own replaced.
function projectThrough(
  rows: readonly ConnectorReaction[],
  key: string
): ConnectorReaction[] {
  const others: Array<[string, number]> = []
  for (const r of rows) {
    const count = r.count - (r.byMe ? 1 : 0)
    if (count > 0) others.push([r.customEmojiId || r.emoji, count])
  }
  return rowOf({ others, mine: key ? [key] : [] })
}

const checkpointBefore = (index: number) =>
  index === 0 ? "start" : `step ${index - 1}`

// Whether a row other than a tap's own HTTP response can prove the provider
// applied that tap. On a one-reaction provider the user's own key in any row
// is the starting one or the key of a request the provider applied, so a row
// showing the tap's key proves it only when no earlier tap asked for that key
// and the user did not start with it (DITTO-3893).
function confirmableTaps(plan: Plan): boolean[] {
  const asked = new Set([ownKey(plan.start)])
  const confirmable: boolean[] = []
  for (const step of plan.steps) {
    if (step.kind !== "tap") continue
    confirmable[step.request] = !asked.has(step.key)
    asked.add(step.key)
  }
  return confirmable
}

function model(plan: Plan): Owed[] {
  const confirmable = confirmableTaps(plan)
  let newest = -1
  let key = ""
  // `live`: the newest tap's choice while it must show; `gone`: no tap
  // projects rows any more (its 15 s passed, or it failed unconfirmed).
  let live: string | null = null
  let gone = true
  let liveUntil = 0
  let acknowledged = false
  let clock = 0
  // For the expiry refresh: whether the newest tap failed unconfirmed, and
  // whether a frame or refetch arrived after its 15 s, before its timer.
  let failedUnconfirmed = false
  let lateRow = false
  let timerFired = false
  const tapAt: string[] = []
  return plan.steps.map((step, index) => {
    const owed: Owed = {
      live: null,
      projected: null,
      sameAs: null,
      unchanged: null,
      asCame: null,
      toast: false,
      settled: null,
      refresh: null,
    }
    // A row confirms the newest tap when it shows the tap's key and is the
    // tap's own response, or could only have come from the tap.
    const sees = (rows: readonly ConnectorReaction[], response: boolean) => {
      if (gone) return
      if (ownKey(rows) === key && (response || confirmable[newest]))
        acknowledged = true
      if (live !== null) owed.projected = pills(projectThrough(rows, key))
    }
    switch (step.kind) {
      case "tap":
        newest = step.request
        key = step.key
        live = step.key
        gone = false
        liveUntil = clock + CONNECTOR_REACTION_INTENT_TTL_MS
        acknowledged = false
        failedUnconfirmed = false
        lateRow = false
        timerFired = false
        tapAt[step.request] = checkpointBefore(index)
        break
      case "http":
        if (step.row) {
          if (step.request === newest && !gone) sees(step.row, true)
          else owed.unchanged = checkpointBefore(index)
        } else if (step.request !== newest) {
          owed.sameAs = checkpointBefore(index)
        } else if (clock < liveUntil) {
          // A confirmed tap stays through its failure until its 15 s.
          if (!acknowledged) {
            owed.sameAs = tapAt[step.request]!
            live = null
            gone = true
            failedUnconfirmed = true
          }
          if (step.outcome === "rejected" && step.holds !== key)
            owed.toast = true
        }
        break
      case "socket":
      case "refetch":
        if (gone) owed.asCame = pills(step.row)
        else sees(step.row, false)
        if (newest >= 0 && clock >= liveUntil && !timerFired) lateRow = true
        break
      case "tick":
        clock = step.clock
        if (clock >= liveUntil) {
          live = null
          gone = true
        }
        break
      case "timer":
        if (!step.due.includes(newest)) owed.refresh = []
        else {
          timerFired = true
          // After a late frame or refetch, whether to read again is not decided.
          if (!lateRow) owed.refresh = failedUnconfirmed ? [] : [newest]
        }
        break
    }
    owed.live = live
    if (step.kind === "refetch" && step.last) owed.settled = pills(plan.final)
    return owed
  })
}

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
) {
  quietly(() => {
    resetConnectorReactionReconciliationForTests()
    let row = messageOf(plan.start)
    let clock = 0
    const sequences: number[] = []
    try {
      observe("start", {
        error: null,
        visible: pills(row.reactions),
        toast: false,
        refreshed: [],
      })
      plan.steps.forEach((step, index) => {
        let toast = false
        let refreshed: number[] = []
        const error = attempt(() => {
          switch (step.kind) {
            case "tap": {
              const drawn = beginConnectorReactionIntent(
                SCOPE,
                row,
                step.key,
                `request-${step.request}`,
                clock
              )
              row = drawn.message
              sequences[step.request] = drawn.sequence
              break
            }
            case "http":
              if (step.row) {
                const reconciled = reconcileConnectorReactionMessage(
                  SCOPE,
                  messageOf(step.row),
                  "http",
                  sequences[step.request],
                  clock
                )
                if (reconciled)
                  row = { ...row, reactions: reconciled.reactions }
              } else {
                const failure = failConnectorReactionIntent(
                  SCOPE,
                  sequences[step.request]!,
                  clock
                )
                if (failure?.rollback)
                  row = { ...row, reactions: failure.rollback }
                toast = !failure?.acknowledged
              }
              break
            case "socket": {
              const reconciled = reconcileConnectorReactionMessage(
                SCOPE,
                messageOf(step.row),
                "socket",
                undefined,
                clock
              )
              if (reconciled) row = { ...row, reactions: reconciled.reactions }
              break
            }
            case "refetch": {
              const fetched = messageOf(step.row)
              const reconciled =
                reconcileConnectorReactionMessage(
                  SCOPE,
                  fetched,
                  "refetch",
                  undefined,
                  clock
                ) ?? fetched
              row = { ...row, reactions: reconciled.reactions }
              break
            }
            case "tick":
              clock = step.clock
              break
            case "timer":
              // The hook refetches when the timer's expiry returns true
              // (useConnectorMessages.tsx prepareReaction).
              refreshed = step.due.filter((request) =>
                expireConnectorReactionIntent(SCOPE, sequences[request]!, clock)
              )
              break
          }
          return null
        })
        observe(`step ${index}`, {
          error,
          visible: attempt(() => pills(row.reactions)),
          toast,
          refreshed,
        })
      })
    } finally {
      resetConnectorReactionReconciliationForTests()
    }
  })
}

interface Seen {
  error: unknown
  visible: Pill[] | { thrown: string }
  toast: boolean
  refreshed: number[]
}
const seenAt = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value as Seen | undefined

// The check: one law, read at every step.
const check =
  (
    law: string,
    owes: (
      owed: Owed,
      seen: Seen,
      trace: ReadonlyArray<Observation>
    ) => [unknown, unknown] | null
  ) =>
  (
    _plan: Plan,
    trace: ReadonlyArray<Observation>,
    expected: Owed[]
  ): Verdict => {
    for (const [index, owed] of expected.entries()) {
      const checkpoint = `step ${index}`
      const seen = seenAt(trace, checkpoint)
      if (!seen)
        return (
          differs(checkpoint, law, "no observation", "an observation") ?? pass
        )
      const error = differs(checkpoint, law, seen.error, null)
      if (error) return error
      const pair = owes(owed, seen, trace)
      if (!pair) continue
      const verdict = differs(checkpoint, law, pair[0], pair[1])
      if (verdict) return verdict
    }
    return pass
  }

const newestChoice = check("newest choice", (owed, seen) =>
  owed.projected !== null
    ? [seen.visible, owed.projected]
    : owed.live === null
      ? null
      : [
          Array.isArray(seen.visible) ? ownOf(seen.visible) : seen.visible,
          owed.live ? [owed.live] : [],
        ]
)
const rollback = check("rollback", (owed, seen, trace) =>
  owed.sameAs === null
    ? null
    : [seen.visible, seenAt(trace, owed.sameAs)?.visible ?? "no observation"]
)
const staleResponses = check("stale responses", (owed, seen, trace) =>
  owed.unchanged !== null
    ? [seen.visible, seenAt(trace, owed.unchanged)?.visible ?? "no observation"]
    : owed.asCame !== null
      ? [seen.visible, owed.asCame]
      : null
)
const expiryRefresh = check("expiry refresh", (owed, seen) =>
  owed.refresh === null ? null : [seen.refreshed, owed.refresh]
)
const settles = check("settles", (owed, seen) =>
  owed.settled === null ? null : [seen.visible, owed.settled]
)
const rejectionReported = check("rejection reported", (owed, seen) =>
  owed.toast ? [seen.toast, true] : null
)

// Reach: the orderings the laws depend on, read from the plan.
const STATES = {
  olderResponseLate: "an older tap's response arrives after a newer tap",
  staleRefetch: "a refetch started before the newest tap arrives",
  stalePreMutationResponse:
    "the newest tap's response carries the row before it",
  repeatedFrame: "a socket frame arrives twice",
  acknowledgedThenLost:
    "a row confirms the newest tap, then its response is lost",
  unconfirmedMatch:
    "a row shows the newest tap's choice, which an earlier request asked for",
  rejectedRollback: "the newest tap is rejected before any row shows it",
  olderFailure: "an older tap fails after a newer tap",
  expired: "the newest tap expires before its last row arrives",
  expiredBeforeTimer:
    "a row arrives after the newest tap's 15 s, before its timer fires",
  rapidToggle: "three taps before any response",
  othersReact: "someone else reacts while a tap is live",
  responseWhenNoTapLive: "an HTTP response arrives when no tap is live",
  refreshDue: "the newest tap's timer fires with nothing after its 15 s",
  olderTimer: "an older tap's timer fires",
} as const

function reached(plan: Plan): string[] {
  const states = new Set<string>()
  const owed = model(plan)
  const confirmable = confirmableTaps(plan)
  let newest = -1
  let taps = 0
  let answered = 0
  let acknowledged = false
  let expiredNewest = false
  let timerFired = false
  let tappedAt = 0
  let clock = 0
  const othersOfRow = (rows: readonly ConnectorReaction[]) =>
    JSON.stringify(pills(projectThrough(rows, "")))
  let lastOthers = othersOfRow(plan.start)
  const late = () => {
    if (expiredNewest && !timerFired) states.add(STATES.expiredBeforeTimer)
  }
  plan.steps.forEach((step, index) => {
    switch (step.kind) {
      case "tap":
        newest = step.request
        taps++
        acknowledged = false
        expiredNewest = false
        timerFired = false
        tappedAt = clock
        if (taps >= 3 && answered === 0) states.add(STATES.rapidToggle)
        break
      case "http":
        answered++
        if (step.row) late()
        if (step.row && owed[index]!.live === null)
          states.add(STATES.responseWhenNoTapLive)
        if (step.request < newest) {
          if (step.row) states.add(STATES.olderResponseLate)
          else states.add(STATES.olderFailure)
        }
        if (step.request === newest && step.row && step.outcome === "stale")
          states.add(STATES.stalePreMutationResponse)
        if (step.request === newest && !step.row) {
          if (step.outcome === "lost" && acknowledged)
            states.add(STATES.acknowledgedThenLost)
          if (step.outcome === "rejected" && owed[index]!.sameAs !== null)
            states.add(STATES.rejectedRollback)
        }
        if (
          step.request === newest &&
          step.row &&
          ownKey(step.row) === owed[index]?.live
        )
          acknowledged = true
        break
      case "socket":
        late()
        if (step.again) states.add(STATES.repeatedFrame)
        if (othersOfRow(step.row) !== lastOthers) {
          lastOthers = othersOfRow(step.row)
          if (owed[index]!.live !== null) states.add(STATES.othersReact)
        }
        if (
          owed[index]!.live !== null &&
          ownKey(step.row) === owed[index]!.live
        ) {
          if (confirmable[newest]) acknowledged = true
          else states.add(STATES.unconfirmedMatch)
        }
        break
      case "refetch":
        if (step.startedBeforeTap > 0 && owed[index]!.live !== null)
          states.add(STATES.staleRefetch)
        if (expiredNewest && !step.last) states.add(STATES.expired)
        late()
        if (
          owed[index]!.live !== null &&
          ownKey(step.row) === owed[index]!.live
        ) {
          if (confirmable[newest]) acknowledged = true
          else states.add(STATES.unconfirmedMatch)
        }
        break
      case "tick":
        clock = step.clock
        if (newest >= 0 && clock >= tappedAt + CONNECTOR_REACTION_INTENT_TTL_MS)
          expiredNewest = true
        break
      case "timer":
        if (step.due.includes(newest)) timerFired = true
        if ((owed[index]!.refresh ?? []).length > 0)
          states.add(STATES.refreshDue)
        if (step.due.some((request) => request !== newest))
          states.add(STATES.olderTimer)
        break
    }
  })
  return [...states]
}

// Constructed histories: each reaches its states on every run.
const ev = (kind: EventKind, a = 0, b = 0): Event => ({ kind, a, b })
const constructed = {
  outOfOrder: {
    name: STATES.olderResponseLate,
    enters: [STATES.olderResponseLate],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("tap", 1),
        ev("apply", 0, 0),
        ev("apply", 0, 0),
        ev("http", 1),
        ev("http", 0),
      ],
    }),
  },
  staleReads: {
    name: "stale reads while a tap is live",
    enters: [
      STATES.staleRefetch,
      STATES.stalePreMutationResponse,
      STATES.repeatedFrame,
    ],
    build: (): History => ({
      others: [[0, 1]],
      mine: -1,
      events: [
        ev("tap", 1),
        ev("apply", 0, 0),
        ev("socket"),
        ev("refetchStart"),
        ev("tap", 0),
        ev("refetchArrive", 0),
        ev("apply", 0, 2),
        ev("http", 1),
        ev("socketAgain"),
      ],
    }),
  },
  acknowledgedThenLost: {
    name: STATES.acknowledgedThenLost,
    enters: [STATES.acknowledgedThenLost],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("other", 1, 0),
        ev("apply", 0, 4),
        ev("socket"),
        ev("socket"),
        ev("http", 0),
        ev("socketAgain", 0),
        ev("refetchArrive", 0),
      ],
    }),
  },
  rejected: {
    name: "a rejected newest tap and an older failure",
    enters: [STATES.rejectedRollback, STATES.olderFailure],
    build: (): History => ({
      others: [],
      mine: 2,
      events: [
        ev("tap", 0),
        ev("tap", 1),
        ev("apply", 0, 3),
        ev("apply", 0, 3),
        ev("http", 1),
        ev("http", 0),
      ],
    }),
  },
  expired: {
    name: STATES.expired,
    enters: [STATES.expired, STATES.expiredBeforeTimer],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("refetchStart"),
        ev("apply", 0, 2),
        ev("tick"),
        ev("tick"),
        ev("tick"),
        ev("http", 0),
        ev("refetchArrive", 0),
        ev("timer"),
      ],
    }),
  },
  lateOlderResponse: {
    name: STATES.responseWhenNoTapLive,
    enters: [STATES.responseWhenNoTapLive],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("apply", 0, 2),
        ev("tick"),
        ev("tick"),
        ev("tick"),
        ev("timer"),
        ev("http", 0),
      ],
    }),
  },
  expiryRefresh: {
    name: "timers for a failed tap and a confirmed tap",
    enters: [STATES.refreshDue, STATES.olderTimer],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("apply", 0, 3),
        ev("http", 0),
        ev("tap", 1),
        ev("apply", 0, 4),
        ev("socket"),
        ev("http", 0),
        ev("tick"),
        ev("tick"),
        ev("tick"),
        ev("timer"),
      ],
    }),
  },
  lateFrames: {
    name: "socket frames after a tap's 15 s, before its timer",
    enters: [STATES.expiredBeforeTimer],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("other", 1, 0),
        ev("apply", 0, 0),
        ev("tick"),
        ev("tick"),
        ev("tick"),
        ev("socket"),
        ev("socket"),
        ev("timer"),
        ev("http", 0),
      ],
    }),
  },
  othersReact: {
    name: STATES.othersReact,
    enters: [STATES.othersReact],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("other", 1, 0),
        ev("socket"),
        ev("refetchStart"),
        ev("other", 2, 0),
        ev("apply", 0, 0),
        ev("http", 0),
        ev("socket"),
        ev("socket"),
        ev("refetchArrive", 0),
      ],
    }),
  },
  rapidToggle: {
    name: STATES.rapidToggle,
    enters: [STATES.rapidToggle, STATES.unconfirmedMatch],
    build: (): History => ({
      others: [],
      mine: -1,
      events: [
        ev("tap", 0),
        ev("tap", KEYS.length),
        ev("tap", 0),
        ev("apply", 0, 0),
        ev("socket"),
        ev("apply", 0, 0),
        ev("socket"),
        ev("apply", 0, 3),
        ev("http", 0),
        ev("http", 0),
        ev("http", 0),
      ],
    }),
  },
}

const ALL_STATES = Object.values(STATES)
const histories = (
  states: string[],
  built: Array<(typeof constructed)[keyof typeof constructed]>
) => ({
  arbitrary: historyArb,
  runs: 200,
  fixedSeeds: [20261212],
  states,
  measured: ALL_STATES.filter((state) => !states.includes(state)),
  constructed: built,
})

const corruptStep =
  (checkpoint: string, change: (seen: Seen) => Seen) =>
  (trace: ReadonlyArray<Observation>) =>
    trace.map((o) =>
      o.checkpoint === checkpoint ? { ...o, value: change(o.value as Seen) } : o
    )

oracleProperty({
  id: "connector-reactions.newest-choice",
  law: {
    statement:
      "For every ordering of responses, socket frames, repeated frames, stale refetches, other people's reactions and time, from the moment a tap lands until its 15 s pass, or until its own request fails before any row confirmed it, the reaction the user sees as theirs is that tap's choice (none for a clear), and a row that arrives in that time is drawn as it came apart from the user's own reaction. A row confirms the tap when it shows the tap's choice and is the tap's own HTTP response, or when no earlier tap asked for that choice and the user did not hold it when the tap landed.",
    authority:
      "src/lib/connectorReactionReconciliation.ts reconcileConnectorReactionMessage (an incoming row is projected through the newest intent; an out-of-order HTTP response must not touch the cache; a duplicate stale socket frame or refetch cannot undo the acknowledgement onscreen; only an unambiguous row or the tap's own response confirms it, DITTO-3893) and failConnectorReactionIntent (a confirmed intent is kept through an HTTP failure until the TTL); .agents/skills/connector-reaction-reconciliation/SKILL.md (keep the newest local reaction intent visible while provider-backed projections converge; none is automatically newer because of its transport; begin add, matching socket acknowledgement, HTTP transport failure, stale refetch, stale socket keeps the add visible).",
    limits:
      "One reaction per person (Telegram, Slack, GroupMe as the module models them). The hook's glue is replayed, not mounted. After an unconfirmed failure of the newest request, nothing is claimed by this law.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#beginConnectorReactionIntent",
    "src/lib/connectorReactionReconciliation.ts#reconcileConnectorReactionMessage",
    "src/lib/connectorReactionReconciliation.ts#expireConnectorReactionIntent",
  ],
  histories: histories(
    [
      STATES.olderResponseLate,
      STATES.staleRefetch,
      STATES.stalePreMutationResponse,
      STATES.repeatedFrame,
      STATES.acknowledgedThenLost,
      STATES.rapidToggle,
      STATES.unconfirmedMatch,
      STATES.othersReact,
    ],
    [
      constructed.outOfOrder,
      constructed.staleReads,
      constructed.acknowledgedThenLost,
      constructed.rapidToggle,
      constructed.othersReact,
    ]
  ),
  resolve,
  model,
  reached,
  driver,
  check: newestChoice,
  calibrations: [
    {
      name: "an older tap's late response shows its choice",
      law: "newest choice",
      history: { constructed: STATES.olderResponseLate },
      corrupt: corruptStep("step 3", (seen) => ({
        ...seen,
        visible: [["👍", "text", 1, true]],
      })),
    },
  ],
})

oracleProperty({
  id: "connector-reactions.rollback",
  law: {
    statement:
      "When the newest tap's request fails before any row confirmed it, the reactions go back to what they were just before that tap; when an older tap's request fails, the reactions do not change.",
    authority:
      "src/lib/connectorReactionReconciliation.ts failConnectorReactionIntent (rolls back the unconfirmed newest intent to its previous reactions and ignores any other sequence); .agents/skills/connector-reaction-reconciliation/SKILL.md (on an unacknowledged failure of the newest intent, clear it and roll back to its captured previous state; do not let an older failed mutation roll back a newer intent).",
    limits:
      "One reaction per person. A row other than the tap's own response confirms it only when no earlier tap asked for the same choice and the user did not hold it when the tap landed (the newest choice law states this rule).",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#beginConnectorReactionIntent",
    "src/lib/connectorReactionReconciliation.ts#failConnectorReactionIntent",
  ],
  histories: histories(
    [STATES.rejectedRollback, STATES.olderFailure, STATES.acknowledgedThenLost],
    [constructed.rejected, constructed.acknowledgedThenLost]
  ),
  resolve,
  model,
  reached,
  driver,
  check: rollback,
  calibrations: [
    {
      name: "a rejected tap keeps its choice",
      law: "rollback",
      history: { constructed: constructed.rejected.name },
      corrupt: corruptStep("step 2", (seen) => ({
        ...seen,
        visible: [["❤️", "text", 1, true]],
      })),
    },
  ],
})

oracleProperty({
  id: "connector-reactions.stale-responses",
  law: {
    statement:
      "An HTTP response for any tap but the newest live one never changes the reactions; once no tap is live (the newest tap's 15 s have passed, or its request failed before any row confirmed it), socket frames and refetches are shown as they came.",
    authority:
      "src/lib/connectorReactionReconciliation.ts reconcileConnectorReactionMessage (an out-of-order HTTP response must not touch the cache; once an intent has expired or failed, its mutation response is never authoritative; only a fresh read or a socket frame may settle the canonical state; a delayed copy of the mutation response must not become the post-timeout authority); .agents/skills/connector-reaction-reconciliation/SKILL.md (ignore mutation responses older than the newest intent; do not promote the original delayed mutation response to post-expiry authority).",
    limits:
      "One reaction per person. An HTTP failure that arrives after a tap's 15 s and before its timer fires is not judged. Whether the expiry timer asks for a fresh read is not observed: every history refetches after the newest tap's timer. The hook's glue is replayed, not mounted.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#reconcileConnectorReactionMessage",
    "src/lib/connectorReactionReconciliation.ts#failConnectorReactionIntent",
    "src/lib/connectorReactionReconciliation.ts#expireConnectorReactionIntent",
  ],
  histories: histories(
    [
      STATES.olderResponseLate,
      STATES.expired,
      STATES.expiredBeforeTimer,
      STATES.rejectedRollback,
      STATES.olderFailure,
      STATES.responseWhenNoTapLive,
    ],
    [
      constructed.outOfOrder,
      constructed.expired,
      constructed.rejected,
      constructed.lateOlderResponse,
      constructed.lateFrames,
    ]
  ),
  resolve,
  model,
  reached,
  driver,
  check: staleResponses,
  calibrations: [
    {
      name: "a late refetch is still masked by the expired tap",
      law: "stale responses",
      history: { constructed: STATES.expired },
      corrupt: corruptStep("step 5", (seen) => ({
        ...seen,
        visible: [["👍", "text", 1, true]],
      })),
    },
  ],
})

oracleProperty({
  id: "connector-reactions.expiry-refresh",
  law: {
    statement:
      "When the newest tap's 15 s timer fires, a fresh read is requested if that tap did not fail before any row confirmed it and no socket frame or refetch arrived after its 15 s; an older tap's timer never requests one.",
    authority:
      "src/hooks/useConnectorMessages.tsx prepareReaction (the timer invalidates the query when expireConnectorReactionIntent returns true); src/lib/connectorReactionReconciliation.ts expireConnectorReactionIntent (expiry of the intent it was set for requests a refresh); .agents/skills/connector-reaction-reconciliation/SKILL.md (at expiry, remove the intent and request a fresh authoritative GET).",
    limits:
      "When a socket frame or refetch arrives after the 15 s and before the timer, whether a fresh read is still requested is not decided. One reaction per person. The hook's glue is replayed, not mounted.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#expireConnectorReactionIntent",
    "src/lib/connectorReactionReconciliation.ts#failConnectorReactionIntent",
  ],
  histories: histories(
    [STATES.refreshDue, STATES.olderTimer],
    [constructed.expiryRefresh]
  ),
  resolve,
  model,
  reached,
  driver,
  check: expiryRefresh,
  calibrations: [
    {
      name: "the confirmed tap's timer asks for nothing",
      law: "expiry refresh",
      history: { constructed: constructed.expiryRefresh.name },
      corrupt: (trace) => {
        const timer = trace.find(
          (o) => (o.value as Seen | undefined)?.refreshed?.length
        )
        return trace.map((o) =>
          o === timer
            ? { ...o, value: { ...(o.value as Seen), refreshed: [] } }
            : o
        )
      },
    },
  ],
})

oracleProperty({
  id: "connector-reactions.settles",
  law: {
    statement:
      "Once every request is answered, every socket frame delivered, every 15 s timer fired and a fresh refetch arrives, the reactions shown are the provider's.",
    authority:
      "src/lib/connectorReactionReconciliation.ts reconcileConnectorReactionMessage and expireConnectorReactionIntent (an expired intent stops masking canonical rows; the expiry requests a fresh read); .agents/skills/connector-reaction-reconciliation/SKILL.md (use a bounded TTL rather than an indefinite optimistic overlay; at expiry, remove the intent and request a fresh authoritative GET).",
    limits:
      "One reaction per person. The hook's glue is replayed, not mounted.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#reconcileConnectorReactionMessage",
    "src/lib/connectorReactionReconciliation.ts#expireConnectorReactionIntent",
  ],
  histories: histories(
    [
      STATES.expired,
      STATES.expiredBeforeTimer,
      STATES.acknowledgedThenLost,
      STATES.rapidToggle,
      STATES.unconfirmedMatch,
    ],
    [
      constructed.expired,
      constructed.acknowledgedThenLost,
      constructed.rapidToggle,
    ]
  ),
  resolve,
  model,
  reached,
  driver,
  check: settles,
  calibrations: [
    {
      name: "the overlay outlives its timer",
      law: "settles",
      history: { constructed: STATES.expired },
      corrupt: (trace) => {
        const last = trace.at(-1)!
        return [
          ...trace.slice(0, -1),
          { ...last, value: { ...(last.value as Seen), visible: [] } },
        ]
      },
    },
  ],
})

oracleProperty({
  id: "connector-reactions.rejection-reported",
  law: {
    statement:
      "When the provider rejects the newest tap's request and does not hold that tap's choice, the user is shown a failure.",
    authority:
      "src/hooks/useConnectorMessages.tsx failReaction (a failure toast unless the failure was confirmed); src/lib/connectorReactionReconciliation.ts failConnectorReactionIntent (only a confirmed intent survives an HTTP failure) and the confirmation rule of the newest choice law. DITTO-3893.",
    limits:
      "One reaction per person. A request the provider applied but whose response was lost may be reported either way. The toast is the hook's glue, replayed here, not mounted.",
  },
  owns: [
    "src/lib/connectorReactionReconciliation.ts#beginConnectorReactionIntent",
    "src/lib/connectorReactionReconciliation.ts#reconcileConnectorReactionMessage",
    "src/lib/connectorReactionReconciliation.ts#failConnectorReactionIntent",
  ],
  histories: histories(
    [
      STATES.rejectedRollback,
      STATES.olderFailure,
      STATES.rapidToggle,
      STATES.unconfirmedMatch,
    ],
    [constructed.rejected, constructed.rapidToggle]
  ),
  resolve,
  model,
  reached,
  driver,
  check: rejectionReported,
  calibrations: [
    {
      name: "a rejection is swallowed",
      law: "rejection reported",
      history: { constructed: constructed.rejected.name },
      corrupt: corruptStep("step 2", (seen) => ({ ...seen, toast: false })),
    },
  ],
})
