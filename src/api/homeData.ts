import type { User } from "firebase/auth"
import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import {
  type HomeDataRequest,
  HomeDataRequestSchema,
  type HomeDataset,
  HomeDatasetSchema,
  HomeTimezoneSchema,
  normalizeHomeMemoryBuckets,
} from "@/lib/homeDataRequests"
import { projectHomeMemoryCounts } from "@/lib/homeProjection"

type Unavailable = Extract<HomeDataset, { status: "unavailable" }>["reason"]
class DataUnavailable extends Error {
  constructor(readonly reason: Unavailable) {
    super(reason)
  }
}
const instant = z.string().datetime({ offset: true })
const statuses = z.enum([
  "ready",
  "not_connected",
  "disabled",
  "reconnect_required",
])
const statusSchema = z.object({
  scope: z.literal("personal_account"),
  status: statuses,
  fetchedAt: instant,
})
const accountsSchema = z.object({
  isConnected: z.boolean(),
  calendarEnabled: z.boolean(),
  accounts: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        email: z.string().max(320),
        nickname: z.string().max(160).optional(),
        isPrimary: z.boolean(),
      })
    )
    .max(40),
})
export type HomeCalendarAccount = z.infer<
  typeof accountsSchema
>["accounts"][number]
const calendarsSchema = statusSchema.extend({
  accountId: z.string(),
  calendars: z
    .array(
      z.object({
        id: z.string().min(1).max(320),
        title: z.string().max(500),
        timezone: HomeTimezoneSchema,
        primary: z.boolean(),
        accessRole: z.string().max(80),
      })
    )
    .max(100),
  truncated: z.boolean(),
})
const selectedAccountsSchema = statusSchema.extend({
  accounts: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        primary: z.boolean(),
        selected: z.boolean(),
        email: z.string().max(320).optional(),
        nickname: z.string().max(160).optional(),
      })
    )
    .max(40),
})
const eventDate = z
  .object({
    dateTime: instant.optional(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    timeZone: z.string().optional(),
  })
  .refine((value) => Boolean(value.dateTime) !== Boolean(value.date))
const calendarSchema = statusSchema.extend({
  accountId: z.string(),
  calendarId: z.string(),
  timezone: HomeTimezoneSchema,
  from: instant,
  to: instant,
  events: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().max(500),
        start: eventDate,
        end: eventDate,
        status: z.enum(["confirmed", "tentative", "cancelled"]),
        sourceUrl: z.string().max(2_000).optional(),
      })
    )
    .max(40),
  truncated: z.boolean(),
})
const memorySchema = z.object({
  kgID: z.string(),
  timezone: HomeTimezoneSchema,
  from: instant,
  to: instant,
  fetchedAt: instant,
  bucket: z.enum(["day", "week", "month"]),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  firstAt: instant.optional(),
  lastAt: instant.optional(),
  buckets: z
    .array(
      z.object({
        key: z.string(),
        count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })
    )
    .max(80),
  measure: z.literal("recorded_memory_pairs"),
  complete: z.literal(true),
})

async function readJSON(
  user: User,
  backendURL: string,
  path: string,
  signal: AbortSignal
): Promise<unknown> {
  signal.throwIfAborted()
  if (getAPIBaseURL() !== backendURL)
    throw new DOMException("Backend changed", "AbortError")
  const response = await fetchWithDittoHeadersForUser(
    user,
    `${backendURL}${path}`,
    { method: "GET", headers: { Accept: "application/json" }, signal }
  )
  signal.throwIfAborted()
  if (getAPIBaseURL() !== backendURL)
    throw new DOMException("Backend changed", "AbortError")
  if (!response.ok) {
    const reason: Unavailable =
      response.status === 401
        ? "sign_in"
        : response.status === 403
          ? "forbidden"
          : response.status === 404 || response.status === 501
            ? "not_supported"
            : "unavailable"
    // Error bodies can contain private provider text; never parse or display them.
    await response.body?.cancel()
    throw new DataUnavailable(reason)
  }
  const reader = response.body?.getReader()
  if (!reader) throw new DataUnavailable("invalid_response")
  let bytes = 0
  let text = ""
  const decoder = new TextDecoder()
  try {
    while (true) {
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 200_000) {
        await reader.cancel()
        throw new DataUnavailable("invalid_response")
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  try {
    signal.throwIfAborted()
    if (getAPIBaseURL() !== backendURL)
      throw new DOMException("Backend changed", "AbortError")
    return JSON.parse(text)
  } catch (error) {
    if (error instanceof DOMException) throw error
    throw new DataUnavailable("invalid_response")
  }
}

/** Metadata only; never Calendar event contents. Bound to the captured principal. */
export async function getHomeCalendarAccounts(input: {
  user: User
  signal: AbortSignal
  backendURL?: string
}): Promise<HomeCalendarAccount[]> {
  const backendURL = input.backendURL ?? getAPIBaseURL()
  const data = accountsSchema.parse(
    await readJSON(
      input.user,
      backendURL,
      `/api/v4/users/${encodeURIComponent(input.user.uid)}/google/status`,
      input.signal
    )
  )
  if (!data.isConnected || !data.accounts.length)
    throw new DataUnavailable("not_connected")
  if (!data.calendarEnabled) throw new DataUnavailable("disabled")
  return data.accounts
}

const messages: Record<Unavailable, string> = {
  not_connected: "Connect Google Calendar to see your schedule here.",
  disabled:
    "Enable Calendar for your connected Google account to see your schedule.",
  reconnect_required:
    "Reconnect Google Calendar before checking your schedule.",
  not_supported:
    "This Home data feature is not available on the current backend yet.",
  forbidden:
    "This data is not available in the current space. Calendar belongs to your personal account.",
  unavailable: "This data could not be refreshed. Try again shortly.",
  selection_required:
    "Choose a connected account and calendar before continuing.",
  invalid_response:
    "The data response could not be verified. Try refreshing it.",
  sign_in: "Sign in again to refresh this data.",
}

/** Only allowlisted GETs; no arbitrary tool, endpoint, or model-supplied credentials. */
export async function requestHomeData(input: {
  user: User
  graphId: string
  request: HomeDataRequest
  signal: AbortSignal
  backendURL?: string
}): Promise<HomeDataset> {
  const request = HomeDataRequestSchema.parse(input.request)
  const backendURL = input.backendURL ?? getAPIBaseURL()
  const principal = input.user.uid
  if (!principal) throw new DataUnavailable("sign_in")
  const controller = new AbortController()
  const cancel = () => controller.abort(input.signal.reason)
  input.signal.throwIfAborted()
  input.signal.addEventListener("abort", cancel, { once: true })
  const timeout = setTimeout(
    () =>
      controller.abort(new DOMException("Home data timed out", "TimeoutError")),
    20_000
  )
  const base = {
    id: `dataset:${crypto.randomUUID()}`,
    requestId: request.id,
    request,
    scopeKey: JSON.stringify([principal, input.graphId, backendURL]),
    fetchedAt: new Date().toISOString(),
    from: request.from,
    to: request.to,
    timezone: request.timezone,
  }
  const params = new URLSearchParams({
    from: request.from,
    to: request.to,
    graph: input.graphId,
  })
  const validRange = (from: string, to: string) =>
    Date.parse(from) === Date.parse(request.from) &&
    Date.parse(to) === Date.parse(request.to)
  try {
    if (request.kind === "memory_stats") {
      params.set("tz", request.timezone)
      params.set("bucket", request.bucket)
      const data = memorySchema.parse(
        await readJSON(
          input.user,
          backendURL,
          `/api/v5/home/memory-stats?${params}`,
          controller.signal
        )
      )
      const canonical =
        input.graphId === "" || input.graphId === "main"
          ? `user_memories_${principal}`
          : input.graphId
      if (
        data.kgID !== canonical ||
        data.timezone !== request.timezone ||
        data.bucket !== request.bucket ||
        !validRange(data.from, data.to)
      )
        throw new DataUnavailable("invalid_response")
      if (
        new Set(data.buckets.map((entry) => entry.key)).size !==
        data.buckets.length
      )
        throw new DataUnavailable("invalid_response")
      let buckets: typeof data.buckets
      try {
        buckets = normalizeHomeMemoryBuckets(data)
      } catch {
        throw new DataUnavailable("invalid_response")
      }
      const dataset = HomeDatasetSchema.parse({
        ...base,
        kind: "memory_stats",
        status: "ready",
        scope: "graph",
        graphId: data.kgID,
        timezone: data.timezone,
        fetchedAt: data.fetchedAt,
        bucket: data.bucket,
        total: data.total,
        firstAt: data.firstAt,
        lastAt: data.lastAt,
        buckets,
        measure: data.measure,
        complete: true,
      })
      if (dataset.status !== "ready" || dataset.kind !== "memory_stats")
        throw new DataUnavailable("invalid_response")
      if (request.forecastDays || request.forecastPeriod) {
        const projection = projectHomeMemoryCounts(
          dataset,
          request.forecastDays ?? 31,
          new Date(),
          request.forecastPeriod === "next_month"
        )
        return HomeDatasetSchema.parse({
          ...dataset,
          ...(projection
            ? { projection }
            : {
                projectionUnavailable:
                  "A projection needs at least 14 complete recent days (28 for a month) ending today. No forecast was generated.",
              }),
        })
      }
      return dataset
    }
    // Calendar may not bleed into a shared graph, even while resolving metadata.
    if (
      input.graphId &&
      input.graphId !== "main" &&
      input.graphId !== `user_memories_${principal}`
    )
      throw new DataUnavailable("forbidden")
    const rawAccounts = await readJSON(
      input.user,
      backendURL,
      "/api/v5/home/calendar/accounts",
      controller.signal
    )
    const accountStatus = statusSchema.parse(rawAccounts)
    if (accountStatus.status !== "ready")
      throw new DataUnavailable(accountStatus.status)
    const accounts = selectedAccountsSchema.parse(rawAccounts).accounts
    const account = request.accountId
      ? accounts.find((entry) => entry.id === request.accountId)
      : accounts.find((entry) => entry.selected)
    if (!account) throw new DataUnavailable("selection_required")
    const calendarParams = new URLSearchParams({
      accountId: account.id,
      graph: input.graphId,
    })
    const raw = await readJSON(
      input.user,
      backendURL,
      `/api/v5/home/calendar/calendars?${calendarParams}`,
      controller.signal
    )
    const envelope = statusSchema.parse(raw)
    if (envelope.status !== "ready") throw new DataUnavailable(envelope.status)
    const calendars = calendarsSchema.parse(raw)
    if (calendars.accountId !== account.id)
      throw new DataUnavailable("invalid_response")
    const namedCalendars = request.calendarName
      ? calendars.calendars.filter(
          (entry) =>
            entry.title.toLocaleLowerCase() ===
            request.calendarName!.toLocaleLowerCase()
        )
      : []
    const calendar = request.calendarId
      ? calendars.calendars.find((entry) => entry.id === request.calendarId)
      : request.calendarName
        ? namedCalendars.length === 1
          ? namedCalendars[0]
          : undefined
        : calendars.calendars.find((entry) => entry.primary)
    if (!calendar) throw new DataUnavailable("selection_required")
    params.set("accountId", account.id)
    params.set("calendarId", calendar.id)
    params.set("limit", "40")
    if (request.q) params.set("q", request.q)
    const rawEvents = await readJSON(
      input.user,
      backendURL,
      `/api/v5/home/calendar/events?${params}`,
      controller.signal
    )
    const eventsStatus = statusSchema.parse(rawEvents)
    if (eventsStatus.status !== "ready")
      throw new DataUnavailable(eventsStatus.status)
    const data = calendarSchema.parse(rawEvents)
    if (
      data.accountId !== account.id ||
      data.calendarId !== calendar.id ||
      !validRange(data.from, data.to)
    )
      throw new DataUnavailable("invalid_response")
    if (
      new Set(data.events.map((entry) => entry.id)).size !== data.events.length
    )
      throw new DataUnavailable("invalid_response")
    const events = data.events.map((event) => ({
      id: event.id,
      title: event.title,
      startAt: event.start.date ?? event.start.dateTime!,
      endAt: event.end.date ?? event.end.dateTime!,
      allDay: Boolean(event.start.date),
      status: event.status,
      ...(event.sourceUrl ? { sourceUrl: event.sourceUrl } : {}),
    }))
    return HomeDatasetSchema.parse({
      ...base,
      request: { ...request, accountId: account.id, calendarId: calendar.id },
      kind: "calendar",
      status: "ready",
      scope: "personal_account",
      accountId: account.id,
      calendarId: calendar.id,
      accountLabel: account.nickname || account.email || account.id,
      calendarLabel: calendar.title || calendar.id,
      timezone: data.timezone,
      fetchedAt: data.fetchedAt,
      events,
      complete: !data.truncated,
      truncated: data.truncated,
    })
  } catch (cause) {
    input.signal.throwIfAborted()
    if (
      getAPIBaseURL() !== backendURL ||
      (cause instanceof DOMException && cause.name === "AbortError")
    )
      throw cause
    const reason =
      cause instanceof DataUnavailable
        ? cause.reason
        : cause instanceof z.ZodError
          ? "invalid_response"
          : "unavailable"
    const action =
      reason === "not_connected" ||
      reason === "disabled" ||
      reason === "reconnect_required"
        ? "connect_calendar"
        : reason === "selection_required"
          ? "choose_calendar"
          : reason === "sign_in"
            ? "sign_in"
            : "retry"
    return HomeDatasetSchema.parse({
      ...base,
      kind: request.kind,
      status: "unavailable",
      reason,
      message: messages[reason],
      action,
    })
  } finally {
    clearTimeout(timeout)
    input.signal.removeEventListener("abort", cancel)
  }
}
