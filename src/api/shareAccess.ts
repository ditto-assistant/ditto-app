import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const ShareAccessGrantSchema = z.object({
  id: z.coerce.string(),
  share_id: z.string().optional().nullable().default(""),
  granted_to_user_id: z.string().optional().nullable(),
  granted_to_email: z.string().optional().nullable(),
  granted_to_group_id: z.string().optional().nullable(),
  permission: z.string().optional().nullable().default("view"),
  created_at: z.string().optional().nullable().default(""),
})

export type ShareAccessGrant = z.infer<typeof ShareAccessGrantSchema>

export const ShareAccessGrantsSchema = z.array(ShareAccessGrantSchema)

// ============================================================================
// Share Access API ("specific friends" grants on a published share)
// ============================================================================

/**
 * List the access grants on a share
 * @example
 * const grants = await listShareAccess("share-123")
 */
export async function listShareAccess(shareId: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/shares/${encodeURIComponent(shareId)}/access`
  return await fetchDittoAPIOrThrow(url, ShareAccessGrantsSchema)
}

/**
 * Grant a friend (by username, or by uid when they have no username) or a
 * Space view access to a share
 * @example
 * const grant = await grantShareAccess("share-123", { username: "mayarivera" })
 */
export async function grantShareAccess(
  shareId: string,
  subject: { username?: string; userId?: string; groupId?: string }
) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/shares/${encodeURIComponent(shareId)}/access`
  return await fetchDittoAPIOrThrow(url, ShareAccessGrantSchema, {
    method: "POST",
    body: { ...subject, permission: "view" },
  })
}

/**
 * Revoke a previously granted share access
 * @example
 * await revokeShareAccess("share-123", "access-1")
 */
export async function revokeShareAccess(shareId: string, accessId: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/shares/${encodeURIComponent(shareId)}/access/${encodeURIComponent(accessId)}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}
