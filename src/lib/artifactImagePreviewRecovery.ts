import {
  fetchAgentArtifactContent,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { artifactOpenURL, safeBrowserURL } from "@/lib/artifactTypes"

const MIME_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/

/**
 * Returns true only when the blob positively declares a non-image MIME type
 * (such as an HTML or JSON error body). Empty strings, `application/octet-stream`,
 * or legacy content kinds like `"image"` stay allowed so `<img>` can decode
 * the bytes by signature.
 */
export function isNonImageBlobType(blobType: string): boolean {
  const type = blobType.split(";")[0].trim().toLowerCase()
  return (
    MIME_TYPE.test(type) &&
    !type.startsWith("image/") &&
    type !== "application/octet-stream"
  )
}

export interface ArtifactImageURLSource {
  previewURL?: string
  fileURL?: string
  downloadURL?: string
}

export interface AttachmentImageURLSource {
  previewURL?: string
  fileURL?: string
  url?: string
}

/**
 * Returns unique, browser-safe image URLs in display preference order so a
 * viewer can step past a stale or broken URL before falling back to an
 * authenticated content fetch.
 */
export function collectArtifactImageCandidateURLs(
  artifact?: ArtifactImageURLSource | null,
  attachment?: AttachmentImageURLSource | null
): string[] {
  if (!artifact && !attachment) return []
  const raw = [
    artifact?.previewURL,
    attachment?.previewURL,
    artifact?.fileURL,
    attachment?.fileURL,
    artifact?.downloadURL,
    attachment?.url,
  ]
  const unique: string[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    const safe = safeBrowserURL(value)
    if (!safe || seen.has(safe)) continue
    seen.add(safe)
    unique.push(safe)
  }
  return unique
}

export interface ArtifactImageFetchTarget {
  agentId: string
  artifactId: string
  kg?: string
  signal?: AbortSignal
}

export interface RecoveredArtifactImage {
  url: string
  revoke: boolean
}

/**
 * Loads displayable image bytes through the authenticated artifact content API
 * when direct presigned URLs expire or fail to load. Caller owns revoking the
 * returned object URL when `revoke` is true.
 */
export async function fetchRecoveredArtifactImage(
  target: ArtifactImageFetchTarget
): Promise<RecoveredArtifactImage> {
  const response = await fetchAgentArtifactContent(
    target.agentId || "main",
    target.artifactId,
    {
      kg: target.kg,
      download: true,
      signal: target.signal,
    }
  )
  const blob = await response.blob()
  if (target.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError")
  }
  if (!blob.size || isNonImageBlobType(blob.type)) {
    throw new Error("Artifact content was not a displayable image")
  }
  return {
    url: URL.createObjectURL(blob),
    revoke: true,
  }
}

/**
 * Refreshes an expired artifact-backed image URL for inline chat previews:
 * tries a fresh presigned URL from `readAgentArtifact` first (when distinct
 * from the already-failed URL), then falls back to the authenticated content
 * endpoint.
 */
export async function recoverChatArtifactImage(
  target: ArtifactImageFetchTarget & { failedURL: string }
): Promise<RecoveredArtifactImage> {
  const agentId = target.agentId || "main"
  try {
    const readResult = await readAgentArtifact(
      agentId,
      target.artifactId,
      target.kg
    )
    if (target.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError")
    }
    const freshURL = safeBrowserURL(
      artifactOpenURL(readResult.artifact, readResult.attachment)
    )
    if (freshURL && freshURL !== safeBrowserURL(target.failedURL)) {
      return { url: freshURL, revoke: false }
    }
  } catch (error) {
    if (target.signal?.aborted) throw error
  }
  return fetchRecoveredArtifactImage({
    agentId,
    artifactId: target.artifactId,
    kg: target.kg,
    signal: target.signal,
  })
}
