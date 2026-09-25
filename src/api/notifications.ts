import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Internal notifications (currently file-share notifications). The realtime
 * payload arrives on the `user:<uid>` chat-socket topic as a frame with
 * `type: "notification"`; the same shape is served by the REST list endpoint so
 * a reload rehydrates the badge/list without waiting for a socket frame.
 */
export const NotificationSchema = z.object({
  notificationId: z.string(),
  // Discriminator — only "file_shared" exists today, but keep it open so a new
  // server notification kind degrades gracefully instead of failing validation.
  type: z.string(),
  actorUid: z.string().optional().default(""),
  actorName: z.string().optional().default(""),
  title: z.string().optional().default(""),
  body: z.string().optional().default(""),
  severity: z.enum(["info", "warning", "critical"]).optional().default("info"),
  artifactId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  read: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
})

export type FileNotification = z.infer<typeof NotificationSchema>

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
