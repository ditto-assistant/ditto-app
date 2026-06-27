import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const HIPPIUS_STORAGE_DEFAULT_ENDPOINT = "https://s3.hippius.com"
export const HIPPIUS_STORAGE_DEFAULT_REGION = "decentralized"

export const HippiusStorageBucketSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  enabled: z.boolean(),
  default: z.boolean(),
  keyHint: z.string().optional(),
  bucket: z.string(),
  endpoint: z.string(),
  region: z.string(),
  tokenKind: z.string().optional(),
  expiresAt: z.coerce.date().optional(),
  lastUsedAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
})

export const HippiusStorageStatusSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
  bucket: z.string().optional(),
  endpoint: z.string().optional(),
  region: z.string().optional(),
  tokenKind: z.string().optional(),
  defaultBucketID: z.string().optional(),
  buckets: z.array(HippiusStorageBucketSchema).optional().default([]),
  expiresAt: z.coerce.date().optional(),
  lastUsedAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
})

export const HippiusStorageSettingsInputSchema = z.object({
  id: z.string().optional(),
  bucketID: z.string().optional(),
  name: z.string().optional(),
  accessKeyID: z.string(),
  secretAccessKey: z.string(),
  bucket: z.string(),
  endpoint: z.string().optional(),
  region: z.string().optional(),
  enabled: z.boolean().optional(),
  default: z.boolean().optional(),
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
  bucketID: z.string().optional().default(""),
  bucket: z.string(),
  prefix: z.string(),
  items: z.array(HippiusStorageObjectSchema),
  nextCursor: z.string().optional().default(""),
  isTruncated: z.boolean(),
})

export const HippiusStorageTestInputSchema = z.object({
  id: z.string().optional(),
  bucketID: z.string().optional(),
})

export const HippiusStorageObjectURLSchema = z.object({
  downloadURL: z.string(),
  expiration: z.coerce.date(),
})

export type HippiusStorageBucket = z.infer<typeof HippiusStorageBucketSchema>
export type HippiusStorageStatus = z.infer<typeof HippiusStorageStatusSchema>
export type HippiusStorageSettingsInput = z.infer<
  typeof HippiusStorageSettingsInputSchema
>
export type HippiusStorageTestInput =
  | HippiusStorageSettingsInput
  | z.infer<typeof HippiusStorageTestInputSchema>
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
  bucketID?: string
  prefix?: string
  cursor?: string
  limit?: number
}

export interface PatchHippiusStorageInput {
  id?: string
  bucketID?: string
  enabled?: boolean
  default?: boolean
}

export const hippiusStorageUrl = (userId: string) =>
  `/api/v2/users/${userId}/storage/hippius`

export const hippiusStorageTestUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/test`

export const hippiusStorageObjectsUrl =
  (options: ListHippiusStorageObjectsOptions = {}) =>
  (userId: string) => {
    const params = new URLSearchParams()
    if (options.bucketID) params.set("bucketID", options.bucketID)
    if (options.prefix) params.set("prefix", options.prefix)
    if (options.cursor) params.set("cursor", options.cursor)
    if (options.limit) params.set("limit", String(options.limit))
    const query = params.toString()
    return `${hippiusStorageUrl(userId)}/objects${query ? `?${query}` : ""}`
  }

export const hippiusStorageObjectPresignUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/objects/presign`

function normalizeHippiusStorageBody(input: HippiusStorageSettingsInput) {
  const body: Record<string, unknown> = {
    accessKeyID: input.accessKeyID.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    bucket: input.bucket.trim(),
    endpoint: input.endpoint?.trim() || HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
    region: input.region?.trim() || HIPPIUS_STORAGE_DEFAULT_REGION,
  }
  if (input.enabled !== undefined) body.enabled = input.enabled
  if (input.default !== undefined) body.default = input.default
  if (input.id) body.id = input.id
  if (input.bucketID) body.bucketID = input.bucketID
  if (input.name?.trim()) body.name = input.name.trim()
  return body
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
  input: boolean | PatchHippiusStorageInput
): Promise<Result<HippiusStorageStatus>> {
  const body = typeof input === "boolean" ? { enabled: input } : input
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema, {
    method: "PATCH",
    body,
  })
}

export function deleteHippiusStorage(
  bucketID?: string
): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(
    bucketID
      ? (userId) =>
          `${hippiusStorageUrl(userId)}?bucketID=${encodeURIComponent(bucketID)}`
      : hippiusStorageUrl,
    HippiusStorageStatusSchema,
    {
      method: "DELETE",
    }
  )
}

export function testHippiusStorage(
  input?: HippiusStorageTestInput
): Promise<Result<HippiusStorageTestResponse>> {
  return fetchDittoAPI(
    hippiusStorageTestUrl,
    HippiusStorageTestResponseSchema,
    {
      method: "POST",
      body: input
        ? "accessKeyID" in input
          ? normalizeHippiusStorageBody(input)
          : input
        : undefined,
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
  key: string,
  bucketID?: string
): Promise<Result<HippiusStorageObjectURL>> {
  const body: Record<string, unknown> = { key }
  if (bucketID) body.bucketID = bucketID
  return fetchDittoAPI(
    hippiusStorageObjectPresignUrl,
    HippiusStorageObjectURLSchema,
    {
      method: "POST",
      body,
    }
  )
}
