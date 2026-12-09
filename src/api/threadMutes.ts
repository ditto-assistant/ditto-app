import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const ThreadMuteScopeSchema = z.enum(["until_revoked", "until_time"])
export type ThreadMuteScope = z.infer<typeof ThreadMuteScopeSchema>

export const MutedThreadSchema = z.object({
  sessionId: z.string(),
  source: z.string().default(""),
  sourceThreadId: z.string().optional().default(""),
  label: z.string().default(""),
  reason: z.string().optional().default(""),
  scope: ThreadMuteScopeSchema,
  mutedBy: z.string().default("user"),
  mutedUntil: z.string().nullable().optional(),
  changedAt: z.string(),
  revokedAt: z.string().nullable().optional(),
  active: z.boolean(),
})
export type MutedThread = z.infer<typeof MutedThreadSchema>

export const ListMutedThreadsResponseSchema = z.object({
  mutedThreads: z.array(MutedThreadSchema).default([]),
})

export const MuteThreadResultSchema = z.object({
  mutedThread: MutedThreadSchema,
  auditId: z.string(),
})
export type MuteThreadResult = z.infer<typeof MuteThreadResultSchema>

export const UnmuteThreadResultSchema = z.object({
  sessionId: z.string(),
  source: z.string().optional(),
  sourceThreadId: z.string().optional(),
  label: z.string().optional(),
  auditId: z.string(),
  unmuted: z.boolean(),
})
export type UnmuteThreadResult = z.infer<typeof UnmuteThreadResultSchema>

export const ThreadMuteAuditEntrySchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  source: z.string().optional().default(""),
  sourceThreadId: z.string().optional().default(""),
  label: z.string().optional().default(""),
  action: z.enum(["muted", "snoozed", "unmuted", "expired"]),
  actor: z.enum(["user", "agent", "system"]),
  scope: ThreadMuteScopeSchema,
  mutedUntil: z.string().nullable().optional(),
  reason: z.string().optional().default(""),
  createdAt: z.string(),
})
export type ThreadMuteAuditEntry = z.infer<typeof ThreadMuteAuditEntrySchema>

export const ListThreadMuteAuditResponseSchema = z.object({
  entries: z.array(ThreadMuteAuditEntrySchema).default([]),
})

export type MuteThreadRequest = {
  sessionId?: string
  source?: string
  sourceThreadId?: string
  label?: string
  scope: ThreadMuteScope
  mutedUntil?: string
  durationMinutes?: number
  reason?: string
}

const mutedThreadsURL = (uid: string) =>
  `/api/v5/users/${encodeURIComponent(uid)}/muted-threads`

export function listMutedThreads(
  options: { source?: string; includeExpired?: boolean; limit?: number } = {},
  user?: User
): Promise<Result<MutedThread[]>> {
  const params = new URLSearchParams()
  if (options.source?.trim()) params.set("source", options.source.trim())
  if (options.includeExpired) params.set("include_expired", "true")
  if (options.limit) params.set("limit", String(options.limit))
  const qs = params.toString()
  return fetchDittoAPI(
    (uid: string) => `${mutedThreadsURL(uid)}${qs ? `?${qs}` : ""}`,
    ListMutedThreadsResponseSchema,
    { method: "GET", user }
  ).then((res) => (res.err ? res : { ok: res.ok?.mutedThreads ?? [] }))
}

export function muteThread(
  input: MuteThreadRequest,
  user?: User
): Promise<Result<MuteThreadResult>> {
  return fetchDittoAPI(mutedThreadsURL, MuteThreadResultSchema, {
    method: "POST",
    body: input,
    user,
  })
}

export function unmuteThread(
  sessionId: string,
  reason?: string,
  user?: User
): Promise<Result<UnmuteThreadResult>> {
  const qs = reason?.trim()
    ? `?reason=${encodeURIComponent(reason.trim())}`
    : ""
  return fetchDittoAPI(
    (uid: string) =>
      `${mutedThreadsURL(uid)}/${encodeURIComponent(sessionId)}${qs}`,
    UnmuteThreadResultSchema,
    { method: "DELETE", user }
  )
}

export function listThreadMuteAudit(
  options: { sessionId?: string; limit?: number } = {},
  user?: User
): Promise<Result<ThreadMuteAuditEntry[]>> {
  const params = new URLSearchParams()
  if (options.sessionId?.trim())
    params.set("session_id", options.sessionId.trim())
  if (options.limit) params.set("limit", String(options.limit))
  const qs = params.toString()
  return fetchDittoAPI(
    (uid: string) => `${mutedThreadsURL(uid)}/audit${qs ? `?${qs}` : ""}`,
    ListThreadMuteAuditResponseSchema,
    { method: "GET", user }
  ).then((res) => (res.err ? res : { ok: res.ok?.entries ?? [] }))
}
