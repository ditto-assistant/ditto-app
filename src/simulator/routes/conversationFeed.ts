/**
 * The bounded v5 conversation feed and its lazy reads (DITTO-2802), served
 * from the same thread stores and large-space corpus as the v2 history mock.
 * The projection itself lives in ../conversationFeed.ts; this file is request
 * validation and the error envelope (go-kit errs: status, message, code,
 * action, ref), matching backend pkg/api/v5/conversation_feed.go.
 */
import type { Memory } from "@/types/memory"
import {
  activityPage,
  assembleFeedPage,
  FEED_BUDGETS,
  FeedRequestError,
  type FeedSide,
  partRead,
  partsPage,
  recallFor,
  simulatorPairRevision,
  utf8Length,
} from "../conversationFeed"
import {
  findSimulatorConversationPair,
  listSimulatorConversations,
} from "../mockChatState"
import { reply, route, type SimulatorRoute } from "./router"

let refCounter = 0
const failure = (
  status: number,
  code: string,
  message: string,
  action?: string
) =>
  reply(
    {
      status,
      message,
      code,
      ...(action ? { action } : {}),
      retryable: status === 409 || status >= 500,
      ref: `sim-ref-${++refCounter}`,
    },
    status
  )
const fromError = (error: unknown) => {
  if (error instanceof FeedRequestError)
    return failure(
      error.status,
      error.code,
      error.message,
      error.status === 409
        ? "retry"
        : error.status === 400
          ? "fix_input"
          : undefined
    )
  throw error
}

const feedInvalid = () =>
  failure(
    400,
    "conversation_feed_invalid",
    "Choose valid conversation options.",
    "fix_input"
  )
const partInvalid = () =>
  failure(
    400,
    "conversation_part_invalid",
    "Choose a valid part of this conversation.",
    "fix_input"
  )
const notFound = () =>
  failure(404, "conversation_not_found", "This conversation is unavailable.")
const changed = () =>
  failure(
    409,
    "conversation_changed",
    "This conversation changed. Reload it.",
    "retry"
  )

/** `graph`/`kg`: both may be sent only when they agree; empty is invalid. */
function graphSelectorValid(query: URLSearchParams): boolean {
  if (!query.has("kg") && !query.has("graph")) return true
  const kg = (query.has("kg") ? query.get("kg") : query.get("graph"))!.trim()
  if (
    query.has("kg") &&
    query.has("graph") &&
    kg !== query.get("graph")!.trim()
  )
    return false
  return kg !== ""
}

/** Integer query parameter within [lo, hi]; undefined when malformed. */
function intParam(
  query: URLSearchParams,
  name: string,
  fallback: number,
  lo: number,
  hi: number
): number | undefined {
  if (!query.has(name)) return fallback
  const raw = query.get(name)!
  if (!/^-?\d+$/.test(raw)) return undefined
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= lo && n <= hi ? n : undefined
}

function sideParam(query: URLSearchParams): FeedSide | undefined {
  const side = query.get("side") ?? ""
  return side === "" || side === "output"
    ? "output"
    : side === "input"
      ? "input"
      : undefined
}

/** Authorize-and-read for the pair routes: options, then the pair, then revision. */
function pairFor(
  params: Record<string, string>,
  query: URLSearchParams,
  valid: boolean
): { memory: Memory } | { failure: ReturnType<typeof failure> } {
  const pairID = params.pairID ?? ""
  const revision = query.get("revision")
  if (
    !valid ||
    !pairID ||
    utf8Length(pairID) > 256 ||
    !graphSelectorValid(query) ||
    (query.has("revision") && !/^-?\d+$/.test(revision ?? ""))
  )
    return { failure: partInvalid() }
  const memory = findSimulatorConversationPair(pairID)
  if (!memory) return { failure: notFound() }
  if (query.has("revision") && revision !== simulatorPairRevision(memory.id))
    return { failure: changed() }
  return { memory }
}

/**
 * `?simFeedV5=0` serves the simulator as a backend from before the v5 feed:
 * the route answers the router's own 404, so the app's v2 fallback runs.
 * Kept in sessionStorage like the other simulator switches.
 */
function feedV5Disabled(): boolean {
  if (typeof window === "undefined") return false
  try {
    const value = new URLSearchParams(window.location.search).get("simFeedV5")
    if (value !== null)
      window.sessionStorage.setItem("ditto.simulator.feedV5", value)
    return window.sessionStorage.getItem("ditto.simulator.feedV5") === "0"
  } catch {
    return false
  }
}

/** The router's own answer for a route this backend does not have. */
const missingRoute = () => reply("404 page not found", 404)

/**
 * The backend's connector-private filter (memory_runtime_queries.sql,
 * `exclude_connector_batches`): imported connector transcripts (`source`
 * `chat:*`) are context, not private agent turns, unless the turn is
 * explicitly `connector_private`. The simulator's memories carry no device id,
 * so only the source half of that rule applies. The filter runs before
 * pagination and the cursor counts filtered rows, so no row is skipped or
 * repeated across pages.
 */
const isConnectorBatch = (memory: Memory): boolean =>
  memory.source !== "connector_private" &&
  (memory.source ?? "").startsWith("chat:")

function connectorPrivateWindow(
  sessionID: string,
  offset: number,
  want: number
): { items: Memory[]; nextCursor: string } {
  const kept: Memory[] = []
  let raw = 0
  let more = true
  while (more && kept.length < offset + want) {
    const page = listSimulatorConversations(
      sessionID,
      new URLSearchParams({ limit: "50", cursor: String(raw) })
    )
    for (const memory of page.items)
      if (!isConnectorBatch(memory)) kept.push(memory)
    raw += page.items.length
    more = page.items.length > 0 && !!page.nextCursor
  }
  return {
    items: kept.slice(offset, offset + want),
    nextCursor: more ? "more" : "",
  }
}

export const conversationFeedRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/users/:userID/conversations", ({ query }) => {
    if (feedV5Disabled()) return missingRoute()
    const limit = intParam(
      query,
      "limit",
      FEED_BUDGETS.defaultLimit,
      1,
      FEED_BUDGETS.maxFeedLimit
    )
    const cursor = query.get("cursor") ?? ""
    const session = query.get("session_id") ?? ""
    if (
      limit === undefined ||
      utf8Length(cursor) > FEED_BUDGETS.maxCursorBytes ||
      (cursor !== "" && !/^\d+$/.test(cursor)) ||
      utf8Length(session) > 1024 ||
      !graphSelectorValid(query)
    )
      return feedInvalid()
    const exclude = query.get("excludeConnectorBatches") ?? ""
    if (exclude !== "" && exclude !== "true" && exclude !== "false")
      return failure(
        400,
        "conversation_feed_connector_scope",
        "Choose a connected chat to view its private conversation.",
        "fix_input"
      )
    const offset = cursor ? Number(cursor) : 0
    const sessionID = session || "main"
    // One extra row: the server compares Router snapshots across the page
    // boundary, and it tells us whether more pages exist.
    const window =
      exclude === "true"
        ? connectorPrivateWindow(sessionID, offset, limit + 1)
        : listSimulatorConversations(
            sessionID,
            new URLSearchParams({
              limit: String(limit + 1),
              cursor: String(offset),
            })
          )
    // A cursor past the end is unknown to this thread.
    if (offset > 0 && window.items.length === 0) return feedInvalid()
    const items = window.items.slice(0, limit)
    return assembleFeedPage(
      items,
      window.items[limit],
      offset,
      window.items.length > limit || !!window.nextCursor
    )
  }),
  route(
    "GET",
    "/api/v5/users/:userID/conversations/:pairID/parts",
    ({ params, query }) => {
      if (feedV5Disabled()) return missingRoute()
      const side = sideParam(query)
      const limit = intParam(
        query,
        "limit",
        FEED_BUDGETS.defaultPartsLimit,
        1,
        FEED_BUDGETS.maxPartsPerSide
      )
      const before = intParam(query, "before", -1, 0, 1 << 30)
      const pair = pairFor(
        params,
        query,
        !!side && limit !== undefined && before !== undefined
      )
      if ("failure" in pair) return pair.failure
      return partsPage(
        pair.memory,
        side!,
        before! < 0 ? undefined : before,
        limit!
      )
    }
  ),
  route(
    "GET",
    "/api/v5/users/:userID/conversations/:pairID/parts/:index",
    ({ params, query }) => {
      if (feedV5Disabled()) return missingRoute()
      const side = sideParam(query)
      const index = /^\d+$/.test(params.index ?? "") ? Number(params.index) : -1
      const offset = intParam(query, "offset", 0, 0, 2 ** 31 - 1)
      const pair = pairFor(
        params,
        query,
        !!side && index >= 0 && offset !== undefined
      )
      if ("failure" in pair) return pair.failure
      try {
        return partRead(pair.memory, side!, index, offset!)
      } catch (error) {
        return fromError(error)
      }
    }
  ),
  route(
    "GET",
    "/api/v5/users/:userID/conversations/:pairID/recall",
    ({ params, query }) => {
      if (feedV5Disabled()) return missingRoute()
      const pair = pairFor(params, query, true)
      if ("failure" in pair) return pair.failure
      return recallFor(pair.memory)
    }
  ),
  route(
    "GET",
    "/api/v5/users/:userID/conversations/:pairID/activity",
    ({ params, query }) => {
      if (feedV5Disabled()) return missingRoute()
      const limit = intParam(
        query,
        "limit",
        FEED_BUDGETS.activityDefaultLimit,
        1,
        FEED_BUDGETS.activityMaxLimit
      )
      if (limit === undefined || !graphSelectorValid(query))
        return failure(
          400,
          "activity_invalid",
          "Choose valid activity page options.",
          "fix_input"
        )
      const memory = findSimulatorConversationPair(params.pairID ?? "")
      if (!memory)
        return failure(
          404,
          "activity_not_found",
          "This saved activity is unavailable."
        )
      try {
        return activityPage(
          memory,
          (query.get("graph") ?? query.get("kg") ?? "").trim(),
          simulatorPairRevision(memory.id),
          {
            limit,
            query: query.get("q") ?? undefined,
            cursor: query.get("cursor") ?? undefined,
          }
        )
      } catch (error) {
        return fromError(error)
      }
    }
  ),
]
