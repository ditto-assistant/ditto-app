import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { safeNotificationHref } from "@/lib/nativeNotificationNavigation"

/**
 * Internal notifications. The realtime
 * payload arrives on the `user:<uid>` chat-socket topic as a frame with
 * `type: "notification"`; the same shape is served by the REST list endpoint so
 * a reload rehydrates the badge/list without waiting for a socket frame.
 */
export const NotificationSchema = z.object({
  notificationId: z.string(),
  // Discriminator. Kept as an open string, not an enum: the server can add a
  // kind at any time and an unknown one must degrade to a plain row rather
  // than fail validation and drop the whole frame.
  type: z.string(),
  // `kind` is the explicit forward-looking discriminator the generic inbox
  // sends; it mirrors `type` for every kind the server emits today. Falling
  // back to `type` keeps the existing file-share frames parsing unchanged.
  kind: z.string().optional().default(""),
  actorUid: z.string().optional().default(""),
  actorName: z.string().optional().default(""),
  title: z.string().optional().default(""),
  body: z.string().optional().default(""),
  href: z.string().optional().default(""),
  severity: z.enum(["info", "warning", "critical"]).optional().default("info"),
  artifactId: z.string().optional().default(""),
  resourceType: z.string().optional().default(""),
  resourceId: z.string().optional().default(""),
  // Only the REST projection can establish that a decision is still open.
  actionable: z.boolean().optional(),
  stepRunId: z.string().optional(),
  agentId: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  read: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
  // Entries about one ongoing thing (a workflow's runs) share a key, and the
  // newest speaks for the rest.
  groupKey: z.string().optional(),
  // List it without popping it up.
  quiet: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
})

export type FileNotification = z.infer<typeof NotificationSchema>

/** Resolve socket graph scope before schema defaults erase omitted kgId.
 * Explicit "" is Personal Main; old producers omit it entirely. A graph on
 * the envelope is authoritative only when the payload did not supply one.
 */
export function notificationEventData(event: {
  data?: unknown
  graphID?: string
}): unknown {
  const data = event.data
  if (!data || typeof data !== "object" || Array.isArray(data)) return data
  const payload = data as Record<string, unknown>
  return payload.kgId === undefined && event.graphID !== undefined
    ? { ...payload, kgId: event.graphID }
    : data
}

export const UnreadCountSchema = z.object({
  count: z.number().optional().default(0),
})

export type UnreadCount = z.infer<typeof UnreadCountSchema>

/**
 * `POST /notifications/{id}/read` returns the updated notification object (200
 * with a body). The result is unused by callers, so we accept any JSON body
 * rather than a full schema — the point is not to throw on a present body the
 * way `z.void()` did.
 */
export function markNotificationRead(id: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications/${encodeURIComponent(id)}/read`,
    z.unknown(),
    { method: "POST", body: {} }
  )
}

/** `POST /notifications/read-all` returns `{ ok: true }`. */
export function markAllRead() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/read-all",
    z.object({ ok: z.boolean() }).partial(),
    { method: "POST", body: {} }
  )
}

// ---------------------------------------------------------------------------
// The durable inbox (backend `notifications` feature flag).
//
// `GET /api/v5/notifications` serves the same rows the WS `notification` frame
// announces, so a reload rehydrates the center without waiting for a socket
// frame — and a notification that arrived while the app was closed is still
// there. The REST row uses `id`/`resourceId` where the WS payload uses
// `notificationId`/`artifactId`; `normalizeInboxRow` below is the one place
// that difference is reconciled.
// ---------------------------------------------------------------------------

export const InboxRowSchema = z.object({
  id: z.string(),
  type: z.string(),
  actorUid: z.string().optional().default(""),
  title: z.string().optional().default(""),
  body: z.string().optional().default(""),
  resourceType: z.string().optional().default(""),
  resourceId: z.string().optional().default(""),
  // Only the REST projection can establish that a decision is still open.
  actionable: z.boolean().optional(),
  stepRunId: z.string().optional(),
  agentId: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  readAt: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  read: z.boolean().optional().default(false),
  groupKey: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
})

export type InboxRow = z.infer<typeof InboxRowSchema>

export const InboxListSchema = z.object({
  items: z.array(InboxRowSchema).optional().default([]),
  nextBefore: z.string().optional().default(""),
})

/**
 * Fold a REST inbox row into the same shape the realtime frame delivers, so
 * the store has exactly one entry type regardless of transport. `href`,
 * `actorName` and `severity` live in the row's metadata (the server merges
 * them there on write) rather than as columns.
 */
export function normalizeInboxRow(row: InboxRow): FileNotification {
  const meta = row.metadata ?? {}
  const str = (key: string): string => {
    const value = meta[key]
    return typeof value === "string" ? value : ""
  }
  const severity = str("severity")
  return {
    notificationId: row.id,
    type: row.type,
    kind: str("kind") || row.type,
    actorUid: row.actorUid,
    actorName: str("actorName"),
    title: row.title,
    body: row.body,
    href: safeNotificationHref(meta.href),
    severity:
      severity === "warning" || severity === "critical" ? severity : "info",
    // A file-share row carries the artifact in resourceId; keeping artifactId
    // populated means the existing open-the-file path needs no special case.
    artifactId: row.resourceType === "agent_artifact" ? row.resourceId : "",
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    actionable: row.actionable,
    stepRunId: row.stepRunId,
    agentId: row.agentId,
    kgId: row.kgId,
    read: row.read || row.readAt !== "",
    groupKey: row.groupKey,
    createdAt: row.createdAt,
    metadata: meta,
  }
}

/**
 * `GET /api/v5/notifications` — the durable feed, newest first. `before` is
 * the previous page's `nextBefore`; open decisions only come with page one.
 */
export function listNotifications(limit = 50, before = "") {
  return fetchDittoAPIOrThrow(
    () =>
      before
        ? `/api/v5/notifications?limit=${limit}&before=${encodeURIComponent(before)}`
        : `/api/v5/notifications?limit=${limit}&includePending=true`,
    InboxListSchema
  )
}

/** `GET /api/v5/notifications/unread-count` — every unread row, any page. */
export function getUnreadNotificationCount() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/unread-count",
    UnreadCountSchema
  )
}

/** `DELETE /api/v5/notifications/{id}` — dismiss one row for good. */
export function dismissNotification(id: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications/${encodeURIComponent(id)}`,
    z.object({ ok: z.boolean() }).partial(),
    { method: "DELETE" }
  )
}

/**
 * `DELETE /api/v5/notifications`: dismiss everything up to and including
 * `through`, the createdAt of the newest loaded row. Rows on older pages go
 * too. The server keeps whatever still waits for an answer.
 */
export function clearNotifications(through: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications?through=${encodeURIComponent(through)}`,
    z.object({ ok: z.boolean() }).partial(),
    { method: "DELETE" }
  )
}

export const NotificationPreferencesSchema = z.object({
  // ONLY explicit rows come back. An absent kind means enabled — the client
  // resolves that default from its own kind list, so the server can add a kind
  // without a backfill and without this map growing.
  preferences: z.record(z.string(), z.boolean()).optional().default({}),
})

export type NotificationPreferences = z.infer<
  typeof NotificationPreferencesSchema
>

export function getNotificationPreferences() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/preferences",
    NotificationPreferencesSchema
  )
}

/**
 * PUT is PARTIAL: only the kinds in `preferences` are written, so two toggles
 * racing each other can't clobber one another's unrelated kinds.
 */
export function putNotificationPreferences(
  preferences: Record<string, boolean>
) {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/preferences",
    z.object({ ok: z.boolean() }).partial(),
    { method: "PUT", body: { preferences } }
  )
}

// ---------------------------------------------------------------------------
// Error entries: the drawer copy of an error toast.
//
// `notifyError` files every error it toasts here, so the person can tap it
// later on any of their devices. The body carries ONLY what the toast was
// allowed to show (copy, code, action, where, status, ref). `detail` is the one
// exception, and only for an error raised in the app with no backend ref: it
// goes to the server's error_events row for the ref minted for it, never into
// the entry and never back to any client.
// ---------------------------------------------------------------------------

export type ErrorReport = {
  ref?: string
  title: string
  message: string
  code?: string
  action?: string
  where?: string
  status?: number
  reportable: boolean
  retryable: boolean
  detail?: string
}

const ErrorReportResponseSchema = z.object({
  // Absent when the entry was not stored: the kind is muted, or the
  // notifications rollout is off for this account.
  notification: InboxRowSchema.optional(),
  // The ref sent, or the one minted for an error raised in the app.
  ref: z.string().optional().default(""),
  recorded: z.boolean().optional().default(false),
})

/** `POST /api/v5/notifications/errors` — file one error into the inbox. */
export function reportErrorNotification(report: ErrorReport) {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/errors",
    ErrorReportResponseSchema,
    { method: "POST", body: report }
  )
}
