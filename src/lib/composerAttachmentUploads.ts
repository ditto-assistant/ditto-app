import { uploadFile, uploadImage } from "@/api/userContent"
import {
  documentContentTypeFor,
  type UploadedDocumentContentType,
} from "@/lib/attachmentRouting"
import {
  type AttachmentUploadItem,
  type AttachmentUploadKind,
  AttachmentUploadQueue,
  type AttachmentUploadScope,
} from "@/lib/attachmentUploads"

export type UploadedDocument = {
  url: string
  originalFilename: string
  contentType: UploadedDocumentContentType
}

export type UploadedAudio = {
  url: string
  originalFilename: string
  contentType: string
}

export type ComposerUploadResult = string | UploadedDocument | UploadedAudio

/** Routing should keep these out of the document lane; fail loudly if not. */
export class UnsupportedDocumentTypeError extends Error {
  readonly status = 415
  constructor(readonly filename: string) {
    super(`"${filename}" is not a supported document type.`)
    this.name = "UnsupportedDocumentTypeError"
  }
}

async function uploadComposerAttachment(
  item: AttachmentUploadItem,
  kind: AttachmentUploadKind,
  scope: AttachmentUploadScope,
  signal: AbortSignal
): Promise<ComposerUploadResult | Error> {
  if (!scope.user || scope.user.uid !== scope.uid) {
    return new Error("User not logged in")
  }
  if (kind === "image") {
    return uploadImage(item, {
      sessionId: scope.sessionId,
      user: scope.user,
      signal,
    })
  }
  if (!(item instanceof File)) return new Error("Attachment is not a file")
  const res = await uploadFile(item, kind === "audio" ? "audio" : "gallery", {
    user: scope.user,
    signal,
  })
  if (res instanceof Error) return res
  if (kind === "audio") {
    return {
      url: res.downloadURL,
      originalFilename: res.filename,
      contentType: res.contentType,
    }
  }
  const contentType = documentContentTypeFor(item, res.contentType)
  if (!contentType) return new UnsupportedDocumentTypeError(item.name)
  return {
    url: res.downloadURL,
    originalFilename: res.filename,
    contentType,
  }
}

const listeners = new Set<() => void>()

/**
 * Module-level on purpose: attachments live in ComposeContext so a composer
 * remount (Mobile/Desktop layout swap) keeps them, and their uploads must
 * survive the same remount instead of starting over.
 */
export const composerAttachmentUploads =
  new AttachmentUploadQueue<ComposerUploadResult>({
    upload: uploadComposerAttachment,
    onChange: () => {
      for (const listener of listeners) listener()
    },
  })

export function subscribeComposerAttachmentUploads(
  listener: () => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
