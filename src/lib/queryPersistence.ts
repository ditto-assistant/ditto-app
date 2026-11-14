import type { DehydratedState } from "@tanstack/solid-query"
import type { PersistedClient } from "@tanstack/solid-query-persist-client"

type DehydratedQuery = DehydratedState["queries"][number]

/**
 * What one persister write may hold (DITTO-2802). The persister serializes on
 * the main thread after cache events, so whatever it is handed is paid for on
 * every write, and a large space made that the whole loaded history: the
 * synthetic 50k space wrote up to 10 MB per write, over a hundred times in a
 * session. The persisted cache exists to paint the first screen on boot, so
 * it keeps only what that screen can show, and never more than these bounds.
 *
 * Sizes are estimated UTF-16 characters of the JSON. A query over the
 * per-query bound (one Router turn can be megabytes) is left to the network;
 * past the total bound, the least recently updated queries are left out.
 */
export const PERSISTED_QUERY_MAX_CHARS = 512 * 1024
export const PERSISTED_CACHE_MAX_CHARS = 2 * 1024 * 1024
/** The dehydrated envelope around the data: key, hash and state fields. */
const QUERY_ENVELOPE_CHARS = 512

interface InfiniteDataLike {
  pages: unknown[]
  pageParams: unknown[]
}

const isInfiniteData = (data: unknown): data is InfiniteDataLike =>
  !!data &&
  typeof data === "object" &&
  Array.isArray((data as InfiniteDataLike).pages) &&
  Array.isArray((data as InfiniteDataLike).pageParams)

/**
 * A conversation feed's older pages are history the reader scrolled to; none
 * of it is on screen at boot. The head page is, and its `nextCursor` already
 * points past its oldest row, so the restored feed pages back from there
 * exactly as a feed that only ever loaded one page.
 */
const isConversationFeed = (query: DehydratedQuery) =>
  query.queryKey[0] === "conversations"

// One head-page object per feed value, so the size cache below can hit.
const headPages = new WeakMap<InfiniteDataLike, InfiniteDataLike>()

function persistedData(query: DehydratedQuery): unknown {
  const data = query.state.data
  if (!isConversationFeed(query) || !isInfiniteData(data)) return data
  if (data.pages.length <= 1) return data
  let head = headPages.get(data)
  if (!head) {
    head = {
      pages: data.pages.slice(0, 1),
      pageParams: data.pageParams.slice(0, 1),
    }
    headPages.set(data, head)
  }
  return head
}

const sizeCache = new WeakMap<object, number>()

const scalarChars = (value: unknown): number =>
  typeof value === "string"
    ? value.length + 2
    : typeof value === "number" || typeof value === "boolean"
      ? String(value).length
      : 4

/**
 * Estimated `JSON.stringify(value).length`, walking at most a little past
 * PERSISTED_QUERY_MAX_CHARS: anything larger is only known to be too large,
 * which is all the budget needs, so a multi-megabyte page costs a bounded
 * walk rather than a full serialization. Query data is replaced, never
 * mutated, on update, so the answer is cached per object and a write only
 * walks the queries that changed since the last one. Escapes and `toJSON`
 * values (dates) are not modelled; the bound is on the estimate.
 */
export function estimatePersistedChars(value: unknown): number {
  if (value === null || typeof value !== "object") return scalarChars(value)
  const cached = sizeCache.get(value)
  if (cached !== undefined) return cached
  let total = 0
  const stack: unknown[] = [value]
  while (stack.length && total <= PERSISTED_QUERY_MAX_CHARS) {
    const next = stack.pop()
    if (next === null || typeof next !== "object") {
      total += scalarChars(next)
    } else if (Array.isArray(next)) {
      total += 2 + next.length
      for (const item of next) stack.push(item)
    } else {
      total += 2
      for (const [key, item] of Object.entries(next)) {
        if (item === undefined || typeof item === "function") continue
        total += key.length + 4
        stack.push(item)
      }
    }
  }
  sizeCache.set(value, total)
  return total
}

/**
 * The persister's `serialize`: the dehydrated cache with each conversation
 * feed cut to its head page, then fitted into the per-query and total bounds.
 * Everything else about the snapshot (buster, timestamp, query state) is the
 * dehydrated value unchanged, so restore is TanStack's own `hydrate`.
 */
export function boundPersistedClient(client: PersistedClient): PersistedClient {
  const candidates = client.clientState.queries.map((query) => {
    const data = persistedData(query)
    const chars = QUERY_ENVELOPE_CHARS + estimatePersistedChars(data)
    return { query, data, chars }
  })
  // Feeds go last: other queries are small and paint the shell; within each
  // group the most recently updated is the most likely to be on screen.
  candidates.sort(
    (a, b) =>
      Number(isConversationFeed(a.query)) -
        Number(isConversationFeed(b.query)) ||
      b.query.state.dataUpdatedAt - a.query.state.dataUpdatedAt
  )
  const kept = new Set<DehydratedQuery>()
  const data = new Map<DehydratedQuery, unknown>()
  let total = 0
  for (const candidate of candidates) {
    if (candidate.chars > PERSISTED_QUERY_MAX_CHARS) continue
    if (total + candidate.chars > PERSISTED_CACHE_MAX_CHARS) continue
    total += candidate.chars
    kept.add(candidate.query)
    data.set(candidate.query, candidate.data)
  }
  return {
    ...client,
    clientState: {
      ...client.clientState,
      // Keep TanStack's dehydration order; only membership and data differ.
      queries: client.clientState.queries
        .filter((query) => kept.has(query))
        .map((query) =>
          data.get(query) === query.state.data
            ? query
            : { ...query, state: { ...query.state, data: data.get(query) } }
        ),
    },
  }
}

export const serializePersistedClient = (client: PersistedClient): string =>
  JSON.stringify(boundPersistedClient(client))
