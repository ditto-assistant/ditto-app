import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Account schemas ---

/** Status of a user's Ditto Admin account, from GET /api/v5/admin/account. */
export const AdminAccountSchema = z.object({
  enabled: z.boolean().default(false),
  /** Stable slug for the admin org, immutable once enabled. */
  adminID: z.string().optional().default(""),
  /**
   * The company UUID the org maps to (the dev-org is a kind='personal' company).
   * Bridges the Developer placard to the canonical editor at
   * Settings → Companies (deep-linked via ?company=<companyID>).
   */
  companyID: z.string().optional().default(""),
  /** Renameable display/org name (distinct from the user's Ditto handle). */
  name: z.string().optional().default(""),
  enabledAt: z.coerce.date().optional().nullable(),
  freeUntil: z.coerce.date().optional().nullable(),
})

export type AdminAccount = z.infer<typeof AdminAccountSchema>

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

// --- Account API functions ---

export function getAdminAccount(): Promise<Result<AdminAccount>> {
  return fetchDittoAPI("/api/v5/admin/account", AdminAccountSchema)
}

export function enableAdminAccount(input: {
  name: string
}): Promise<Result<AdminAccount>> {
  return fetchDittoAPI("/api/v5/admin/account/enable", AdminAccountSchema, {
    method: "POST",
    body: input,
  })
}

export function renameAdminAccount(input: {
  name: string
}): Promise<Result<AdminAccount>> {
  return fetchDittoAPI("/api/v5/admin/account", AdminAccountSchema, {
    method: "PATCH",
    body: input,
  })
}

export function disableAdminAccount(): Promise<Result<AdminAccount>> {
  return fetchDittoAPI("/api/v5/admin/account/disable", AdminAccountSchema, {
    method: "POST",
  })
}

/**
 * Renames the org's stable slug (its org ID) in place. The slug used to be
 * immutable; this lets the user change it without a delete+recreate. Because it's
 * the same org row, the free-trial window is preserved. Server normalizes to
 * [a-z0-9-] and 409s if another account already holds the slug.
 */
export function renameAdminSlug(input: {
  slug: string
}): Promise<Result<AdminAccount>> {
  return fetchDittoAPI("/api/v5/admin/account/slug", AdminAccountSchema, {
    method: "PATCH",
    body: input,
  })
}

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
