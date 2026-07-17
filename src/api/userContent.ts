import { z } from "zod"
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
  presignedURL: z.string().optional(),
  storageKey: z.string().optional(),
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
  filename: z.string().optional(),
  sessionId: z.string().optional(),
})
type CreatePresignedUploadRequest = z.infer<
  typeof CreatePresignedUploadRequestSchema
>

type UploadImageOptions = {
  sessionId?: string | null
}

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
  fileSize?: number,
  filename?: string,
  sessionId?: string | null
): Promise<PresignedUploadResponse | Error> {
  const requestBody: CreatePresignedUploadRequest = {}
  if (contentType) requestBody.contentType = contentType
  if (fileSize) requestBody.fileSize = fileSize
  if (filename) requestBody.filename = filename
  if (sessionId) requestBody.sessionId = sessionId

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
  imageData: string | File,
  options: UploadImageOptions = {}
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
      file.size,
      file.name,
      options.sessionId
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

    if (presignedResponse.presignedURL) {
      return presignedResponse.presignedURL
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
  conversationID: string,
  kgID?: string
): Promise<DeleteConversationResponse | Error> {
  const result = await fetchDittoAPI(
    (userId) => {
      const path = `/api/v4/users/${userId}/conversations/${conversationID}`
      return kgID ? `${path}?kg=${encodeURIComponent(kgID)}` : path
    },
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
