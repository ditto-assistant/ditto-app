/**
 * This oracle owns the row identity of a renamed chat turn: the key
 * `messageRenderKey` gives each id the row has had, the other ids
 * `messageRenderAliases` returns for it, and the renames
 * `onMessageRenderKeyLinked` listeners are told about. It owns
 * `rememberMessageRenderKey`, `messageRenderKey`, `messageRenderAliases` and
 * `onMessageRenderKeyLinked` in `src/lib/messageRenderKeys.ts`.
 *
 * ```ts
 * rememberMessageRenderKey("remote-turn-1", "sending-cm1")
 * rememberMessageRenderKey("pair-1", "remote-turn-1")
 * messageRenderKey("pair-1") // → "sending-cm1": the id the row was first drawn with
 * messageRenderAliases("pair-1") // → "remote-turn-1" and "sending-cm1", in any order
 * onMessageRenderKeyLinked(listener) // → listener("pair-1", "remote-turn-1") on every rename call until it unsubscribes
 * rememberMessageRenderKey("pair-1", "pair-1") // → nothing: renaming an id to itself is not a rename
 * ```
 *
 * Why would a finished turn be rebuilt? The feed keys a turn's row by
 * `memory:${messageRenderKey(id)}` (`chatTimeline.ts:84`), so a row drawn as
 * `sending-cm1` keeps its DOM, focus and selection through `remote-turn-1`
 * to `pair-1` only while every one of those ids answers `sending-cm1`. One
 * id that answers `remote-turn-1` instead gives the row a new key the moment
 * it takes that id, and Solid disposes and redraws the whole turn.
 *
 * The moving parts are the chain, the links and the listeners. A row's chain
 * is the ids it takes, in order. Each rename records one link, from an id to
 * the id before it; a cache updater can record the same link more than once,
 * and the links of one chain can arrive in any order, because they come from
 * different events (`pendingMessageDeletes.test.ts:285` records `pair` →
 * `remote` before `remote` → `sending`). Listeners are told of each rename.
 *
 * Laws. For every recorded set of links, each chain's recorded in chain
 * order, `messageRenderKey(id)` is the earliest id reachable from `id`
 * through recorded links: "the one it was first drawn with"
 * (`messageRenderKeys.ts:35`), and an id with no link answers itself (first
 * id). For every recorded set of links, in any order,
 * `messageRenderAliases(id)` is every other id joined to `id` by recorded
 * links, earlier and later: "every other id the row `id` has had, in either
 * direction" (`messageRenderKeys.ts:40-43`), however the links were ordered
 * (`:45-46`) (aliases). For every call `rememberMessageRenderKey(saved,
 * first)` with two different ids, each listener subscribed at that moment is
 * called once with `(saved, first)`, repeats included, and a listener that
 * unsubscribed is not; a call with one id twice renames nothing and tells no
 * one (`messageRenderKeys.ts:13-15`) (listeners).
 *
 * How the oracle knows. A history is up to three chains of one to four ids
 * (`sending-cm`, `remote-queue-`, `remote-turn-`, `pair-` stages, numbered by
 * row, plus one id that is never renamed) and up to twelve actions: record a
 * link, rename an id to itself, subscribe or unsubscribe a listener. The
 * model keeps the set of recorded links and the subscribed listeners and
 * computes each answer from them alone. After every action the driver reads
 * the key and the aliases of every id, and the calls each listener received
 * during that action; the check compares all three at every action, so a
 * wrong answer between renames is caught even when the last one is right.
 *
 * Limits. Empty ids are not generated: what an empty id means is not decided.
 * Two different first ids are never linked to one id, and no chain renames
 * back to an id it had: merging two rows is not decided here. The store keeps
 * 500 links and drops the oldest past that (`messageRenderKeys.ts:7,29-32`);
 * no history comes near it, and which link a long session may lose is not
 * decided. The order in which several listeners are told is not compared.
 * `messageRenderKey` reads one stored entry, written when its link was
 * recorded, so after an out-of-order recording it names an intermediate id
 * instead of the first id; the first-id law's histories record each chain's
 * links in chain order, and only the aliases and listener laws see links in
 * any order.
 */
import fc from "fast-check"
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type { Observation, Verdict } from "@tanstack/oracles"
import {
  messageRenderAliases,
  messageRenderKey,
  onMessageRenderKeyLinked,
  rememberMessageRenderKey,
  resetMessageRenderKeys,
} from "./messageRenderKeys"

// History grammar. Rows and positions are indexes that `resolve` reduces to
// a legal chain position, so every generated history is a legal plan and
// shrinks to one.
type ActionKind = "rename" | "self" | "subscribe" | "unsubscribe"
interface Action {
  kind: ActionKind
  row: number
  at: number
}
interface History {
  lengths: number[]
  actions: Action[]
}

const historyArb: fc.Arbitrary<History> = fc.record({
  lengths: fc.array(fc.integer({ min: 1, max: 4 }), {
    minLength: 1,
    maxLength: 3,
  }),
  actions: fc.array(
    fc.record({
      kind: fc.oneof(
        { arbitrary: fc.constant<ActionKind>("rename"), weight: 4 },
        { arbitrary: fc.constant<ActionKind>("self"), weight: 1 },
        { arbitrary: fc.constant<ActionKind>("subscribe"), weight: 1 },
        { arbitrary: fc.constant<ActionKind>("unsubscribe"), weight: 1 }
      ),
      row: fc.nat({ max: 2 }),
      at: fc.nat({ max: 3 }),
    }),
    { maxLength: 12 }
  ),
})

// The plan: concrete ids. A rename of link k records chain[k + 1] → chain[k].
type Step =
  | { kind: "rename"; row: number; link: number; saved: string; first: string }
  | { kind: "self"; id: string }
  | { kind: "subscribe" }
  | { kind: "unsubscribe"; which: number }
interface Plan {
  chains: string[][]
  ids: string[]
  steps: Step[]
}

const STAGES = ["sending-cm", "remote-queue-", "remote-turn-", "pair-"]
const UNRENAMED = "unrelated-1"
const chainOf = (row: number, length: number) =>
  STAGES.slice(STAGES.length - length).map((stage) => `${stage}${row}`)

function resolve(history: History): Plan {
  const chains = history.lengths.map((length, row) => chainOf(row, length))
  const steps: Step[] = []
  for (const action of history.actions) {
    const row = action.row % chains.length
    const chain = chains[row]!
    switch (action.kind) {
      case "rename": {
        // A one-id chain has no link to record.
        if (chain.length < 2) break
        const link = action.at % (chain.length - 1)
        steps.push({
          kind: "rename",
          row,
          link,
          saved: chain[link + 1]!,
          first: chain[link]!,
        })
        break
      }
      case "self":
        steps.push({ kind: "self", id: chain[action.at % chain.length]! })
        break
      case "subscribe":
        steps.push({ kind: "subscribe" })
        break
      case "unsubscribe":
        steps.push({ kind: "unsubscribe", which: action.at })
        break
    }
  }
  return { chains, ids: [...chains.flat(), UNRENAMED], steps }
}

/**
 * The first-id law's domain: the same plan with each chain's renames
 * reassigned, in place, to its links in chain order (repeats kept). A row's
 * rename positions and how often each link is recorded are unchanged.
 */
function resolveInChainOrder(history: History): Plan {
  const plan = resolve(history)
  const steps = [...plan.steps]
  plan.chains.forEach((chain, row) => {
    const at = steps.flatMap((step, index) =>
      step.kind === "rename" && step.row === row ? [index] : []
    )
    const links = at
      .map((index) => (steps[index] as { link: number }).link)
      .sort((a, b) => a - b)
    at.forEach((index, k) => {
      const link = links[k]!
      steps[index] = {
        kind: "rename",
        row,
        link,
        saved: chain[link + 1]!,
        first: chain[link]!,
      }
    })
  })
  return { ...plan, steps }
}

// The model: the recorded links of each chain, and the subscribed listeners.
// Every answer reads only those, never production.
type Call = [listener: number, saved: string, first: string]
interface Expected {
  keys: Array<[string, string]>
  aliases: Array<[string, string[]]>
  calls: Call[]
}

const byListener = (a: Call, b: Call) => a[0] - b[0]

function model(plan: Plan): Expected[] {
  const recorded = plan.chains.map(() => new Set<number>())
  let listening: number[] = []
  let nextListener = 0
  const where = (id: string) => {
    for (const [row, chain] of plan.chains.entries()) {
      const index = chain.indexOf(id)
      if (index >= 0) return { row, index, chain }
    }
    return undefined
  }
  // The ids joined to `id` through recorded links: [earliest, latest].
  const segment = (id: string) => {
    const at = where(id)
    if (!at) return [id]
    let lo = at.index
    while (lo > 0 && recorded[at.row]!.has(lo - 1)) lo--
    let hi = at.index
    while (hi < at.chain.length - 1 && recorded[at.row]!.has(hi)) hi++
    return at.chain.slice(lo, hi + 1)
  }
  return plan.steps.map((step) => {
    let calls: Call[] = []
    switch (step.kind) {
      case "rename":
        calls = listening.map((n): Call => [n, step.saved, step.first])
        recorded[step.row]!.add(step.link)
        break
      case "self":
        break
      case "subscribe":
        listening = [...listening, nextListener++]
        break
      case "unsubscribe":
        if (listening.length > 0) {
          const gone = step.which % listening.length
          listening = listening.filter((_, index) => index !== gone)
        }
        break
    }
    return {
      keys: plan.ids.map((id): [string, string] => [id, segment(id)[0]!]),
      aliases: plan.ids.map((id): [string, string[]] => [
        id,
        segment(id)
          .filter((other) => other !== id)
          .sort(),
      ]),
      calls: calls.sort(byListener),
    }
  })
}

// The driver: the real module, one checkpoint per action. A production error
// is recorded as an observation so the check can reject it.
const attempt = <T>(read: () => T): T | { thrown: string } => {
  try {
    return read()
  } catch (error) {
    return { thrown: String(error) }
  }
}

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
) {
  resetMessageRenderKeys()
  const subscribed: Array<{ n: number; off: () => void }> = []
  let calls: Call[] = []
  let nextListener = 0
  try {
    plan.steps.forEach((step, index) => {
      calls = []
      const error = attempt(() => {
        switch (step.kind) {
          case "rename":
            rememberMessageRenderKey(step.saved, step.first)
            break
          case "self":
            rememberMessageRenderKey(step.id, step.id)
            break
          case "subscribe": {
            const n = nextListener++
            const off = onMessageRenderKeyLinked((saved, first) => {
              calls.push([n, saved, first])
            })
            subscribed.push({ n, off })
            break
          }
          case "unsubscribe":
            if (subscribed.length > 0) {
              const [gone] = subscribed.splice(
                step.which % subscribed.length,
                1
              )
              gone!.off()
            }
            break
        }
        return null
      })
      observe(`action ${index}`, {
        error,
        keys: plan.ids.map((id) => [id, attempt(() => messageRenderKey(id))]),
        aliases: plan.ids.map((id) => [
          id,
          attempt(() => [...messageRenderAliases(id)].sort()),
        ]),
        calls: [...calls].sort(byListener),
      })
    })
  } finally {
    for (const { off } of subscribed) off()
    resetMessageRenderKeys()
  }
}

// The check: one law, one field, compared at every action.
const compare =
  (law: string, field: keyof Expected) =>
  (
    plan: Plan,
    trace: ReadonlyArray<Observation>,
    expected: Expected[]
  ): Verdict => {
    for (const [index, owed] of expected.entries()) {
      const checkpoint = `action ${index}`
      const seen = trace.find((o) => o.checkpoint === checkpoint)?.value as
        | Record<string, unknown>
        | undefined
      const verdict = differs(
        checkpoint,
        law,
        seen ? { error: seen.error, [field]: seen[field] } : "no observation",
        { error: null, [field]: owed[field] }
      )
      if (verdict) return verdict
    }
    return pass
  }

// Reach: the situations the laws depend on, read from the plan.
const STATES = {
  fourInOrder: "a four-id chain renamed in chain order",
  outOfOrder: "a link recorded before the link that precedes it",
  repeated: "a link recorded twice",
  interleaved: "two chains renamed in turn",
  told: "a listener told of a rename",
  selfWhileListening: "an id renamed to itself while a listener listens",
  afterUnsubscribe: "a rename after a listener unsubscribed",
} as const
const ALL_STATES = Object.values(STATES)

function reached(plan: Plan): string[] {
  const states = new Set<string>()
  const recorded = plan.chains.map(() => new Set<number>())
  let listening = 0
  let unsubscribed = false
  let lastRow: number | undefined
  const rowsSeen: number[] = []
  for (const step of plan.steps) {
    switch (step.kind) {
      case "rename": {
        const links = recorded[step.row]!
        if (links.has(step.link)) states.add(STATES.repeated)
        if (step.link > 0 && !links.has(step.link - 1)) {
          // Out of order only once the earlier link does arrive.
          const later = plan.steps.slice(plan.steps.indexOf(step) + 1)
          if (
            later.some(
              (s) =>
                s.kind === "rename" &&
                s.row === step.row &&
                s.link === step.link - 1
            )
          )
            states.add(STATES.outOfOrder)
        }
        links.add(step.link)
        if (listening > 0) states.add(STATES.told)
        if (listening > 0 && unsubscribed) states.add(STATES.afterUnsubscribe)
        if (lastRow !== undefined && lastRow !== step.row) {
          if (rowsSeen.includes(step.row)) states.add(STATES.interleaved)
        }
        if (!rowsSeen.includes(step.row)) rowsSeen.push(step.row)
        lastRow = step.row
        break
      }
      case "self":
        if (listening > 0) states.add(STATES.selfWhileListening)
        break
      case "subscribe":
        listening++
        break
      case "unsubscribe":
        if (listening > 0) {
          listening--
          unsubscribed = true
        }
        break
    }
  }
  plan.chains.forEach((chain, row) => {
    if (chain.length === 4 && recorded[row]!.size === 3) {
      const firsts = plan.steps.flatMap((s) =>
        s.kind === "rename" && s.row === row ? [s.link] : []
      )
      const order = firsts.filter((link, i) => firsts.indexOf(link) === i)
      if (order.join() === "0,1,2") states.add(STATES.fourInOrder)
    }
  })
  return [...states]
}

// Constructed histories: each reaches its state on every run.
const rename = (row: number, at: number): Action => ({
  kind: "rename",
  row,
  at,
})
const constructed = {
  fourInOrder: {
    name: STATES.fourInOrder,
    enters: [STATES.fourInOrder],
    build: (): History => ({
      lengths: [4],
      actions: [rename(0, 0), rename(0, 1), rename(0, 2)],
    }),
  },
  repeated: {
    name: STATES.repeated,
    enters: [STATES.repeated],
    build: (): History => ({
      lengths: [3],
      actions: [rename(0, 0), rename(0, 1), rename(0, 0), rename(0, 1)],
    }),
  },
  interleaved: {
    name: STATES.interleaved,
    enters: [STATES.interleaved],
    build: (): History => ({
      lengths: [3, 3],
      actions: [rename(0, 0), rename(1, 0), rename(0, 1), rename(1, 1)],
    }),
  },
  outOfOrder: {
    name: STATES.outOfOrder,
    enters: [STATES.outOfOrder],
    build: (): History => ({
      lengths: [3],
      actions: [rename(0, 1), rename(0, 0)],
    }),
  },
  listeners: {
    name: "a listener subscribes, hears renames, then leaves",
    enters: [STATES.told, STATES.selfWhileListening, STATES.afterUnsubscribe],
    build: (): History => ({
      lengths: [3],
      actions: [
        { kind: "subscribe", row: 0, at: 0 },
        { kind: "subscribe", row: 0, at: 0 },
        rename(0, 0),
        { kind: "self", row: 0, at: 1 },
        { kind: "unsubscribe", row: 0, at: 0 },
        rename(0, 1),
        rename(0, 1),
      ],
    }),
  },
}

oracleProperty({
  id: "message-render-keys.first-id",
  law: {
    statement:
      "For every set of recorded renames, each chain's links recorded in chain order, messageRenderKey(id) is the earliest id reachable from id through recorded links (the id the row was first drawn with), and an id with no link answers itself.",
    authority:
      "src/lib/messageRenderKeys.ts:1-5 (the row keeps the id it was first drawn with) and :35 (messageRenderKey: the one it was first drawn with); AGENTS.md:836 (one row per turn, keyed by the id it was first drawn with, through pending-*/remote-<turn> to the saved pair id); src/lib/messageRenderKeys.test.ts:21-25 (follows a chain of renames back to the first id).",
    limits:
      "Each chain's links are recorded in chain order: messageRenderKey reads one stored entry, written when its link was recorded, so after an out-of-order recording it names an intermediate id. Empty ids, merged rows, renames back to an earlier id and the 500-link cap are not generated.",
  },
  owns: [
    "src/lib/messageRenderKeys.ts#rememberMessageRenderKey",
    "src/lib/messageRenderKeys.ts#messageRenderKey",
  ],
  histories: {
    arbitrary: historyArb,
    runs: 100,
    fixedSeeds: [20261211],
    states: [STATES.fourInOrder, STATES.repeated, STATES.interleaved],
    measured: ALL_STATES.filter(
      (state) =>
        state !== STATES.fourInOrder &&
        state !== STATES.repeated &&
        state !== STATES.interleaved
    ),
    constructed: [
      constructed.fourInOrder,
      constructed.repeated,
      constructed.interleaved,
    ],
  },
  resolve: resolveInChainOrder,
  model,
  reached,
  driver,
  check: compare("first id", "keys"),
  calibrations: [
    {
      name: "the last id of a chain answers the id one link back",
      law: "first id",
      history: { constructed: STATES.fourInOrder },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "action 2"
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  keys: (
                    o.value as { keys: Array<[string, unknown]> }
                  ).keys.map(([id, key]) =>
                    id === "pair-0" ? [id, "remote-turn-0"] : [id, key]
                  ),
                },
              }
            : o
        ),
    },
  ],
})

oracleProperty({
  id: "message-render-keys.aliases",
  law: {
    statement:
      "For every set of recorded renames, in any order and with repeats, messageRenderAliases(id) is every other id joined to id through recorded links, earlier and later, and nothing else.",
    authority:
      "src/lib/messageRenderKeys.ts:40-43 (every other id the row has had, in either direction: the id it was first drawn with and every id it was renamed to since) and :45-46 (a chain recorded out of order, pair → remote before remote → pending, still connects); src/lib/pendingMessageDeletes.test.ts:285.",
    limits:
      "The order of the returned ids is not compared. Empty ids, merged rows, renames back to an earlier id and the 500-link cap are not generated.",
  },
  owns: [
    "src/lib/messageRenderKeys.ts#rememberMessageRenderKey",
    "src/lib/messageRenderKeys.ts#messageRenderAliases",
  ],
  histories: {
    arbitrary: historyArb,
    runs: 100,
    fixedSeeds: [20261211],
    states: [
      STATES.fourInOrder,
      STATES.outOfOrder,
      STATES.repeated,
      STATES.interleaved,
    ],
    measured: [STATES.told, STATES.selfWhileListening, STATES.afterUnsubscribe],
    constructed: [
      constructed.fourInOrder,
      constructed.outOfOrder,
      constructed.repeated,
      constructed.interleaved,
    ],
  },
  resolve,
  model,
  reached,
  driver,
  check: compare("aliases", "aliases"),
  calibrations: [
    {
      name: "an out-of-order chain loses its first id",
      law: "aliases",
      history: { constructed: STATES.outOfOrder },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "action 1"
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  aliases: (
                    o.value as { aliases: Array<[string, unknown]> }
                  ).aliases.map(([id, list]) =>
                    id === "pair-0" ? [id, ["remote-turn-0"]] : [id, list]
                  ),
                },
              }
            : o
        ),
    },
  ],
})

oracleProperty({
  id: "message-render-keys.listeners",
  law: {
    statement:
      "For every call rememberMessageRenderKey(saved, first) with two different ids, each listener subscribed at that moment is called once with (saved, first), repeated calls included, and a listener that unsubscribed is not; a call naming one id twice calls no listener.",
    authority:
      "src/lib/messageRenderKeys.ts:13-15 (be told whenever a row is renamed: savedId is the new id and firstId the id it had just before; a cache updater that renames may run more than once) and :17-21 (the returned function unsubscribes). An id renamed to itself is not a rename.",
    limits:
      "The order in which several listeners are told is not compared. Empty ids are not generated.",
  },
  owns: [
    "src/lib/messageRenderKeys.ts#rememberMessageRenderKey",
    "src/lib/messageRenderKeys.ts#onMessageRenderKeyLinked",
  ],
  histories: {
    arbitrary: historyArb,
    runs: 100,
    fixedSeeds: [20261211],
    states: [STATES.told, STATES.selfWhileListening, STATES.afterUnsubscribe],
    measured: [
      STATES.fourInOrder,
      STATES.outOfOrder,
      STATES.repeated,
      STATES.interleaved,
    ],
    constructed: [constructed.listeners],
  },
  resolve,
  model,
  reached,
  driver,
  check: compare("listeners", "calls"),
  calibrations: [
    {
      name: "an unsubscribed listener is still told",
      law: "listeners",
      history: { constructed: constructed.listeners.name },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "action 5"
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  calls: [
                    [0, "pair-0", "remote-turn-0"],
                    [1, "pair-0", "remote-turn-0"],
                  ],
                },
              }
            : o
        ),
    },
  ],
})
