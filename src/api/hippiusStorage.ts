import { z } from "zod"
import { type AgentArtifact, AgentArtifactSchema } from "@/api/agentArtifacts"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const HIPPIUS_STORAGE_DEFAULT_ENDPOINT = "https://s3.hippius.com"
export const HIPPIUS_STORAGE_DEFAULT_REGION = "decentralized"
/** Region sent for a non-Hippius S3-compatible endpoint when the user leaves it blank. */
export const S3_STORAGE_DEFAULT_REGION = "us-east-1"

/**
 * Private storage accepts any S3-compatible bucket. Hippius is the default and
 * keeps its endpoint/region defaults and token rules; every other endpoint
 * (AWS S3, Cloudflare R2, MinIO, Backblaze S3) is a generic S3 bucket.
 */
export type StorageProviderKind = "hippius" | "s3"

export function storageProviderKindForEndpoint(
  endpoint: string | undefined
): StorageProviderKind {
  const value = endpoint?.trim()
  if (!value) return "hippius"
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === "hippius.com" || host.endsWith(".hippius.com")
      ? "hippius"
      : "s3"
  } catch {
    return "s3"
  }
}

export const HippiusStorageCredentialStateSchema = z
  .enum(["ready", "reconnect_required"])
  .optional()
  .default("ready")

const HttpURLStringSchema = z
  .string()
  .url()
  .refine(
    (value) => {
      try {
        const protocol = new URL(value).protocol
        return protocol === "https:" || protocol === "http:"
      } catch {
        return false
      }
    },
    { message: "Expected HTTP or HTTPS URL" }
  )

export const HippiusStorageBucketSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  enabled: z.boolean(),
  default: z.boolean(),
  // "hippius" (default) or "s3" for any other S3-compatible endpoint.
  providerKind: z.enum(["hippius", "s3"]).or(z.string()).optional(),
  // Receives a copy of every teleport capsule the user pushes.
  teleportMirror: z.boolean().optional().default(false),
  keyHint: z.string().optional(),
  bucket: z.string(),
  endpoint: z.string(),
  region: z.string(),
  tokenKind: z.string().optional(),
  credentialState: HippiusStorageCredentialStateSchema,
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
  credentialState: HippiusStorageCredentialStateSchema,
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
  teleportMirror: z.boolean().optional(),
})

export const HippiusStorageTestResponseSchema = z.object({
  ok: z.boolean(),
})

const HippiusStorageObjectBaseSchema = z.object({
  name: z.string(),
  size: z.number().optional().default(0),
  etag: z.string().optional().default(""),
  lastModified: z.coerce.date().optional(),
  contentType: z.string().optional().default(""),
  contentBytes: z.number().optional().default(0),
  totalLines: z.number().optional().default(0),
  artifact: AgentArtifactSchema.optional().nullable(),
})

const HippiusStorageFolderObjectSchema = HippiusStorageObjectBaseSchema.extend({
  kind: z.literal("folder"),
  key: z.string().optional().default(""),
  prefix: z.string(),
})

const HippiusStorageFileObjectSchema = HippiusStorageObjectBaseSchema.extend({
  kind: z.literal("file"),
  key: z.string(),
  prefix: z.string().optional().default(""),
})

export const HippiusStorageObjectSchema = z.discriminatedUnion("kind", [
  HippiusStorageFolderObjectSchema,
  HippiusStorageFileObjectSchema,
])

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
  downloadURL: HttpURLStringSchema,
  expiration: z.coerce.date(),
})

export const HippiusStorageObjectReadSchema = z.object({
  bucketID: z.string().optional().default(""),
  key: z.string(),
  name: z.string(),
  contentType: z.string().optional().default(""),
  modelReadable: z.boolean(),
  startLine: z.number().optional().default(0),
  endLine: z.number().optional().default(0),
  totalLines: z.number().optional().default(0),
  totalBytes: z.number(),
  truncated: z.boolean(),
  maxDisplayLineBytes: z.number().optional().default(0),
  content: z.string().optional().default(""),
  downloadURL: HttpURLStringSchema.optional().default(""),
  hint: z.string().optional().default(""),
})

export type HippiusStorageBucket = z.infer<typeof HippiusStorageBucketSchema>
export type HippiusStorageStatus = z.infer<typeof HippiusStorageStatusSchema>
export type HippiusStorageSettingsInput = z.infer<
  typeof HippiusStorageSettingsInputSchema
>
export type HippiusStorageTestInput =
  | {
      kind: "draft"
      settings: HippiusStorageSettingsInput
    }
  | ({
      kind: "stored"
    } & z.infer<typeof HippiusStorageTestInputSchema>)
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
export type HippiusStorageObjectRead = z.infer<
  typeof HippiusStorageObjectReadSchema
>

export interface ListHippiusStorageObjectsOptions {
  bucketID?: string
  prefix?: string
  cursor?: string
  limit?: number
}

export interface ReadHippiusStorageObjectOptions {
  bucketID?: string
  key: string
  startLine?: number
  endLine?: number
}

export interface DeleteHippiusStorageObjectOptions {
  bucketID?: string
  key: string
}

export interface AdoptHippiusStorageObjectOptions {
  bucketID: string
  key: string
}

export interface PatchHippiusStorageInput {
  id?: string
  bucketID?: string
  enabled?: boolean
  default?: boolean
  teleportMirror?: boolean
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

export const hippiusStorageObjectReadUrl =
  (options: ReadHippiusStorageObjectOptions) => (userId: string) => {
    const params = new URLSearchParams({ key: options.key })
    if (options.bucketID) params.set("bucketID", options.bucketID)
    if (options.startLine !== undefined) {
      params.set("startLine", String(options.startLine))
    }
    if (options.endLine !== undefined) {
      params.set("endLine", String(options.endLine))
    }
    return `${hippiusStorageUrl(userId)}/objects/read?${params.toString()}`
  }

export const hippiusStorageObjectDeleteUrl =
  (options: DeleteHippiusStorageObjectOptions) => (userId: string) => {
    const params = new URLSearchParams({ key: options.key })
    if (options.bucketID) params.set("bucketID", options.bucketID)
    return `${hippiusStorageUrl(userId)}/objects?${params.toString()}`
  }

export const hippiusStorageObjectPresignUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/objects/presign`

export const hippiusStorageObjectAdoptUrl = (userId: string) =>
  `${hippiusStorageUrl(userId)}/objects/adopt`

/**
 * Request body for saving a bucket. Hippius endpoints (or a blank endpoint)
 * get the Hippius defaults; any other S3-compatible endpoint is sent as
 * providerKind "s3" with its own region (us-east-1 when blank, which is what
 * R2/MinIO expect for SigV4).
 */
export function buildHippiusStorageBody(input: HippiusStorageSettingsInput) {
  const endpoint = input.endpoint?.trim() || HIPPIUS_STORAGE_DEFAULT_ENDPOINT
  const providerKind = storageProviderKindForEndpoint(endpoint)
  const body: Record<string, unknown> = {
    accessKeyID: input.accessKeyID.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    bucket: input.bucket.trim(),
    endpoint,
    region:
      input.region?.trim() ||
      (providerKind === "hippius"
        ? HIPPIUS_STORAGE_DEFAULT_REGION
        : S3_STORAGE_DEFAULT_REGION),
    providerKind,
  }
  if (input.enabled !== undefined) body.enabled = input.enabled
  if (input.default !== undefined) body.default = input.default
  if (input.teleportMirror !== undefined)
    body.teleportMirror = input.teleportMirror
  if (input.id) body.id = input.id
  if (input.bucketID) body.bucketID = input.bucketID
  if (input.name?.trim()) body.name = input.name.trim()
  return body
}

function normalizeHippiusStorageStoredTestBody(
  input: z.infer<typeof HippiusStorageTestInputSchema>
) {
  const body: Record<string, unknown> = {}
  if (input.id) body.id = input.id
  if (input.bucketID) body.bucketID = input.bucketID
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
    body: buildHippiusStorageBody(input),
  })
}

export function patchHippiusStorage(
  input: PatchHippiusStorageInput
): Promise<Result<HippiusStorageStatus>> {
  return fetchDittoAPI(hippiusStorageUrl, HippiusStorageStatusSchema, {
    method: "PATCH",
    body: input,
  })
}

export function deleteHippiusStorage(bucketID?: string): Promise<Result<void>> {
  return fetchDittoAPI(
    bucketID
      ? (userId) =>
          `${hippiusStorageUrl(userId)}?bucketID=${encodeURIComponent(bucketID)}`
      : hippiusStorageUrl,
    z.void(),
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
        ? input.kind === "draft"
          ? buildHippiusStorageBody(input.settings)
          : normalizeHippiusStorageStoredTestBody(input)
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

export async function listAllHippiusStorageObjects(
  options: ListHippiusStorageObjectsOptions = {}
): Promise<Result<HippiusStorageObjectList>> {
  const limit = options.limit ?? 500
  const items: HippiusStorageObject[] = []
  let cursor = options.cursor ?? ""
  let pageCount = 0
  let latestPage: HippiusStorageObjectList | null = null
  const seenCursors = new Set<string>()

  while (pageCount < 20) {
    const result = await listHippiusStorageObjects({
      ...options,
      limit,
      cursor,
    })
    if (result.err) return result
    const page = result.ok
    latestPage = page
    items.push(...page.items)
    pageCount += 1

    const nextCursor = page.nextCursor.trim()
    const repeatedCursor = seenCursors.has(nextCursor)
    if (!page.isTruncated || !nextCursor || repeatedCursor) {
      return {
        ok: {
          ...page,
          items,
          nextCursor,
          isTruncated: page.isTruncated && !!nextCursor && !repeatedCursor,
        },
      }
    }
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }

  return {
    ok: {
      ...(latestPage ?? {
        bucketID: "",
        bucket: "",
        prefix: options.prefix ?? "",
        nextCursor: "",
        isTruncated: false,
      }),
      items,
      isTruncated: true,
    },
  }
}

export function readHippiusStorageObject(
  options: ReadHippiusStorageObjectOptions
): Promise<Result<HippiusStorageObjectRead>> {
  return fetchDittoAPI(
    hippiusStorageObjectReadUrl(options),
    HippiusStorageObjectReadSchema
  )
}

export function deleteHippiusStorageObject(
  options: DeleteHippiusStorageObjectOptions
): Promise<Result<void>> {
  return fetchDittoAPI(hippiusStorageObjectDeleteUrl(options), z.void(), {
    method: "DELETE",
  })
}

export function adoptHippiusStorageObject(
  options: AdoptHippiusStorageObjectOptions
): Promise<Result<AgentArtifact>> {
  const body: Record<string, unknown> = {
    key: options.key,
    bucketID: options.bucketID,
  }
  return fetchDittoAPI(hippiusStorageObjectAdoptUrl, AgentArtifactSchema, {
    method: "POST",
    body,
  })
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
