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
  artifactId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  read: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
})

export type FileNotification = z.infer<typeof NotificationSchema>

/** Tolerates either `{ notifications: [...] }` or `{ items: [...] }`. */
export const NotificationListSchema = z
  .object({
    notifications: z.array(NotificationSchema).optional(),
    items: z.array(NotificationSchema).optional(),
  })
  .transform((data) => ({
    notifications: data.notifications ?? data.items ?? [],
  }))

export type NotificationList = z.infer<typeof NotificationListSchema>

export const UnreadCountSchema = z.object({
  count: z.number().optional().default(0),
})

export type UnreadCount = z.infer<typeof UnreadCountSchema>

export function listNotifications() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications",
    NotificationListSchema
  )
}

export function getUnreadCount() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/unread-count",
    UnreadCountSchema
  )
}

export function markNotificationRead(id: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications/${encodeURIComponent(id)}/read`,
    z.void(),
    { method: "POST", body: {} }
  )
}

export function markAllRead() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/notifications/read-all",
    z.void(),
    { method: "POST", body: {} }
  )
}
