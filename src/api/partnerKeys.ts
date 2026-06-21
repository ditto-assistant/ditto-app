import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// --- Schemas ---

/** One grantable scope, from GET /api/v5/partner/scopes. */
export const PartnerScopeSchema = z.object({
  key: z.string(),
  resource: z.string(),
  action: z.enum(["read", "write"]),
  description: z.string(),
})

export const PartnerScopeCatalogSchema = z.object({
  scopes: z.array(PartnerScopeSchema),
  /** The superscope that grants everything (typically "*"). */
  all: z.string(),
})

/** Metadata view of a partner API key (never includes the plaintext). */
export const PartnerKeySchema = z.object({
  id: z.number(),
  name: z.string().default(""),
  scopes: z.array(z.string()).default([]),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().optional().nullable(),
  revokedAt: z.coerce.date().optional().nullable(),
  revoked: z.boolean().default(false),
})

export const PartnerKeyListResponseSchema = z.object({
  keys: z.array(PartnerKeySchema).default([]),
})

/** Create response: the metadata plus the plaintext key, shown ONCE. */
export const CreatePartnerKeyResponseSchema = PartnerKeySchema.extend({
  key: z.string(),
})

export const RevokePartnerKeyResponseSchema = z.object({
  id: z.number(),
  revoked: z.boolean(),
})

// --- Types ---

export type PartnerScope = z.infer<typeof PartnerScopeSchema>
export type PartnerScopeCatalog = z.infer<typeof PartnerScopeCatalogSchema>
export type PartnerKey = z.infer<typeof PartnerKeySchema>
export type PartnerKeyListResponse = z.infer<
  typeof PartnerKeyListResponseSchema
>
export type CreatePartnerKeyResponse = z.infer<
  typeof CreatePartnerKeyResponseSchema
>

// --- API functions ---

export function listPartnerScopes(): Promise<Result<PartnerScopeCatalog>> {
  return fetchDittoAPI("/api/v5/partner/scopes", PartnerScopeCatalogSchema)
}

export function listPartnerKeys(): Promise<Result<PartnerKeyListResponse>> {
  return fetchDittoAPI("/api/v5/partner/keys", PartnerKeyListResponseSchema)
}

export function createPartnerKey(input: {
  name: string
  scopes: string[]
}): Promise<Result<CreatePartnerKeyResponse>> {
  return fetchDittoAPI("/api/v5/partner/keys", CreatePartnerKeyResponseSchema, {
    method: "POST",
    body: input,
  })
}

export function updatePartnerKey(
  id: number,
  updates: { name?: string; scopes?: string[] }
): Promise<Result<PartnerKey>> {
  return fetchDittoAPI(`/api/v5/partner/keys/${id}`, PartnerKeySchema, {
    method: "PATCH",
    body: updates,
  })
}

export function revokePartnerKey(
  id: number
): Promise<Result<z.infer<typeof RevokePartnerKeyResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/partner/keys/${id}/revoke`,
    RevokePartnerKeyResponseSchema,
    { method: "POST" }
  )
}
