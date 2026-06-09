import { z } from "zod"
import { type AgentArtifact, AgentArtifactSchema } from "@/api/agentArtifacts"
import { presignURLV2 } from "@/api/bucket"
import { compressImage } from "@/lib/imageCompression"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { auth } from "@/lib/firebase"
import { getEffectiveFileType } from "@/lib/utils"

// Response schemas
const UploadFileResponseSchema = z.object({
  fileID: z.string(),
  downloadURL: z.string(),
  fileURL: z.string(),
  filename: z.string(), // Original filename for display
  sanitizedFilename: z.string(), // Sanitized filename for storage
  contentType: z.string(),
  originalType: z.string(),
  size: z.number(),
  expiration: z.string(),
  converted: z.boolean(),
})
export type UploadFileResponse = z.infer<typeof UploadFileResponseSchema>

const PresignedUploadResponseSchema = z.object({
  uploadURL: z.string(),
  fileURL: z.string(),
  expiration: z.string().transform((str) => new Date(str)),
})
type PresignedUploadResponse = z.infer<typeof PresignedUploadResponseSchema>

export const ConversationCountResponseSchema = z.object({
  count: z.number(),
})

const DeleteConversationResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  cleanupStats: z
    .object({
      firestoreDeleted: z.boolean(),
      kgPairDeleted: z.boolean(),
      subjectsOrphaned: z.number(),
      attachmentsClean: z.boolean(),
      orphanPairsCleaned: z.number().optional().default(0),
      orphanSubjectsCleaned: z.number().optional().default(0),
    })
    .optional(),
})
export type DeleteConversationResponse = z.infer<
  typeof DeleteConversationResponseSchema
>

// Request schemas
const CreatePresignedUploadRequestSchema = z.object({
  contentType: z.string().optional(),
  fileSize: z.number().optional(),
})
type CreatePresignedUploadRequest = z.infer<
  typeof CreatePresignedUploadRequestSchema
>

const PresignedUploadPartSchema = z.object({
  partNumber: z.number(),
  uploadURL: z.string(),
  expiresAt: z.string(),
})
type PresignedUploadPart = z.infer<typeof PresignedUploadPartSchema>

const CompletedUploadPartSchema = z.object({
  partNumber: z.number(),
  eTag: z.string(),
})
export type CompletedUploadPart = z.infer<typeof CompletedUploadPartSchema>

const FileUploadSessionSchema = z.object({
  uploadSessionId: z.string(),
  batchId: z.string().optional().default(""),
  provider: z.string(),
  bucket: z.string(),
  storageKey: z.string(),
  artifactPath: z.string(),
  uploadId: z.string(),
  partSizeBytes: z.number(),
  partCount: z.number(),
  expiresAt: z.string(),
  parts: z.array(PresignedUploadPartSchema).optional().default([]),
  completedParts: z.array(CompletedUploadPartSchema).optional().default([]),
  status: z.string(),
  contentType: z.string(),
  fileType: z.string(),
  sizeBytes: z.number(),
  artifactId: z.string().optional().default(""),
})
type FileUploadSession = z.infer<typeof FileUploadSessionSchema>

const FileUploadPartsResponseSchema = z.object({
  parts: z.array(PresignedUploadPartSchema),
})

const CompletedFileUploadPartsResponseSchema = z.object({
  parts: z.array(CompletedUploadPartSchema),
})

export const HippiusStorageBucketSchema = z.object({
  bucket: z.string(),
  endpoint: z.string(),
  region: z.string(),
  provider: z.string(),
  nativeAccessEnabled: z.boolean(),
})
export type HippiusStorageBucket = z.infer<typeof HippiusStorageBucketSchema>

export const HippiusSubTokenSchema = z.object({
  id: z.string(),
  provider: z.string(),
  providerTokenId: z.string().optional().default(""),
  accessKeyId: z.string(),
  secretAccessKey: z.string().optional().default(""),
  permission: z.string(),
  status: z.string(),
  bucket: z.string(),
  endpoint: z.string(),
  region: z.string(),
  expiresAt: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().optional().default(""),
  lastFour: z.string().optional().default(""),
  secretShownOnce: z.boolean(),
  nativeAccessNote: z.string().optional().default(""),
})
export type HippiusSubToken = z.infer<typeof HippiusSubTokenSchema>

const HippiusSubTokensResponseSchema = z.object({
  tokens: z.array(HippiusSubTokenSchema),
})

const HippiusStorageSyncObjectSchema = z.object({
  key: z.string(),
  artifactId: z.string().optional().default(""),
  artifactPath: z.string().optional().default(""),
  status: z.string(),
  reason: z.string().optional().default(""),
})

export const HippiusStorageSyncResultSchema = z.object({
  provider: z.string(),
  bucket: z.string(),
  prefix: z.string().optional().default(""),
  limit: z.number(),
  scanned: z.number(),
  imported: z.number(),
  existing: z.number(),
  skipped: z.number(),
  unsupported: z.number(),
  conflicts: z.number(),
  updated: z.number(),
  restored: z.number(),
  missingMarked: z.number(),
  objects: z.array(HippiusStorageSyncObjectSchema).optional().default([]),
})
export type HippiusStorageSyncResult = z.infer<
  typeof HippiusStorageSyncResultSchema
>

export type DirectArtifactUploadPhase =
  | "starting"
  | "resuming"
  | "uploading"
  | "completing"

export type DirectArtifactUploadProgress = {
  phase: DirectArtifactUploadPhase
  filename: string
  artifactPath: string
  partNumber: number
  partCount: number
  uploadedBytes: number
  totalBytes: number
}

export interface DirectArtifactUploadOptions {
  agentId?: string
  relativePath?: string
  targetPath?: string
  batchId?: string
  signal?: AbortSignal
  onProgress?: (progress: DirectArtifactUploadProgress) => void
}

const directUploadConcurrency = 4
const directUploadPresignBatchSize = 20
const directUploadResumePrefix = "ditto:large-upload:"

function asError(error: unknown, fallbackMessage: string): Error {
  return error instanceof Error
    ? error
    : new Error(String(error || fallbackMessage))
}

/**
 * Create a presigned upload URL for file upload
 */
async function createPresignedUpload(
  contentType?: string,
  fileSize?: number
): Promise<PresignedUploadResponse | Error> {
  const requestBody: CreatePresignedUploadRequest = {}
  if (contentType) requestBody.contentType = contentType
  if (fileSize) requestBody.fileSize = fileSize

  const result = await fetchDittoAPI(
    (userId) => `/api/v2/users/${userId}/upload/presigned`,
    PresignedUploadResponseSchema,
    { method: "POST", body: requestBody }
  )

  if (result.err) {
    return asError(result.err, "Failed to create presigned upload URL")
  }
  if (!result.ok) {
    return new Error("Failed to create presigned upload URL")
  }
  return result.ok
}

const normalizeAgentId = (agentId?: string) => agentId?.trim() || "main"

const fileUploadCollectionPath = (agentId?: string) =>
  `/api/v5/agents/${encodeURIComponent(normalizeAgentId(agentId))}/files/uploads`

const fileUploadSessionPath = (agentId: string | undefined, uploadId: string) =>
  `${fileUploadCollectionPath(agentId)}/${encodeURIComponent(uploadId)}`

const fileRelativePath = (file: File) =>
  "webkitRelativePath" in file &&
  typeof file.webkitRelativePath === "string" &&
  file.webkitRelativePath.trim()
    ? file.webkitRelativePath
    : ""

const directUploadFingerprint = (
  file: File,
  options: DirectArtifactUploadOptions
) =>
  [
    normalizeAgentId(options.agentId),
    file.name,
    file.size,
    file.lastModified,
    options.relativePath || fileRelativePath(file),
    options.targetPath || "",
  ].join(":")

const directUploadResumeKey = (
  userId: string,
  file: File,
  options: DirectArtifactUploadOptions
) =>
  `${directUploadResumePrefix}${userId}:${directUploadFingerprint(file, options)}`

const getResumeSessionId = (key: string) => {
  if (typeof window === "undefined") return ""
  return window.localStorage.getItem(key) || ""
}

const setResumeSessionId = (key: string, uploadSessionId: string) => {
  if (typeof window === "undefined") return
  window.localStorage.setItem(key, uploadSessionId)
}

const clearResumeSessionId = (key: string) => {
  if (typeof window === "undefined") return
  window.localStorage.removeItem(key)
}

const bytesForUploadPart = (
  totalBytes: number,
  partSizeBytes: number,
  partNumber: number
) => {
  const start = (partNumber - 1) * partSizeBytes
  const end = Math.min(totalBytes, start + partSizeBytes)
  return Math.max(0, end - start)
}

const completedBytes = (
  parts: Iterable<CompletedUploadPart>,
  totalBytes: number,
  partSizeBytes: number
) => {
  let bytes = 0
  for (const part of parts) {
    bytes += bytesForUploadPart(totalBytes, partSizeBytes, part.partNumber)
  }
  return Math.min(bytes, totalBytes)
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("Upload aborted", "AbortError")
  }
}

async function initiateDirectArtifactUpload(
  file: File,
  options: DirectArtifactUploadOptions
): Promise<FileUploadSession> {
  const contentType = getEffectiveFileType(file) || "application/octet-stream"
  const relativePath = options.relativePath || fileRelativePath(file)

  return fetchDittoAPIOrThrow(
    () => fileUploadCollectionPath(options.agentId),
    FileUploadSessionSchema,
    {
      method: "POST",
      body: {
        filename: file.name,
        contentType,
        sizeBytes: file.size,
        relativePath,
        targetPath: options.targetPath ?? "",
        batchId: options.batchId ?? "",
      },
    }
  )
}

async function getDirectArtifactUploadSession(
  agentId: string | undefined,
  uploadSessionId: string
) {
  return fetchDittoAPIOrThrow(
    () => fileUploadSessionPath(agentId, uploadSessionId),
    FileUploadSessionSchema
  )
}

async function listDirectArtifactUploadParts(
  agentId: string | undefined,
  uploadSessionId: string
) {
  const response = await fetchDittoAPIOrThrow(
    () => `${fileUploadSessionPath(agentId, uploadSessionId)}/parts`,
    CompletedFileUploadPartsResponseSchema
  )
  return response.parts
}

async function presignDirectArtifactUploadParts(
  agentId: string | undefined,
  uploadSessionId: string,
  partNumbers: number[]
) {
  const response = await fetchDittoAPIOrThrow(
    () => `${fileUploadSessionPath(agentId, uploadSessionId)}/parts`,
    FileUploadPartsResponseSchema,
    {
      method: "POST",
      body: { partNumbers },
    }
  )
  return response.parts
}

async function completeDirectArtifactUpload(
  agentId: string | undefined,
  uploadSessionId: string,
  parts: CompletedUploadPart[]
) {
  return fetchDittoAPIOrThrow(
    () => `${fileUploadSessionPath(agentId, uploadSessionId)}/complete`,
    AgentArtifactSchema,
    {
      method: "POST",
      body: { parts },
    }
  )
}

export async function abortDirectArtifactUpload(
  agentId: string | undefined,
  uploadSessionId: string
) {
  return fetchDittoAPIOrThrow(
    () => `${fileUploadSessionPath(agentId, uploadSessionId)}/abort`,
    FileUploadSessionSchema,
    { method: "POST" }
  )
}

async function uploadPartToPresignedURL(
  file: File,
  session: FileUploadSession,
  part: PresignedUploadPart,
  signal?: AbortSignal
): Promise<CompletedUploadPart> {
  const start = (part.partNumber - 1) * session.partSizeBytes
  const end = Math.min(file.size, start + session.partSizeBytes)
  const response = await fetch(part.uploadURL, {
    method: "PUT",
    headers: {
      "Content-Type": session.contentType || getEffectiveFileType(file),
    },
    body: file.slice(start, end),
    signal,
  })

  if (!response.ok) {
    throw new Error(
      `Failed to upload ${file.name} part ${part.partNumber}: HTTP ${response.status}`
    )
  }

  const eTag =
    response.headers.get("ETag") || response.headers.get("etag") || ""
  if (!eTag.trim()) {
    throw new Error(
      `Failed to upload ${file.name}: storage did not return an ETag header`
    )
  }

  return { partNumber: part.partNumber, eTag }
}

async function restoreDirectUploadSession(
  file: File,
  options: DirectArtifactUploadOptions,
  resumeKey: string
) {
  const uploadSessionId = getResumeSessionId(resumeKey)
  if (!uploadSessionId) return null

  try {
    const session = await getDirectArtifactUploadSession(
      options.agentId,
      uploadSessionId
    )
    if (
      session.sizeBytes !== file.size ||
      (session.status !== "created" && session.status !== "uploading")
    ) {
      clearResumeSessionId(resumeKey)
      return null
    }
    return session
  } catch {
    clearResumeSessionId(resumeKey)
    return null
  }
}

/**
 * Upload a file directly into the user's Hippius bucket as an artifact.
 *
 * The browser sends only multipart part slices to presigned object-storage
 * URLs; the backend coordinates bucket/session metadata and artifact creation.
 */
export async function uploadDirectArtifactFile(
  file: File,
  options: DirectArtifactUploadOptions = {}
): Promise<AgentArtifact> {
  const userId = auth.currentUser?.uid
  if (!userId) {
    throw new Error("User not logged in")
  }
  assertNotAborted(options.signal)

  const resumeKey = directUploadResumeKey(userId, file, options)
  let session = await restoreDirectUploadSession(file, options, resumeKey)
  const resumed = !!session
  if (!session) {
    options.onProgress?.({
      phase: "starting",
      filename: file.name,
      artifactPath: options.targetPath || options.relativePath || file.name,
      partNumber: 0,
      partCount: 0,
      uploadedBytes: 0,
      totalBytes: file.size,
    })
    session = await initiateDirectArtifactUpload(file, options)
    setResumeSessionId(resumeKey, session.uploadSessionId)
  }

  const completed = new Map<number, CompletedUploadPart>()
  for (const part of resumed
    ? await listDirectArtifactUploadParts(
        options.agentId,
        session.uploadSessionId
      )
    : session.completedParts) {
    completed.set(part.partNumber, part)
  }

  const notifyProgress = (
    phase: DirectArtifactUploadPhase,
    partNumber: number
  ) => {
    options.onProgress?.({
      phase,
      filename: file.name,
      artifactPath: session.artifactPath,
      partNumber,
      partCount: session.partCount,
      uploadedBytes: completedBytes(
        completed.values(),
        file.size,
        session.partSizeBytes
      ),
      totalBytes: file.size,
    })
  }

  notifyProgress(resumed ? "resuming" : "uploading", 0)

  const initialParts = new Map(
    session.parts.map((part) => [part.partNumber, part])
  )
  const missingPartNumbers = Array.from(
    { length: session.partCount },
    (_, index) => index + 1
  ).filter((partNumber) => !completed.has(partNumber))

  for (
    let index = 0;
    index < missingPartNumbers.length;
    index += directUploadPresignBatchSize
  ) {
    assertNotAborted(options.signal)
    const batchPartNumbers = missingPartNumbers.slice(
      index,
      index + directUploadPresignBatchSize
    )
    const neededPartNumbers = batchPartNumbers.filter(
      (partNumber) => !initialParts.has(partNumber)
    )
    if (neededPartNumbers.length > 0) {
      const signedParts = await presignDirectArtifactUploadParts(
        options.agentId,
        session.uploadSessionId,
        neededPartNumbers
      )
      for (const part of signedParts) {
        initialParts.set(part.partNumber, part)
      }
    }

    let nextIndex = 0
    const uploadNext = async () => {
      while (nextIndex < batchPartNumbers.length) {
        const partNumber = batchPartNumbers[nextIndex++]!
        const signedPart = initialParts.get(partNumber)
        if (!signedPart) {
          throw new Error(`Missing upload URL for part ${partNumber}`)
        }
        notifyProgress("uploading", partNumber)
        const uploaded = await uploadPartToPresignedURL(
          file,
          session,
          signedPart,
          options.signal
        )
        completed.set(uploaded.partNumber, uploaded)
        notifyProgress("uploading", uploaded.partNumber)
      }
    }

    await Promise.all(
      Array.from({
        length: Math.min(directUploadConcurrency, batchPartNumbers.length),
      }).map(() => uploadNext())
    )
  }

  const completedParts = Array.from(completed.values()).sort(
    (left, right) => left.partNumber - right.partNumber
  )
  notifyProgress("completing", session.partCount)
  const artifact = await completeDirectArtifactUpload(
    options.agentId,
    session.uploadSessionId,
    completedParts
  )
  clearResumeSessionId(resumeKey)
  return artifact
}

export function getHippiusStorageBucket() {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/storage/hippius/bucket",
    HippiusStorageBucketSchema
  )
}

export async function listHippiusSubTokens() {
  const response = await fetchDittoAPIOrThrow(
    () => "/api/v5/storage/hippius/sub-tokens",
    HippiusSubTokensResponseSchema
  )
  return response.tokens
}

export function createHippiusSubToken(input: {
  permission?: "read_write" | "read_only"
  expiresInDays?: number
}) {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/storage/hippius/sub-tokens",
    HippiusSubTokenSchema,
    {
      method: "POST",
      body: {
        permission: input.permission ?? "read_write",
        expiresInDays: input.expiresInDays ?? 30,
      },
    }
  )
}

export function revokeHippiusSubToken(tokenId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/storage/hippius/sub-tokens/${encodeURIComponent(tokenId)}/revoke`,
    HippiusSubTokenSchema,
    { method: "POST" }
  )
}

export function rotateHippiusSubToken(tokenId: string) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/storage/hippius/sub-tokens/${encodeURIComponent(tokenId)}/rotate`,
    HippiusSubTokenSchema,
    { method: "POST" }
  )
}

export function syncHippiusStorageBucket(input: {
  agentId?: string
  prefix?: string
  limit?: number
}) {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/storage/hippius/sync",
    HippiusStorageSyncResultSchema,
    {
      method: "POST",
      body: {
        agentId: normalizeAgentId(input.agentId),
        prefix: input.prefix ?? "",
        limit: input.limit ?? 0,
      },
    }
  )
}

/**
 * Upload a file with full processing and return detailed response
 */
export async function uploadFile(
  fileData: File,
  subfolder?: string
): Promise<UploadFileResponse | Error> {
  try {
    const effectiveType = getEffectiveFileType(fileData)
    const uploadData =
      effectiveType && effectiveType !== fileData.type
        ? new File([fileData], fileData.name, {
            type: effectiveType,
            lastModified: fileData.lastModified,
          })
        : fileData
    const formData = new FormData()
    formData.append("file", uploadData)
    if (subfolder) {
      formData.append("subfolder", subfolder)
    }

    const response = await fetchWithDittoHeaders(
      (userID) => `/api/v2/users/${userID}/upload`,
      {
        method: "POST",
        body: formData,
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to upload file: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()
    const validatedData = UploadFileResponseSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error uploading file:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

/**
 * Upload a user image using presigned URL approach
 */
export async function uploadImage(
  imageData: string | File
): Promise<string | Error> {
  try {
    let file: File
    let contentType: string

    if (typeof imageData === "string") {
      // Convert base64 to File
      const response = await fetch(imageData)
      const blob = await response.blob()
      contentType = blob.type || "image/jpeg"
      file = new File([blob], "image.jpg", { type: contentType })
    } else {
      // Already a File
      file = imageData
      contentType = getEffectiveFileType(file) || "image/jpeg"
      if (contentType && contentType !== file.type) {
        file = new File([file], file.name, { type: contentType })
      }
    }

    // Compress image before upload to reduce size and token costs
    file = await compressImage(file)
    contentType = getEffectiveFileType(file) || "image/jpeg"

    // Get presigned upload URL
    const presignedResponse = await createPresignedUpload(
      contentType,
      file.size
    )

    if (presignedResponse instanceof Error) {
      return presignedResponse
    }

    // Upload file to S3 using presigned URL
    const uploadResponse = await fetch(presignedResponse.uploadURL, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
      },
      body: file,
    })

    if (!uploadResponse.ok) {
      return new Error(`Failed to upload file: HTTP ${uploadResponse.status}`)
    }

    // Extract the userID and path from the fileURL
    // URL format: https://content-prefix/userID/attachments/gallery/filename.jpg
    const userID = auth.currentUser?.uid
    if (!userID) {
      return new Error("User not logged in")
    }

    const url = new URL(presignedResponse.fileURL)
    const pathParts = url.pathname.split("/")
    const userIndex = pathParts.findIndex((part) => part === userID)

    if (userIndex === -1 || userIndex + 1 >= pathParts.length) {
      return new Error("Invalid file URL format")
    }

    // Extract the path after userID (e.g., "attachments/gallery/filename.jpg")
    const filePath = pathParts.slice(userIndex + 1).join("/")

    const presignResult = await presignURLV2(filePath)
    return presignResult.presignedURL
  } catch (error) {
    console.error("Error uploading image with presigned URL:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

/**
 * Delete a conversation completely via v4 API
 * Handles Firestore, attachments, and Knowledge Graph in a single call
 */
export async function deleteConversation(
  conversationID: string
): Promise<DeleteConversationResponse | Error> {
  const result = await fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/conversations/${conversationID}`,
    DeleteConversationResponseSchema,
    { method: "DELETE" }
  )

  if (result.err) {
    return asError(result.err, "Failed to delete conversation")
  }
  if (!result.ok) {
    return new Error("Failed to delete conversation")
  }
  return result.ok
}

/**
 * Schema for the async privacy-request response returned from
 * `DELETE /api/v2/users/{userId}/account`. Backend returns HTTP 202 with this
 * body while the account-deletion pipeline runs async (auth → backblaze → pg).
 *
 * Only `id` is strictly validated (we log it for debugging). Other fields
 * (type/status/progress/created) are intentionally loose via `.passthrough()`
 * so backend type drifts can't regress the whole delete flow — every field
 * here is informational, not functional, for the client.
 */
const DeleteAccountResponseSchema = z
  .object({
    id: z.string(),
  })
  .passthrough()
type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>

/**
 * Delete user account and all associated data.
 *
 * Backend handles Firebase auth deletion via the Admin SDK (no client-side
 * `deleteUser()` needed, and no recent-login requirement). Deletion is
 * scheduled asynchronously; the response body carries the privacy-request id
 * so callers can optionally poll for progress.
 */
export async function deleteUserAccount(): Promise<
  DeleteAccountResponse | Error
> {
  const result = await fetchDittoAPI(
    (userId) => `/api/v2/users/${userId}/account`,
    DeleteAccountResponseSchema,
    { method: "DELETE" }
  )

  if (result.err) {
    return asError(result.err, "Failed to delete user account")
  }
  if (!result.ok) {
    return new Error("Failed to delete user account")
  }
  return result.ok
}

/**
 * Get conversation count for a user
 */
export function getConversationCount() {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/conversation-count`,
    ConversationCountResponseSchema
  )
}
