import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const KeyStorageProviderSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  category: z.enum(["llm", "search", "link-reader"]),
  keyType: z.string(),
  docsUrl: z.string(),
})

export const KeyStorageProvidersResponseSchema = z.object({
  providers: z.array(KeyStorageProviderSchema),
})

export const KeyStorageStatusSchema = z.object({
  configured: z.boolean(),
  provider: z.string(),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
})

export const KeyStorageListResponseSchema = z.object({
  keys: z.array(KeyStorageStatusSchema),
})

export const UpsertUserKeySchema = z.object({
  provider: z.string(),
  key: z.string(),
  enabled: z.boolean().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
})

export const UpdateUserKeySchema = z.object({
  provider: z.string(),
  enabled: z.boolean().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
})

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
    (userId) =>
      `/api/v5/users/${userId}/key-storage${
        provider ? `?provider=${encodeURIComponent(provider)}` : ""
      }`,
    KeyStorageListResponseSchema
  )
}

export function upsertUserKeys(
  keys: UpsertUserKey[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v5/users/${userId}/key-storage`,
    KeyStorageListResponseSchema,
    {
      method: "PUT",
      body: { keys },
    }
  )
}

export function updateUserKeys(
  keys: UpdateUserKey[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v5/users/${userId}/key-storage`,
    KeyStorageListResponseSchema,
    {
      method: "PATCH",
      body: { keys },
    }
  )
}

export function deleteUserKeys(
  providers: string[]
): Promise<Result<KeyStorageListResponse>> {
  return fetchDittoAPI(
    (userId) => `/api/v5/users/${userId}/key-storage`,
    KeyStorageListResponseSchema,
    {
      method: "DELETE",
      body: { providers },
    }
  )
}
