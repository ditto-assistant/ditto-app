import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/** One configurable parameter of a registry provider (e.g. Cloudflare account id). */
export const KeyStorageParamSchema = z.object({
  name: z.string(),
  label: z.string().default(""),
  placeholder: z.string().default(""),
  required: z.boolean().default(true),
})
export type KeyStorageParam = z.infer<typeof KeyStorageParamSchema>

export const KeyStorageProviderSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  category: z.enum(["llm", "search", "link-reader", "storage"]),
  keyType: z.string().optional(),
  docsUrl: z.string().default(""),
  // Provider registry fields (backend#2439); absent on older backends.
  catalogSlug: z.string().optional(),
  kind: z.string().optional(),
  status: z.string().optional(),
  keyPrefixHints: z.array(z.string()).default([]),
  params: z.array(KeyStorageParamSchema).default([]),
  /** The provider accepts a custom base URL (custom OpenAI-compatible hosts). */
  acceptsBaseUrl: z.boolean().default(false),
})

export const KeyStorageProvidersResponseSchema = z.object({
  providers: z.array(KeyStorageProviderSchema),
})

export const KeyStorageStatusSchema = z.object({
  configured: z.boolean(),
  /** Stable per-key id; absent on older backends. */
  id: z.string().default(""),
  provider: z.string(),
  /**
   * Names the key within its provider. "" is the original key, so a caller
   * who never labelled anything sees exactly what they saw before.
   */
  label: z.string().default(""),
  /**
   * Glob patterns over the model id deciding what this key may run. Empty
   * allow means "anything this provider serves"; deny always wins. This is
   * how a key borrowed for one model stays limited to it while your own key
   * for the same provider refuses it.
   */
  modelAllow: z.array(z.string()).default([]),
  modelDeny: z.array(z.string()).default([]),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
  catalogSlug: z.string().optional(),
  templateParams: z.record(z.string(), z.string()).optional(),
  baseUrlOverride: z.string().optional(),
})

export const KeyStorageListResponseSchema = z.object({
  keys: z.array(KeyStorageStatusSchema),
})

export const UpsertUserKeySchema = z.object({
  provider: z.string(),
  /** Omit for the provider's original key; set to add another alongside it. */
  label: z.string().optional(),
  key: z.string(),
  modelAllow: z.array(z.string()).optional(),
  modelDeny: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
  templateParams: z.record(z.string(), z.string()).optional(),
  baseUrlOverride: z.string().optional(),
})

export const UpdateUserKeySchema = z.object({
  provider: z.string(),
  label: z.string().optional(),
  enabled: z.boolean().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
  modelAllow: z.array(z.string()).optional(),
  modelDeny: z.array(z.string()).optional(),
  /**
   * Replaces the allow/deny lists. Without it the stored rules are left
   * alone, so a plain enable/disable cannot wipe them.
   */
  modelRules: z.boolean().optional(),
})

/** Addresses one stored key: its provider and label. */
export const UserKeyRefSchema = z.object({
  provider: z.string(),
  label: z.string().optional(),
})
export type UserKeyRef = z.infer<typeof UserKeyRefSchema>

export type KeyStorageProvider = z.infer<typeof KeyStorageProviderSchema>
export type KeyStorageStatus = z.infer<typeof KeyStorageStatusSchema>
export type KeyStorageListResponse = z.infer<
  typeof KeyStorageListResponseSchema
>
export type UpsertUserKey = z.infer<typeof UpsertUserKeySchema>
export type UpdateUserKey = z.infer<typeof UpdateUserKeySchema>

export function listKeyStorageProviders(): Promise<
  Result<z.infer<typeof KeyStorageProvidersResponseSchema>>
> {
  return fetchDittoAPI(
    "/api/v5/key-storage/providers",
    KeyStorageProvidersResponseSchema
  )
}

export function listUserKeys(
  provider?: string
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI(
    `/api/v5/key-storage${
      provider ? `?provider=${encodeURIComponent(provider)}` : ""
    }`,
    KeyStorageListResponseSchema
  )
}

export function upsertUserKeys(
  keys: UpsertUserKey[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI("/api/v5/key-storage", KeyStorageListResponseSchema, {
    method: "PUT",
    body: { keys },
  })
}

export function updateUserKeys(
  keys: UpdateUserKey[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI("/api/v5/key-storage", KeyStorageListResponseSchema, {
    method: "PATCH",
    body: { keys },
  })
}

export function deleteUserKeys(
  providers: string[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI("/api/v5/key-storage", KeyStorageListResponseSchema, {
    method: "DELETE",
    body: { providers },
  })
}

/**
 * Deletes specific labelled keys. `deleteUserKeys` stays the shorthand for a
 * provider's original (unlabelled) key.
 */
export function deleteUserKeyRefs(
  keys: UserKeyRef[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI("/api/v5/key-storage", KeyStorageListResponseSchema, {
    method: "DELETE",
    body: { keys },
  })
}
