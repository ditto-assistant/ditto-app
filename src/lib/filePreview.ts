import { announceSurfaceNavigation } from "@/lib/surfaceNavigation"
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
export type PreviewTarget =
  | { kind: "file"; artifactId: string; agentId: string | null }
  | { kind: "browser" }

const trimmed = (value: string | null | undefined): string =>
  typeof value === "string" ? value.trim() : ""

/**
 * Pure routing decision: given whatever a call site knows about a file, decide
 * what the V2 shell should show. An id means "open that file in the V2
 * previewer"; no id means "open the Folders surface" (the artifact browser).
 */
export function resolvePreviewTarget(
  artifactId?: string | null,
  agentId?: string | null
): PreviewTarget {
  const id = trimmed(artifactId)
  if (!id) return { kind: "browser" }
  return { kind: "file", artifactId: id, agentId: trimmed(agentId) || null }
}

export interface FilePreviewRequest {
  artifactId: string
  agentId: string | null
  /**
   * Bumped on every request so re-opening the same file after backing out of
   * the previewer still registers as a new request.
   */
  requestId: number
}

const [previewRequest, setPreviewRequest] =
  createSignal<FilePreviewRequest | null>(null)
let nextRequestId = 0

/**
 * Module-level rather than context-provided on purpose: `viewArtifact` is
 * called from portalled modals and from components that sit outside
 * `FilesDirectoryProvider`, so a context read would throw for them.
 */
export const filePreviewRequest = previewRequest

export function requestFilePreview(
  artifactId: string,
  agentId: string | null
): void {
  nextRequestId += 1
  setPreviewRequest({ artifactId, agentId, requestId: nextRequestId })
  // Opening a file is navigation: the phone home steps aside (DITTO-3169).
  announceSurfaceNavigation()
}

export function clearFilePreviewRequest(): void {
  setPreviewRequest(null)
}

/** Test seam: resets the counter so ids are predictable per test file. */
export function resetFilePreviewRequests(): void {
  setPreviewRequest(null)
  nextRequestId = 0
}

/** Only ids are persisted; content and authorization are re-read in the current scope. */
export interface FileSelection {
  artifactId: string
  agentId: string | null
}

const selectionKey = (uid: string, kgID: string): string =>
  `ditto:v2:file-selection:${JSON.stringify([uid, kgID])}`

export function readFileSelection(
  uid: string,
  kgID: string
): FileSelection | null {
  try {
    const raw = localStorage.getItem(selectionKey(uid, kgID))
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== "object") return null
    const item = value as Record<string, unknown>
    if (typeof item.artifactId !== "string" || !item.artifactId.trim())
      return null
    if (item.agentId !== null && typeof item.agentId !== "string") return null
    return { artifactId: item.artifactId, agentId: item.agentId }
  } catch {
    return null
  }
}

export function persistFileSelection(
  uid: string,
  kgID: string,
  selection: FileSelection | null
): void {
  try {
    const key = selectionKey(uid, kgID)
    if (selection) localStorage.setItem(key, JSON.stringify(selection))
    else localStorage.removeItem(key)
  } catch {
    /* Selection recovery is optional; the editor reports draft backup failures separately. */
  }
}
