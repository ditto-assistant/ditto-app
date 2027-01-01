/**
 * Launcher search. Pure and synchronous: it runs in the panel on every
 * keystroke, over a few hundred names already in memory.
 */
import type {
  LauncherAgent,
  LauncherApp,
  LauncherUsage,
  UsageEntry,
} from "./model"

const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000
/** Queries this short are remembered with what was opened; prompts never are. */
export const MAX_LEARNED_QUERY = 20
const MAX_NAME_QUERY = 64
const MAX_LEARNED = 300
const MAX_USAGE_ITEMS = 1000

export function normalizeQuery(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** A match this good means the person named the thing, not described a task. */
export const NAMED_SCORE = 600

/**
 * How well `query` (normalized) names `name`, or 0. Whole-name, prefix, word
 * prefix and initials all beat letters found in the middle, and those beat
 * letters merely found in order.
 */
export function matchScore(query: string, name: string): number {
  // Nothing has a name this long, so a pasted page costs nothing to search.
  if (!query || query.length > MAX_NAME_QUERY) return 0
  const target = normalizeQuery(name)
  if (!target) return 0
  if (target === query) return 1000
  if (target.startsWith(query)) return 900
  // "VS Code" and "visualStudio" both have word starts to match on.
  const words = normalizeQuery(name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"))
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (words.some((word) => word.startsWith(query))) return 800
  const initials = words.map((word) => word[0]).join("")
  if (query.length > 1 && initials.startsWith(query)) return 780
  const compact = query.replaceAll(" ", "")
  if (query.length > 1 && matchesWordStarts(compact, words)) return 720
  if (target.includes(query)) return 620
  if (query.length < 2) return 0
  const spread = subsequenceSpread(compact, target)
  if (spread === null) return 0
  // Letters scattered across a long name are coincidence, not a match.
  if (spread > compact.length * 3) return 0
  return Math.round(400 * (compact.length / spread))
}

/** "vscode" → "v" + "s" + "code" in "Visual Studio Code". */
function matchesWordStarts(query: string, words: string[]): boolean {
  // Dead ends, so repeated short words can't multiply the paths to try.
  const tried = new Set<number>()
  const from = (at: number, word: number): boolean => {
    if (at === query.length) return true
    const state = at * (words.length + 1) + word
    if (tried.has(state)) return false
    tried.add(state)
    for (let next = word; next < words.length; next++) {
      const text = words[next]
      let length = 0
      while (
        length < text.length &&
        at + length < query.length &&
        text[length] === query[at + length]
      )
        length++
      for (let take = length; take > 0; take--)
        if (from(at + take, next + 1)) return true
    }
    return false
  }
  return from(0, 0)
}

/** Length of the stretch of `target` holding `query` in order, or null. */
function subsequenceSpread(query: string, target: string): number | null {
  let start = -1
  let at = 0
  for (let i = 0; i < target.length && at < query.length; i++) {
    if (target[i] !== query[at]) continue
    if (at === 0) start = i
    at++
    if (at === query.length) return i - start + 1
  }
  return null
}

/**
 * How well `query` (normalized) names `name` with a slip of the fingers in it:
 * "chorm" for Google Chrome. 0 when that is too much of a guess.
 *
 * Above letters found here and there, and below a NAMED_SCORE even when it is
 * what gets opened most, so a sentence stays a prompt.
 */
export function typoScore(query: string, name: string): number {
  if (query.length < 4 || query.length > MAX_LEARNED_QUERY) return 0
  const slips = query.length < 8 ? 1 : 2
  const words = normalizeQuery(name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"))
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  let best = 0
  for (let word = 0; word < words.length; word++) {
    const rest = words.slice(word).join(" ")
    const swapped = query[0] === rest[1] && query[1] === rest[0]
    // The first letter is rarely wrong, and "motion" is not Notion.
    if (query[0] !== rest[0] && !swapped) continue
    const typed = slipsIn(query, rest)
    if (typed.slips > slips) continue
    // Four letters are one letter away from too many words: "test", "text".
    if (query.length === 4 && !typed.onlySwaps) continue
    best = Math.max(best, typed.slips > 1 ? 410 : 440)
  }
  return best
}

/**
 * The fewest slips (a letter wrong, missing, extra, or two swapped) that turn
 * `query` into the start of `target`, and whether swaps alone do it.
 */
function slipsIn(query: string, target: string) {
  const width = Math.min(target.length, query.length + 2)
  let before: number[] = []
  let above = Array.from({ length: width + 1 }, (_, i) => i)
  for (let i = 1; i <= query.length; i++) {
    const row = [i]
    for (let j = 1; j <= width; j++) {
      const wrong = query[i - 1] === target[j - 1] ? 0 : 1
      row[j] = Math.min(above[j] + 1, row[j - 1] + 1, above[j - 1] + wrong)
      if (
        i > 1 &&
        j > 1 &&
        query[i - 1] === target[j - 2] &&
        query[i - 2] === target[j - 1]
      )
        row[j] = Math.min(row[j], before[j - 2] + 1)
    }
    before = above
    above = row
  }
  const letters = (text: string) => [...text].sort().join("")
  return {
    slips: Math.min(...above),
    onlySwaps: letters(query) === letters(target.slice(0, query.length)),
  }
}

export function decayed(entry: UsageEntry | undefined, now: number): number {
  if (!entry) return 0
  const age = Math.max(0, now - entry.at)
  return entry.score * Math.pow(0.5, age / HALF_LIFE_MS)
}

export function usageScore(
  usage: LauncherUsage,
  id: string,
  now: number
): number {
  return decayed(usage.items[id], now)
}

/** Records that `id` was opened, after typing `query` when there was one. */
export function recordUsage(
  usage: LauncherUsage,
  id: string,
  query: string,
  now: number
): LauncherUsage {
  const items = {
    ...usage.items,
    [id]: { score: usageScore(usage, id, now) + 1, at: now },
  }
  const ids = Object.keys(items)
  if (ids.length > MAX_USAGE_ITEMS) {
    ids.sort((a, b) => items[a].at - items[b].at)
    for (const old of ids.slice(0, ids.length - MAX_USAGE_ITEMS))
      delete items[old]
  }
  const key = normalizeQuery(query)
  if (!key || key.length > MAX_LEARNED_QUERY) return { ...usage, items }
  const learned = { ...usage.learned, [key]: { id, at: now } }
  const keys = Object.keys(learned)
  if (keys.length > MAX_LEARNED) {
    keys.sort((a, b) => learned[a].at - learned[b].at)
    for (const old of keys.slice(0, keys.length - MAX_LEARNED))
      delete learned[old]
  }
  return { items, learned }
}

export const appKey = (id: string) => `app:${id}`
export const agentKey = (id: string) => `agent:${id}`
export const runKey = (line: string) => `run:${line}`
export const chatKey = (id: string) => `chat:${id}`

export interface Ranked<T> {
  item: T
  /** The name match alone, before habits are added. */
  match: number
  score: number
}

export function habit(
  usage: LauncherUsage,
  key: string,
  query: string,
  now: number,
  elsewhere?: UsageEntry
): number {
  const score = usageScore(usage, key, now) + decayed(elsewhere, now)
  const used = 150 * (1 - Math.exp(-score / 4))
  return used + (query && usage.learned[query]?.id === key ? 400 : 0)
}

function rank<T>(
  items: readonly T[],
  query: string,
  read: (item: T) => { key: string; name: string; used?: UsageEntry },
  usage: LauncherUsage,
  now: number,
  limit: number
): Ranked<T>[] {
  const ranked: Ranked<T>[] = []
  const spelled = items.map((item) => matchScore(query, read(item).name))
  // Something is named exactly that, so it was no slip.
  const meant = spelled.some((match) => match >= NAMED_SCORE)
  for (const [index, item] of items.entries()) {
    const { key, name, used } = read(item)
    const match = meant
      ? spelled[index]
      : Math.max(spelled[index], typoScore(query, name))
    if (match === 0) continue
    ranked.push({
      item,
      match,
      score: match + habit(usage, key, query, now, used),
    })
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      read(a.item).name.length - read(b.item).name.length ||
      read(a.item).name.localeCompare(read(b.item).name)
  )
  return ranked.slice(0, limit)
}

export const rankApps = (
  apps: readonly LauncherApp[],
  query: string,
  usage: LauncherUsage,
  now: number,
  limit: number
) =>
  rank(
    apps,
    query,
    (app) => ({ key: appKey(app.id), name: app.name, used: app.used }),
    usage,
    now,
    limit
  )

/**
 * Agents by name. A Space's name finds the agents in it too, and tells apart
 * those that share a name ("research acme"), below any found by name alone.
 */
export function rankAgents(
  agents: readonly LauncherAgent[],
  query: string,
  usage: LauncherUsage,
  now: number,
  limit: number
): Ranked<LauncherAgent>[] {
  const named = rank(
    agents,
    query,
    (agent) => ({ key: agentKey(agent.id), name: agent.name }),
    usage,
    now,
    limit
  )
  const found = new Set(named.map(({ item }) => item.id))
  const bySpace = rank(
    agents.filter((agent) => agent.space && !found.has(agent.id)),
    query,
    (agent) => ({
      key: agentKey(agent.id),
      name: `${agent.name} ${agent.space}`,
    }),
    usage,
    now,
    limit
  )
    .filter(({ match }) => match >= NAMED_SCORE)
    .map((hit) => ({ ...hit, score: hit.score - hit.match + NAMED_SCORE }))
  return [...named, ...bySpace].slice(0, limit)
}

/** With nothing typed: the apps opened most. Ones never opened are left out. */
export function frequentApps(
  apps: readonly LauncherApp[],
  usage: LauncherUsage,
  now: number,
  limit: number
): LauncherApp[] {
  const score = new Map(
    apps.map((app) => [
      app.id,
      usageScore(usage, appKey(app.id), now) + decayed(app.used, now),
    ])
  )
  return apps
    .filter((app) => (score.get(app.id) ?? 0) > 0)
    .sort(
      (a, b) =>
        (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, limit)
}

/**
 * The agent list: those waiting on a decision, then unread ones, then the ones
 * used most from here, then the most recently active.
 */
export function orderAgents(
  agents: readonly LauncherAgent[],
  usage: LauncherUsage,
  now: number
): LauncherAgent[] {
  const score = new Map(
    agents.map((agent) => [
      agent.id,
      usageScore(usage, agentKey(agent.id), now),
    ])
  )
  const attention = (agent: LauncherAgent) =>
    agent.needsYou > 0 ? 2 : agent.unread > 0 ? 1 : 0
  return [...agents].sort(
    (a, b) =>
      attention(b) - attention(a) ||
      (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) ||
      b.lastActivityAt - a.lastActivityAt ||
      Number(b.main) - Number(a.main)
  )
}

/** In the open Space, or used from here before. */
export const isAtHand = (
  agent: LauncherAgent,
  usage: LauncherUsage,
  now: number
): boolean => !agent.elsewhere || usageScore(usage, agentKey(agent.id), now) > 0

/**
 * The agents to choose between for a prompt. The main agent is always first,
 * so Enter never sends to an agent that merely moved up the list. Those in
 * other Spaces that were never used from here come last.
 */
export function promptAgents(
  agents: readonly LauncherAgent[],
  usage: LauncherUsage,
  now: number
): LauncherAgent[] {
  const quiet = agents.map((agent) => ({ agent, bare: { ...agent } }))
  for (const { bare } of quiet) {
    bare.needsYou = 0
    bare.unread = 0
  }
  const byId = new Map(quiet.map(({ agent }) => [agent.id, agent]))
  const ordered = orderAgents(
    quiet.map(({ bare }) => bare),
    usage,
    now
  ).map((bare) => byId.get(bare.id)!)
  return [
    ...ordered.filter((agent) => agent.main),
    ...ordered.filter((agent) => !agent.main && isAtHand(agent, usage, now)),
    ...ordered.filter((agent) => !agent.main && !isAtHand(agent, usage, now)),
  ]
}

/**
 * Whether the text is something to ask rather than something to open: it
 * reads like a sentence and nothing is named that, or nothing matches at all.
 */
export function readsAsPrompt(text: string, bestMatch: number): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (trimmed.includes("\n")) return true
  if (bestMatch === 0) return true
  if (bestMatch >= NAMED_SCORE) return false
  return (
    trimmed.length > 32 ||
    trimmed.split(/\s+/).length >= 4 ||
    trimmed.endsWith("?")
  )
}
