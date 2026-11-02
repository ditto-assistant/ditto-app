import type { User } from "firebase/auth"
import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"

export const EagerUploadSchema = z.object({
  contentId: z.uuid(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  storageKey: z.string().min(1),
  url: z.url(),
  mime: z.string().min(1),
  size: z.number().int().nonnegative().safe(),
  deduped: z.boolean(),
})
export type EagerUpload = z.infer<typeof EagerUploadSchema>

/** The v5 contentId belongs to upload_blobs; a legacy v2 fileID does not. */
export async function uploadEagerFile(
  file: File,
  options: { user: User; signal?: AbortSignal }
): Promise<EagerUpload> {
  options.signal?.throwIfAborted()
  // Capture the API as well as the principal before token acquisition can yield.
  const url = `${getAPIBaseURL()}/api/v5/uploads`
  const body = new FormData()
  body.append("file", file)
  const response = await fetchWithDittoHeadersForUser(options.user, url, {
    method: "POST",
    body,
    signal: options.signal,
  })
  const text = await response.text()
  options.signal?.throwIfAborted()
  if (!response.ok) throw parseDittoErrorResponse(response, text)
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error("The uploaded file could not be verified")
  }
  const parsed = EagerUploadSchema.safeParse(payload)
  if (!parsed.success)
    throw new Error("The uploaded file could not be verified")
  return parsed.data
}
