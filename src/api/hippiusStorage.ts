import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const HIPPIUS_STORAGE_DEFAULT_ENDPOINT = "https://s3.hippius.com"
export const HIPPIUS_STORAGE_DEFAULT_REGION = "decentralized"

export const HippiusStorageStatusSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
  bucket: z.string().optional(),
  endpoint: z.string().optional(),
  region: z.string().optional(),
  tokenKind: z.string().optional(),
  expiresAt: z.coerce.date().optional(),
  lastUsedAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
})

export const HippiusStorageSettingsInputSchema = z.object({
  accessKeyID: z.string(),
  secretAccessKey: z.string(),
  bucket: z.string(),
  endpoint: z.string().optional(),
  region: z.string().optional(),
  enabled: z.boolean().optional(),
})

export const HippiusStorageTestResponseSchema = z.object({
  ok: z.boolean(),
})

export const HippiusStorageObjectSchema = z.object({
  kind: z.enum(["folder", "file"]),
  name: z.string(),
  key: z.string().optional().default(""),
  prefix: z.string().optional().default(""),
  size: z.number().optional().default(0),
  etag: z.string().optional().default(""),
  lastModified: z.coerce.date().optional(),
})

export const HippiusStorageObjectListSchema = z.object({
  bucket: z.string(),
  prefix: z.string(),
  items: z.array(HippiusStorageObjectSchema),
  nextCursor: z.string().optional().default(""),
  isTruncated: z.boolean(),
})

export const HippiusStorageObjectURLSchema = z.object({
  downloadURL: z.string(),
  expiration: z.coerce.date(),
})

export type HippiusStorageStatus = z.infer<typeof HippiusStorageStatusSchema>
export type HippiusStorageSettingsInput = z.infer<
  typeof HippiusStorageSettingsInputSchema
>
export type HippiusStorageTestResponse = z.infer<
  typeof HippiusStorageTestResponseSchema
>
export type HippiusStorageObject = z.infer<typeof HippiusStorageObjectSchema>
export type HippiusStorageObjectList = z.infer<
  typeof HippiusStorageObjectListSchema
>
export type HippiusStorageObjectURL = z.infer<
  typeof HippiusStorageObjectURLSchema
>

export interface ListHippiusStorageObjectsOptions {
  prefix?: string
  cursor?: string
  limit?: number
}

export const hippiusStorageUrl = (userId: string) =>
  `/api/v2/users/${userId}/storage/hippius`

export const hippiusStorageTestUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/test`

export const hippiusStorageObjectsUrl =
  (options: ListHippiusStorageObjectsOptions = {}) =>
  (userId: string) => {
    const params = new URLSearchParams()
    if (options.prefix) params.set("prefix", options.prefix)
    if (options.cursor) params.set("cursor", options.cursor)
    if (options.limit) params.set("limit", String(options.limit))
    const query = params.toString()
    return `${hippiusStorageUrl(userId)}/objects${query ? `?${query}` : ""}`
  }

export const hippiusStorageObjectPresignUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/objects/presign`

function normalizeHippiusStorageBody(input: HippiusStorageSettingsInput) {
  return {
    accessKeyID: input.accessKeyID.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    bucket: input.bucket.trim(),
    endpoint: input.endpoint?.trim() || HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
    region: input.region?.trim() || HIPPIUS_STORAGE_DEFAULT_REGION,
    enabled: input.enabled,
  }
}

export function getHippiusStorage(): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema)
}

export function putHippiusStorage(
  input: HippiusStorageSettingsInput
): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema, {
    method: "PUT",
    body: normalizeHippiusStorageBody(input),
  })
}

export function patchHippiusStorage(
  enabled: boolean
): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema, {
    method: "PATCH",
    body: { enabled },
  })
}

export function deleteHippiusStorage(): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema, {
    method: "DELETE",
  })
}

export function testHippiusStorage(
  input?: HippiusStorageSettingsInput
): Promise<Result<HippiusStorageTestResponse>> {
  return fetchDittoAPI(
    hippiusStorageTestUrl,
    HippiusStorageTestResponseSchema,
    {
      method: "POST",
      body: input ? normalizeHippiusStorageBody(input) : undefined,
    }
  )
}

export function listHippiusStorageObjects(
  options: ListHippiusStorageObjectsOptions = {}
): Promise<Result<HippiusStorageObjectList>> {
  return fetchDittoAPI(
    hippiusStorageObjectsUrl(options),
    HippiusStorageObjectListSchema
  )
}

export function presignHippiusStorageObject(
  key: string
): Promise<Result<HippiusStorageObjectURL>> {
  return fetchDittoAPI(
    hippiusStorageObjectPresignUrl,
    HippiusStorageObjectURLSchema,
    {
      method: "POST",
      body: { key },
    }
  )
}
