import { createSignal } from "solid-js"

/**
 * Where a "show me this file" request lands.
 *
 * V2 is the only shell, so every preview belongs to the V2 previewer on the
 * Folders surface. The legacy `ArtifactsModal` is still registered for the
 * paths that genuinely want the old artifact *browser* (bookmarks library),
 * but no file preview routes there anymore: on wide screens the old code path
 * only flipped `rightSidebarOpen`, and the pane that used to read it
 * (`DesktopLayout`) no longer exists, so the click did nothing at all; below
 * 1280px it opened the legacy modal on top of the V2 shell.
 */
export type V2PreviewTarget =
  | { kind: "file"; artifactId: string; agentId: string | null }
  | { kind: "browser" }

const trimmed = (value: string | null | undefined): string =>
  typeof value === "string" ? value.trim() : ""

/**
 * Pure routing decision: given whatever a call site knows about a file, decide
 * what the V2 shell should show. An id means "open that file in the V2
 * previewer"; no id means "open the Folders surface" (the artifact browser).
 */
export function resolveV2PreviewTarget(
  artifactId?: string | null,
  agentId?: string | null
): V2PreviewTarget {
  const id = trimmed(artifactId)
  if (!id) return { kind: "browser" }
  return { kind: "file", artifactId: id, agentId: trimmed(agentId) || null }
}

export interface V2FilePreviewRequest {
  artifactId: string
  agentId: string | null
  /**
   * Bumped on every request so re-opening the same file after backing out of
   * the previewer still registers as a new request.
   */
  requestId: number
}

const [previewRequest, setPreviewRequest] =
  createSignal<V2FilePreviewRequest | null>(null)
let nextRequestId = 0

/**
 * Module-level rather than context-provided on purpose: `viewArtifact` is
 * called from portalled modals and from components that sit outside
 * `V2FilesDirectoryProvider`, so a context read would throw for them.
 */
export const v2FilePreviewRequest = previewRequest

export function requestV2FilePreview(
  artifactId: string,
  agentId: string | null
): void {
  nextRequestId += 1
  setPreviewRequest({ artifactId, agentId, requestId: nextRequestId })
}

export function clearV2FilePreviewRequest(): void {
  setPreviewRequest(null)
}

/** Test seam: resets the counter so ids are predictable per test file. */
export function resetV2FilePreviewRequests(): void {
  setPreviewRequest(null)
  nextRequestId = 0
}
