import { z } from "zod"
import type { User } from "firebase/auth"
import { compressImage } from "@/lib/imageCompression"
import { fetchPresignedUpload } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { auth } from "@/lib/firebase"
import { getEffectiveFileType } from "@/lib/utils"

/**
 * Temporary Chat uploads (DITTO-834, DITTO-2499, DITTO-2661).
 *
 * A model can only read an attachment from storage, so a Temporary Chat still
 * uploads its files — but never through the composer's normal paths: the
 * eager `/api/v5/uploads` store dedupes against the person's saved files (so
 * deleting a temporary copy could delete a saved one), and `/upload` records
 * a Library row. These go through the presigned endpoint with retention
 * `temporary_chat`: stored apart from the person's files, never in the
 * Library or memory, deleted as soon as the temporary session ends
 * (`deleteTemporaryUploads`) and by a server TTL if the app never says so.
 */

const TemporaryPresignResponseSchema = z.object({
  uploadURL: z.string(),
  presignedURL: z.string(),
  storageKey: z.string(),
})

const DeleteTemporaryUploadsResponseSchema = z.object({
  deleted: z.number(),
  pending: z.number(),
})

/** A file uploaded for one Temporary Chat turn. */
export interface TemporaryUpload {
  /** Presigned GET URL the turn hands the model. */
  url: string
  /** Storage key the session end deletes. */
  storageKey: string
  contentType: string
  originalFilename: string
}

type UploadOptions = {
  /** The chat's own expiry (ms since epoch); the server caps it shorter. */
  expiresAt: number
  /** Firebase principal captured before any async preprocessing. */
  user?: User
  signal?: AbortSignal
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw signal.reason instanceof Error
    ? signal.reason
    : new DOMException("Upload cancelled", "AbortError")
}

/**
 * Upload one Temporary Chat attachment. An image (a picked File or a camera
 * data URL) is compressed first, like a saved chat's; documents and audio go
 * up as they are, typed `contentType`.
 */
export async function uploadTemporaryChatAttachment(
  item: File | string,
  kind: "image" | "file",
  contentType: string,
  options: UploadOptions
): Promise<TemporaryUpload | Error> {
  const user = options.user ?? auth.currentUser
  if (!user) return new Error("User not logged in")
  try {
    throwIfAborted(options.signal)
    let file: File
    if (typeof item === "string") {
      const blob = await (await fetch(item, { signal: options.signal })).blob()
      file = new File([blob], "image.jpg", { type: blob.type || "image/jpeg" })
    } else {
      file = item
    }
    if (kind === "image") {
      const type = getEffectiveFileType(file) || "image/jpeg"
      if (type !== file.type) file = new File([file], file.name, { type })
      file = await compressImage(file)
      contentType = getEffectiveFileType(file) || "image/jpeg"
    }
    throwIfAborted(options.signal)

    const presigned = await fetchDittoAPI(
      (userID) => `/api/v2/users/${userID}/upload/presigned`,
      TemporaryPresignResponseSchema,
      {
        method: "POST",
        body: {
          contentType,
          fileSize: file.size,
          filename: file.name,
          retention: "temporary_chat",
          expiresAt: new Date(options.expiresAt).toISOString(),
        },
        user,
        signal: options.signal,
      }
    )
    if (presigned.err) return presigned.err
    if (!presigned.ok) return new Error("Failed to create presigned upload URL")

    const put = await fetchPresignedUpload(presigned.ok.uploadURL, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: file,
      signal: options.signal,
    })
    // No abort check past this point: the object exists, and the caller needs
    // its key to record or discard it even if the turn was cancelled.
    if (!put.ok) return new Error(`Failed to upload file: HTTP ${put.status}`)
    return {
      url: presigned.ok.presignedURL,
      storageKey: presigned.ok.storageKey,
      contentType,
      originalFilename: file.name,
    }
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * Delete a temporary session's uploads now. `keepalive` lets the request
 * outlive a closing or reloading page. The server deletes only keys this user
 * uploaded from a Temporary Chat; one it cannot delete yet stays due for its
 * sweeper and is reported as pending.
 */
export async function deleteTemporaryUploads(
  storageKeys: readonly string[],
  options: { expectedUserID?: string; keepalive?: boolean } = {}
): Promise<{ deleted: number; pending: number } | Error> {
  if (storageKeys.length === 0) return { deleted: 0, pending: 0 }
  try {
    const result = await fetchDittoAPI(
      (userID) => `/api/v2/users/${userID}/upload/temporary/delete`,
      DeleteTemporaryUploadsResponseSchema,
      {
        method: "POST",
        body: { storageKeys },
        // Keys belong to the account that uploaded them; a switched account
        // aborts instead of asking under someone else's token.
        expectedUserID: options.expectedUserID,
        keepalive: options.keepalive,
      }
    )
    if (result.err) return result.err
    return result.ok ?? new Error("Failed to delete temporary uploads")
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}
