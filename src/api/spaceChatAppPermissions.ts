import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const SpaceChatAppReadPermissionSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  spaceName: z.string(),
  app: z.string(),
  appName: z.string(),
  grantMode: z.enum(["once", "always"]),
  sessionId: z.string().nullish(),
  useCount: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  lastUsedAt: z.string().nullish(),
  expiresAt: z.string().nullish(),
})

export type SpaceChatAppReadPermission = z.infer<
  typeof SpaceChatAppReadPermissionSchema
>

const ListSpaceChatAppReadPermissionsResponseSchema = z.object({
  permissions: z.array(SpaceChatAppReadPermissionSchema).default([]),
})

const RevokeSpaceChatAppReadPermissionResponseSchema = z.object({
  revoked: z.boolean(),
  id: z.string(),
})

export const SpaceChatAppReadAuditEntrySchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  spaceName: z.string(),
  app: z.string(),
  appName: z.string(),
  actorUid: z.string(),
  actorName: z.string().nullish().catch(undefined),
  grantMode: z.string(),
  readKind: z.string(),
  toolName: z.string().nullish(),
  createdAt: z.string(),
})

export type SpaceChatAppReadAuditEntry = z.infer<
  typeof SpaceChatAppReadAuditEntrySchema
>

const ListSpaceChatAppReadAuditResponseSchema = z.object({
  entries: z.array(SpaceChatAppReadAuditEntrySchema).default([]),
})

export const spaceChatAppPermissionsQueryKey = (uid: string | undefined) =>
  ["spaceChatAppPermissions", uid ?? ""] as const

export const spaceChatAppReadAuditQueryKey = (uid: string | undefined) =>
  ["spaceChatAppReadAudit", uid ?? ""] as const

export async function listSpaceChatAppPermissions(): Promise<
  Result<SpaceChatAppReadPermission[]>
> {
  const res = await fetchDittoAPI(
    "/api/v5/space-chat-app-permissions",
    ListSpaceChatAppReadPermissionsResponseSchema
  )
  if (res.err) return res
  return { ok: res.ok.permissions, err: undefined }
}

export function revokeSpaceChatAppPermission(
  permissionId: string
): Promise<Result<{ revoked: boolean; id: string }>> {
  return fetchDittoAPI(
    `/api/v5/space-chat-app-permissions/${encodeURIComponent(permissionId)}`,
    RevokeSpaceChatAppReadPermissionResponseSchema,
    { method: "DELETE" }
  )
}

export async function listSpaceChatAppReadAudit(
  limit = 50
): Promise<Result<SpaceChatAppReadAuditEntry[]>> {
  const res = await fetchDittoAPI(
    `/api/v5/space-chat-app-permissions/audit?limit=${encodeURIComponent(String(limit))}`,
    ListSpaceChatAppReadAuditResponseSchema
  )
  if (res.err) return res
  return { ok: res.ok.entries, err: undefined }
}
