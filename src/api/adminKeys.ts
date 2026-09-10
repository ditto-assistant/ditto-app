import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Key schemas ---

/** One grantable scope, from GET /api/v5/admin/scopes. */
export const AdminScopeSchema = z.object({
  key: z.string(),
  resource: z.string(),
  action: z.enum(["read", "write"]),
  description: z.string(),
})

export const AdminScopeCatalogSchema = z.object({
  scopes: z.array(AdminScopeSchema),
  /** The superscope that grants everything (typically "*"). */
  all: z.string(),
})

/** Metadata view of an admin API key (never includes the plaintext). */
export const AdminKeySchema = z.object({
  id: z.number(),
  name: z.string().default(""),
  scopes: z.array(z.string()).default([]),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().optional().nullable(),
  revokedAt: z.coerce.date().optional().nullable(),
  revoked: z.boolean().default(false),
})

export const AdminKeyListResponseSchema = z.object({
  keys: z.array(AdminKeySchema).default([]),
})

/** Create response: the metadata plus the plaintext key, shown ONCE. */
export const CreateAdminKeyResponseSchema = AdminKeySchema.extend({
  key: z.string(),
})

export const RevokeAdminKeyResponseSchema = z.object({
  id: z.number(),
  revoked: z.boolean(),
})

// --- Types ---

export type AdminScope = z.infer<typeof AdminScopeSchema>
export type AdminScopeCatalog = z.infer<typeof AdminScopeCatalogSchema>
export type AdminKey = z.infer<typeof AdminKeySchema>
export type AdminKeyListResponse = z.infer<typeof AdminKeyListResponseSchema>
export type CreateAdminKeyResponse = z.infer<
  typeof CreateAdminKeyResponseSchema
>

// --- Key API functions ---

export function listAdminScopes(): Promise<Result<AdminScopeCatalog>> {
  return fetchDittoAPI("/api/v5/admin/scopes", AdminScopeCatalogSchema)
}

export function listAdminKeys(
  appId: string
): Promise<Result<AdminKeyListResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/keys`,
    AdminKeyListResponseSchema
  )
}

export function createAdminKey(
  appId: string,
  input: {
    name: string
    scopes: string[]
  }
): Promise<Result<CreateAdminKeyResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/keys`,
    CreateAdminKeyResponseSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function updateAdminKey(
  appId: string,
  id: number,
  updates: { name?: string; scopes?: string[] }
): Promise<Result<AdminKey>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/keys/${id}`,
    AdminKeySchema,
    {
      method: "PATCH",
      body: updates,
    }
  )
}

export function revokeAdminKey(
  appId: string,
  id: number
): Promise<Result<z.infer<typeof RevokeAdminKeyResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/keys/${id}/revoke`,
    RevokeAdminKeyResponseSchema,
    { method: "POST" }
  )
}
