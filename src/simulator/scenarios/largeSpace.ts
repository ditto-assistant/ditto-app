/**
 * `?scenario=large-space-subnet` and `?scenario=large-space-ditto`: the
 * heavy-account directory (510 agents, 662 chats, 54 Telegram chats, see
 * heavyAccount.ts) plus a company space shaped like the two real spaces that froze the
 * web app with Chrome's "Page Unresponsive" dialog (DITTO-2529). Both are
 * full of Ditto Router data: endpoint agents named `inference:<slug>` that
 * own dozens of `router_session` threads, a few of them thousands of turns
 * long, with 99+ unread on the endpoint rows.
 *
 * Only the shape is copied (read-only counts from prod on 2026-11-07, never
 * content): agents per space, sessions per agent, turns per session, tool
 * parts per turn and where the giant turns sit. Open the space with
 * `?graph=omniaura/ditto/subnet` (or `omniaura/ditto`) on the same URL.
 *
 * | shape                         | subnet            | ditto             |
 * |-------------------------------|-------------------|-------------------|
 * | Router endpoint agents        | 2 (screener 30, subnet 24 sessions) | 3 (ditto-dev 311, glm-for-claude 52, endpoint-2 6) |
 * | longest session               | 3,424 turns       | 7,426 turns       |
 * | tool parts per turn p50 / p99 | 25 / 250          | 25 / 250          |
 * | largest turn                  | 40,319 parts      | 2,100 parts       |
 *
 * Turns are built only when a history page asks for them
 * (`largeSpaceHistoryPage`), so the mock does not spend the app's main
 * thread materializing 18,000 turns at module load, and a session's giant
 * oldest turns are only built if someone scrolls all the way back to them.
 *
 * Scripts: `scripts/tests/simulator-large-space-perf.ts` measures long tasks
 * and input delay while navigating these spaces; docs/qa/large-space-scenarios.md
 * explains how to run it.
 */
import type { Session } from "@/api/sessions"
import type { ContentV2, Memory } from "@/types/memory"
import type { SimulatorChatAgentRow } from "../mockChatState"

import { simulatorScenario } from "../simulatorScenario"

export const LARGE_SPACE_SUBNET_SCENARIO = "large-space-subnet"
export const LARGE_SPACE_DITTO_SCENARIO = "large-space-ditto"
export const LARGE_SPACE_20K_SCENARIO = "large-space-20k"
export const LARGE_SPACE_50K_SCENARIO = "large-space-50k"
export const LARGE_SPACE_SEED = 2802
export const LARGE_SPACE_CLOCK = Date.UTC(2026, 10, 13, 16)

export type LargeSpaceScenario =
  | typeof LARGE_SPACE_SUBNET_SCENARIO
  | typeof LARGE_SPACE_DITTO_SCENARIO
  | typeof LARGE_SPACE_20K_SCENARIO
  | typeof LARGE_SPACE_50K_SCENARIO

const HOUR_MS = 60 * 60 * 1000
/** Time between two turns of a Router session. */
const ROUTER_TURN_GAP_MS = 2 * 60 * 1000

/** One Router endpoint agent and the turn counts of its sessions, newest first. */
type EndpointSpec = {
  slug: string
  /** Turns per session, newest session first. */
  sessions: number[]
  /** Giant turns, keyed by session index: [rank from newest (1-based), parts]. */
  giants?: Record<number, Array<[number, number]>>
  /** Unread messages shown on the endpoint row (the sidebar caps at 99+). */
  unread: number
}

export type SpaceSpec = {
  kgID: string
  alias: string
  key: string
  endpoints: EndpointSpec[]
  /** Ordinary chat agents in the space, one or more threads each. */
  chats: Array<{ name: string; threads: number; turns: number }>
}

/** Small sessions fill the rest of a list in prod's proportions (p50 2–7). */
const smallSessions = (count: number, seed: number): number[] =>
  Array.from(
    { length: count },
    (_, i) => [7, 2, 12, 3, 5, 1, 9, 4][(i + seed) % 8]
  )

const originalSpecs: Record<
  typeof LARGE_SPACE_SUBNET_SCENARIO | typeof LARGE_SPACE_DITTO_SCENARIO,
  SpaceSpec
> = {
  [LARGE_SPACE_SUBNET_SCENARIO]: {
    kgID: "app_subnet_simulator",
    alias: "omniaura/ditto/subnet",
    key: "subnet",
    endpoints: [
      {
        slug: "screener",
        // prod: 3,424 / 1,125 / 930 / 841 / 764 / 646 / 379 turns, then small.
        sessions: [
          3424,
          1125,
          930,
          841,
          764,
          646,
          379,
          ...smallSessions(23, 0),
        ],
        giants: {
          0: [
            [3420, 18798],
            [3422, 40319],
          ],
          1: [
            [1123, 3492],
            [1124, 28950],
          ],
          2: [
            [906, 2634],
            [926, 17109],
            [928, 37199],
          ],
          3: [
            [834, 11008],
            [839, 30639],
          ],
          4: [
            [753, 3040],
            [761, 23155],
          ],
          5: [
            [643, 3441],
            [644, 10540],
            [645, 2030],
          ],
          6: [[371, 4850]],
        },
        unread: 140,
      },
      {
        slug: "subnet",
        sessions: [1217, 69, 30, ...smallSessions(21, 3)],
        unread: 120,
      },
    ],
    chats: [
      { name: "Claude Code", threads: 7, turns: 6 },
      { name: "Public Comms", threads: 1, turns: 3 },
      { name: "Incentive Mechanism", threads: 1, turns: 4 },
      { name: "BT Strategy", threads: 1, turns: 5 },
      { name: "Costs", threads: 1, turns: 3 },
      { name: "Bench Dev", threads: 1, turns: 6 },
      { name: "validators", threads: 1, turns: 4 },
    ],
  },
  [LARGE_SPACE_DITTO_SCENARIO]: {
    kgID: "app_ditto_simulator",
    alias: "omniaura/ditto",
    key: "ditto",
    endpoints: [
      {
        slug: "ditto-dev",
        sessions: [49, 120, 35, 64, 18, ...smallSessions(306, 1)],
        unread: 160,
      },
      {
        slug: "glm-for-claude",
        sessions: [7426, 410, 260, 95, ...smallSessions(48, 2)],
        giants: { 0: [[141, 2100]] },
        unread: 110,
      },
      {
        slug: "endpoint-2",
        sessions: [1753, 640, 220, 90, 40, 21],
        unread: 30,
      },
    ],
    chats: [
      { name: "App Feedback", threads: 2, turns: 6 },
      { name: "Grok", threads: 2, turns: 4 },
      { name: "Tokenomics", threads: 1, turns: 5 },
      { name: "X Search", threads: 1, turns: 3 },
      { name: "Miner Ops", threads: 1, turns: 4 },
      { name: "Meeting Notes", threads: 1, turns: 6 },
      { name: "Agent Strategies", threads: 1, turns: 3 },
      { name: "Ideas", threads: 1, turns: 2 },
    ],
  },
}

/** Exact corpus size, with the prior Ditto distribution scaled using seeded weights.
 * Includes ordinary chat memories; endpoint main threads contain no turns.
 * Only session descriptors are allocated here, never all the memory bodies.
 */
export function seededLargeSpaceSpec(
  count: 20_000 | 50_000,
  seed = LARGE_SPACE_SEED
): SpaceSpec {
  if (count !== 20_000 && count !== 50_000)
    throw new Error("Expected 20,000 or 50,000 memories")
  if (!Number.isSafeInteger(seed)) throw new Error("Expected an integer seed")
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
  const base = originalSpecs[LARGE_SPACE_DITTO_SCENARIO]
  const chats = base.chats.map((chat) => ({ ...chat }))
  const chatCount = chats.reduce(
    (sum, chat) => sum + chat.threads * chat.turns,
    0
  )
  const weights = base.endpoints.flatMap((endpoint) =>
    endpoint.sessions.map((turns) => turns * (0.9 + random() * 0.2))
  )
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const remaining = count - chatCount - weights.length
  const allocations = weights.map(
    (weight) => 1 + Math.floor((remaining * weight) / totalWeight)
  )
  // Floor remainders go to the longest session, preserving the long tail.
  const longest = weights.indexOf(Math.max(...weights))
  allocations[longest] +=
    count - chatCount - allocations.reduce((a, b) => a + b, 0)
  let offset = 0
  const endpoints = base.endpoints.map((endpoint) => {
    const sessions = allocations.slice(
      offset,
      offset + endpoint.sessions.length
    )
    offset += endpoint.sessions.length
    return { ...endpoint, sessions, giants: undefined } as EndpointSpec
  })
  // Giant turns must be reachable in a bounded probe, not hidden at turn 7,000.
  endpoints[1].giants = {
    0: [
      [6, 2100],
      [31, 12_000],
    ],
  }
  return { ...base, key: `ditto-${count}-${seed}`, endpoints, chats }
}

export const LARGE_SPACE_SPECS: Record<LargeSpaceScenario, SpaceSpec> = {
  ...originalSpecs,
  [LARGE_SPACE_20K_SCENARIO]: seededLargeSpaceSpec(20_000),
  [LARGE_SPACE_50K_SCENARIO]: seededLargeSpaceSpec(50_000),
}

export const isLargeSpaceScenario = (
  value: string
): value is LargeSpaceScenario => Object.hasOwn(LARGE_SPACE_SPECS, value)

export const largeSpaceMemoryCount = (spec: SpaceSpec) =>
  spec.endpoints.reduce(
    (sum, endpoint) => sum + endpoint.sessions.reduce((a, b) => a + b, 0),
    0
  ) + spec.chats.reduce((sum, chat) => sum + chat.threads * chat.turns, 0)

const hex = (n: number) => n.toString(16).padStart(12, "0").slice(-12)
const endpointAgentId = (space: SpaceSpec, e: number) =>
  `external:inference-sim-${space.key}-${e}`
export const largeSpaceSessionId = (space: SpaceSpec, e: number, s: number) =>
  `external:inference-${hex(0x5e55_0000_0000 + (space.key === "subnet" ? 0 : space.key.startsWith("ditto-50000") ? 0x3_0000_0000 : space.key.startsWith("ditto-20000") ? 0x2_0000_0000 : 0x1_0000_0000) + e * 0x10000 + s)}`

/** Deterministic parts per ordinary turn: p50 25, p90 45, p99 250. */
const partsFor = (turn: number): number => {
  const r = (turn * 2654435761) % 1000
  if (r >= 990) return 250
  if (r >= 900) return 45
  return 15 + (r % 21)
}

type LazySession = {
  spec: SpaceSpec
  endpoint: number
  index: number
  turns: number
  newestAt: number
  giants: Map<number, number>
}

const lazySessions = new Map<string, LazySession>()

/** Agents and threads for a large-space scenario. */
export function largeSpaceFixture(
  scenario: LargeSpaceScenario,
  now = scenario === LARGE_SPACE_20K_SCENARIO ||
  scenario === LARGE_SPACE_50K_SCENARIO
    ? LARGE_SPACE_CLOCK
    : Date.now()
): {
  agents: SimulatorChatAgentRow[]
  sessions: Session[]
  unread: Map<string, number>
} {
  const spec = LARGE_SPACE_SPECS[scenario]
  const agents: SimulatorChatAgentRow[] = []
  const sessions: Session[] = []
  const unread = new Map<string, number>()
  spec.endpoints.forEach((endpoint, e) => {
    const agentId = endpointAgentId(spec, e)
    const name = `inference:${endpoint.slug}`
    const inference = {
      endpointId: `sim-endpoint-${spec.key}-${endpoint.slug}`,
      slug: endpoint.slug,
      model: "anthropic/claude-sonnet-4.6",
    }
    agents.push({
      id: agentId,
      kind: "chat",
      name,
      mainThreadId: agentId,
      pinned: false,
      kgId: spec.kgID,
      lastActivityAt: new Date(now - (e + 1) * 5 * 60 * 1000),
    })
    sessions.push({
      id: agentId,
      type: "external",
      title: name,
      status: "active",
      pinned: false,
      metadata: {
        kind: "inference_endpoint",
        source: name,
        kgId: spec.kgID,
        inference: { ...inference, session: "" },
      },
      agentId,
      threadKind: "main",
      createdAt: new Date(now - 60 * 24 * HOUR_MS).toISOString(),
      updatedAt: new Date(now - (e + 1) * 5 * 60 * 1000).toISOString(),
    } as Session)
    // Spread the endpoint's unread across its busiest sessions.
    let left = endpoint.unread
    endpoint.sessions.forEach((turns, s) => {
      const id = largeSpaceSessionId(spec, e, s)
      const at = now - (e * 7 + s + 1) * 37 * 60 * 1000
      const tag = hex(s * 7919 + e).slice(-8)
      sessions.push({
        id,
        type: "external",
        title:
          s % 3 === 0
            ? `claude-code ${tag}`
            : `${endpoint.slug} session ${s + 1}: ${["Fix the screener cache", "Audit validator weights", "Tidy the miner docs", "Trace the reward drift"][s % 4]}`,
        status: "active",
        pinned: false,
        metadata: {
          kind: "inference_endpoint",
          source: name,
          kgId: spec.kgID,
          inference: {
            ...inference,
            session: `${tag}-8886-4f4e-9462-ca5a0978cc5b`,
            harness: s % 4 === 1 ? "codex" : "claude-code",
            parentThreadId: agentId,
          },
        },
        agentId,
        threadKind: "router_session",
        // Turns are ROUTER_TURN_GAP_MS apart, so the session began at its oldest.
        createdAt: new Date(at - turns * ROUTER_TURN_GAP_MS).toISOString(),
        updatedAt: new Date(at).toISOString(),
      } as Session)
      const giants = new Map<number, number>(endpoint.giants?.[s] ?? [])
      lazySessions.set(id, {
        spec,
        endpoint: e,
        index: s,
        turns,
        newestAt: at,
        giants,
      })
      if (left > 0) {
        const n = Math.min(left, Math.max(1, Math.min(turns, 40)))
        unread.set(id, n)
        left -= n
      }
    })
  })
  spec.chats.forEach((chat, c) => {
    const agentId = `sim-${spec.key}-chat-${c + 1}`
    agents.push({
      id: agentId,
      kind: "chat",
      name: chat.name,
      mainThreadId: `${agentId}-main`,
      pinned: false,
      kgId: spec.kgID,
      lastActivityAt: new Date(now - (c + 3) * 2 * HOUR_MS),
    })
    for (let t = 0; t < chat.threads; t++) {
      const id = t === 0 ? `${agentId}-main` : `${agentId}-t${t}`
      const at = now - (c + 3) * 2 * HOUR_MS - t * HOUR_MS
      sessions.push({
        id,
        type: "chat",
        title: t === 0 ? chat.name : `${chat.name} ${t + 1}`,
        status: "active",
        pinned: false,
        metadata: { kgId: spec.kgID },
        agentId,
        threadKind: t === 0 ? "main" : "normal",
        createdAt: new Date(at - chat.turns * HOUR_MS).toISOString(),
        updatedAt: new Date(at).toISOString(),
      } as Session)
      lazySessions.set(id, {
        spec,
        endpoint: -1,
        index: c * 100 + t,
        turns: chat.turns,
        newestAt: at,
        giants: new Map(),
      })
    }
  })
  return { agents, sessions, unread }
}

/** Both company spaces the large-space scenarios can switch between. */
export const LARGE_SPACE_COMPANY_KGS = [
  originalSpecs[LARGE_SPACE_DITTO_SCENARIO].kgID,
  originalSpecs[LARGE_SPACE_SUBNET_SCENARIO].kgID,
] as const

/**
 * Each company space's own Main (`main:<kg>`), as a real space has one once
 * its Main was written. Switching away from a space while its Main is open
 * is the DITTO-2802 stale-scope path: without a Main row there is nothing a
 * switch could carry into the next space.
 */
export function largeSpaceCompanyMains(now = LARGE_SPACE_CLOCK): {
  agents: SimulatorChatAgentRow[]
  sessions: Session[]
} {
  const at = new Date(now - 30 * 24 * HOUR_MS)
  const agents: SimulatorChatAgentRow[] = []
  const sessions: Session[] = []
  for (const kgID of LARGE_SPACE_COMPANY_KGS) {
    const id = `main:${kgID}`
    agents.push({
      id,
      // The pane leads with this row, the space's "Ditto" card.
      kind: "main",
      name: "Main Ditto",
      mainThreadId: id,
      pinned: false,
      kgId: kgID,
      lastActivityAt: at,
    })
    sessions.push({
      id,
      agentId: id,
      kgID,
      type: "chat",
      threadKind: "main",
      title: "Main Ditto",
      status: "active",
      pinned: false,
      metadata: { kgId: kgID },
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    } as Session)
  }
  return { agents, sessions }
}

const TOOLS = ["Read", "Bash", "Grep", "Edit", "run_code"] as const
/** About 0.9–1.2 KB per part, as in prod (30 KB over 25 parts at p50; 36 MB over 40,319 parts at the max). */
const RESULT_BODY =
  "ok: screener cache warmed; validator weights unchanged; 0 errors. ".repeat(
    13
  )

// Keep user edits, not generated bodies: visiting a pair must not grow a
// simulator-side cache of full Router histories.
const memoryFeedback = new Map<
  string,
  { feedbackType: "like" | "dislike"; feedbackComment?: string }
>()
export function setLargeSpaceMemoryFeedback(
  id: string,
  feedbackType?: "like" | "dislike",
  feedbackComment?: string
) {
  if (!id.startsWith("sim-ls-pair-")) return
  if (feedbackType === undefined) memoryFeedback.delete(id)
  else memoryFeedback.set(id, { feedbackType, feedbackComment })
}

function routerTurn(session: LazySession, rank: number): Memory {
  const parts =
    session.giants.get(rank) ?? partsFor(session.index * 9973 + rank)
  const key = `${session.spec.key}-${session.endpoint}-${session.index}-${rank}`
  const output: ContentV2[] = []
  // Calls always come with their result; an odd slot left before the final
  // answer is a short progress note.
  const pairs = Math.floor((parts - 1) / 2)
  for (let i = 0; i < pairs; i++) {
    const id = `call_${key}_${i}`
    output.push(
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id,
          name: TOOLS[i % TOOLS.length],
          args: JSON.stringify({
            command: `step ${i + 1} of turn ${rank}`,
            path: `src/screener/part_${i % 40}.ts`,
          }),
        },
      } as ContentV2,
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id,
          output: session.spec.key.startsWith("ditto-")
            ? `${key} step ${i}: ${RESULT_BODY}\nSee https://example.invalid/tasks/${key}#step-${i}`
            : RESULT_BODY,
        },
      } as ContentV2
    )
  }
  if (output.length < parts - 1)
    output.push({ type: "text", content: "Checking the results." })
  output.push({ type: "text", content: `Done with step ${rank}. Tests pass.` })
  return {
    id: `sim-ls-pair-${key}`,
    ...memoryFeedback.get(`sim-ls-pair-${key}`),
    score: 1,
    timestamp: new Date(session.newestAt - (rank - 1) * ROUTER_TURN_GAP_MS),
    vector_distance: 0.82,
    depth: 0,
    input: [
      {
        type: "text",
        content: `Continue the task (turn ${session.turns - rank + 1}).`,
      },
    ],
    output,
    sourceContext: JSON.stringify({
      v: 1,
      kind: "tool_round",
      model: "Claude Sonnet",
      requestedModel: "claude-sonnet",
      api: "anthropic",
      traceId: `sim-ls-trace-${key}`,
      sessionId: `sim-ls-session-${session.spec.key}-${session.endpoint}-${session.index}`,
    }),
  } as Memory
}

function chatTurn(session: LazySession, rank: number): Memory {
  const key = `${session.spec.key}-chat-${session.index}-${rank}`
  return {
    id: `sim-ls-pair-${key}`,
    ...memoryFeedback.get(`sim-ls-pair-${key}`),
    score: 1,
    timestamp: new Date(session.newestAt - (rank - 1) * HOUR_MS),
    vector_distance: 0.82,
    depth: 0,
    input: [{ type: "text", content: `Where are we on item ${rank}?` }],
    output: [
      {
        type: "text",
        content: `Item ${rank} is drafted and waiting on review. The next step is to post the update to the team.`,
      },
    ],
  } as Memory
}

/**
 * A history page of a large-space thread, newest first: the turns sent in
 * this run (`sent`, newest first, as the simulator stores them) in front of
 * the generated history. Undefined for a thread that is not part of the
 * scenario.
 */
export function largeSpaceHistoryPage(
  sessionId: string,
  sent: Memory[],
  cursor: number,
  limit: number
): { items: Memory[]; nextCursor: string } | undefined {
  const session = lazySessions.get(sessionId)
  if (!session) return undefined
  const total = sent.length + session.turns
  const end = Math.min(cursor + limit, total)
  const items = sent.slice(cursor, Math.min(end, sent.length))
  const generatedFrom = Math.max(cursor - sent.length, 0)
  const generatedTo = Math.max(end - sent.length, 0)
  for (let i = generatedFrom; i < generatedTo; i++)
    items.push(
      session.endpoint < 0
        ? chatTurn(session, i + 1)
        : routerTurn(session, i + 1)
    )
  return { items, nextCursor: end < total ? String(end) : "" }
}

/** Stable corpus order (newest first within each session): endpoint/session order, then ordinary chats.
 * Does not retain generated bodies in the simulator's own stores.
 */
export function largeSpaceMemoryPage(
  scenario: LargeSpaceScenario,
  cursor: number,
  limit: number
) {
  if (
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1
  )
    throw new Error("Invalid large-space page")
  const spec = LARGE_SPACE_SPECS[scenario]
  const ids: Array<{ id: string; count: number }> = []
  spec.endpoints.forEach((endpoint, e) =>
    endpoint.sessions.forEach((count, s) =>
      ids.push({ id: largeSpaceSessionId(spec, e, s), count })
    )
  )
  spec.chats.forEach((chat, c) => {
    for (let t = 0; t < chat.threads; t++)
      ids.push({
        id: `sim-${spec.key}-chat-${c + 1}-${t === 0 ? "main" : `t${t}`}`,
        count: chat.turns,
      })
  })
  const items: Memory[] = []
  let offset = 0
  for (const session of ids) {
    const from = Math.max(0, cursor - offset)
    const take = Math.min(session.count - from, limit - items.length)
    if (take > 0) {
      const page = largeSpaceHistoryPage(session.id, [], from, take)
      if (!page)
        throw new Error(
          "Register the large-space fixture before reading its corpus"
        )
      items.push(...page.items)
    }
    offset += session.count
    if (items.length === limit) break
  }
  const end = cursor + items.length
  return {
    items,
    nextCursor: end < largeSpaceMemoryCount(spec) ? String(end) : "",
  }
}

export function largeSpaceMemoryById(id: string): Memory | undefined {
  for (const session of lazySessions.values()) {
    const prefix =
      session.endpoint < 0
        ? `sim-ls-pair-${session.spec.key}-chat-${session.index}-`
        : `sim-ls-pair-${session.spec.key}-${session.endpoint}-${session.index}-`
    if (!id.startsWith(prefix)) continue
    const rank = Number(id.slice(prefix.length))
    if (!Number.isSafeInteger(rank) || rank < 1 || rank > session.turns)
      return undefined
    return session.endpoint < 0
      ? chatTurn(session, rank)
      : routerTurn(session, rank)
  }
}

/** Disjoint subject buckets cover every memory, including the last partial bucket. */
export function largeSpaceSubjects(scenario: LargeSpaceScenario) {
  const total = largeSpaceMemoryCount(LARGE_SPACE_SPECS[scenario])
  return Array.from(
    { length: Math.ceil(total / 10) },
    (_, i) => largeSpaceSubject(scenario, i)!
  )
}

export function largeSpaceSubject(scenario: LargeSpaceScenario, index: number) {
  const total = largeSpaceMemoryCount(LARGE_SPACE_SPECS[scenario])
  if (!Number.isSafeInteger(index) || index < 0 || index * 10 >= total)
    return undefined
  return {
    id: `sim-ls-subject-${index}`,
    title: `${["Router latency", "Cache policy", "Release planning", "Memory retrieval", "Tool tracing"][index % 5]} ${index + 1}`,
    description: `Synthetic workstream ${index + 1}. https://example.invalid/workstreams/${index}`,
    pairCount: Math.min(10, total - index * 10),
  }
}

export function largeSpaceSubjectForMemory(
  scenario: LargeSpaceScenario,
  id: string
) {
  const spec = LARGE_SPACE_SPECS[scenario]
  let offset = 0
  for (const session of lazySessions.values()) {
    if (session.spec !== spec) continue
    const prefix =
      session.endpoint < 0
        ? `sim-ls-pair-${spec.key}-chat-${session.index}-`
        : `sim-ls-pair-${spec.key}-${session.endpoint}-${session.index}-`
    if (id.startsWith(prefix)) {
      const rank = Number(id.slice(prefix.length))
      if (Number.isSafeInteger(rank) && rank > 0 && rank <= session.turns)
        return largeSpaceSubject(scenario, Math.floor((offset + rank - 1) / 10))
      return undefined
    }
    offset += session.turns
  }
}

/** Only the benchmark's company graph uses the generated corpus. Main stays separate. */
export function benchmarkSpaceForPath(
  path: string,
  scenario = simulatorScenario()
) {
  if (
    scenario !== LARGE_SPACE_20K_SCENARIO &&
    scenario !== LARGE_SPACE_50K_SCENARIO
  )
    return undefined
  const params = new URL(path, "http://simulator.local").searchParams
  const scope = params.get("kg") ?? params.get("graph")
  return scope === "app_ditto_simulator" || scope === "omniaura/ditto"
    ? scenario
    : undefined
}
