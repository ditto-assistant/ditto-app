/**
 * Turning picked files into prompt input parts.
 *
 * The main composer has its own staged-upload machinery with progress
 * reporting; this is the small version, for the surfaces that just need to put
 * a couple of files in front of Ditto — today the private "ask Ditto" rail on
 * a connector chat. Routing comes from @/lib/attachmentRouting, so a file
 * means the same thing here as it does everywhere else.
 */

import type { PromptV2Content } from "@/api/LLM"
import { uploadFile, uploadImage } from "@/api/userContent"
import {
  documentContentTypeFor,
  needsDocxValidation,
  routeAttachmentFiles,
  validateDocxDocuments,
} from "@/lib/attachmentRouting"
import type { User } from "firebase/auth"

export interface PromptAttachmentUploadOptions {
  user: User | null | undefined
  signal?: AbortSignal
  /** Reports a per-file problem (unsupported kind, failed upload). */
  onError: (message: string) => void
}

/**
 * Uploads what can be uploaded and returns the prompt parts for it.
 *
 * Partial success is deliberate: three photos and one .zip should send the
 * three photos and say so about the .zip, rather than failing the ask.
 */
export async function uploadPromptAttachments(
  files: readonly File[],
  options: PromptAttachmentUploadOptions
): Promise<PromptV2Content[]> {
  if (files.length === 0) return []
  const routing = routeAttachmentFiles(
    [...files],
    // The private rail streams through the user's selected model like any
    // other prompt, so every supported kind is allowed through here and the
    // backend/model reports what it cannot take.
    {
      supportsImageInput: true,
      supportsFileInput: true,
      supportsAudioInput: true,
      docxEnabled: true,
    },
    options.onError
  )
  for (const file of routing.unsupported) {
    options.onError(`"${file.name}" is not a file Ditto can read.`)
  }

  const parts: PromptV2Content[] = []
  for (const file of routing.images) {
    const url = await uploadImage(file, {
      user: options.user ?? undefined,
      signal: options.signal,
    })
    if (url instanceof Error) {
      options.onError(url.message)
      continue
    }
    parts.push({ type: "image", content: url })
  }

  const documents = needsDocxValidation(routing.documents)
    ? await validateDocxDocuments(routing.documents, options.onError)
    : routing.documents
  for (const file of documents) {
    const result = await uploadFile(file, "gallery", {
      user: options.user ?? undefined,
      signal: options.signal,
    })
    if (result instanceof Error) {
      options.onError(result.message)
      continue
    }
    const contentType = documentContentTypeFor(file, result.contentType)
    if (!contentType) {
      // Never guess: the backend base64s whatever it downloads into the part's
      // declared type, so a mislabeled file fails the whole turn.
      options.onError(`"${file.name}" is not a supported document type.`)
      continue
    }
    parts.push({
      type: contentType,
      content: result.downloadURL,
      originalFilename: result.filename,
    })
  }

  for (const file of routing.audios) {
    const result = await uploadFile(file, "audio", {
      user: options.user ?? undefined,
      signal: options.signal,
    })
    if (result instanceof Error) {
      options.onError(result.message)
      continue
    }
    parts.push({
      type: result.contentType as PromptV2Content["type"],
      content: result.downloadURL,
      originalFilename: result.filename,
    })
  }

  return parts
}
