/**
 * Resolves the fileIds a generated card names into real files.
 *
 * THE WHOLE SECURITY PROPERTY LIVES HERE: resolution is a LOOKUP INTO THE
 * VIEWER'S OWN ARTIFACT LIST, never a fetch of something the model described.
 * An id the current user does not own — hallucinated, guessed, or copied from
 * another tenant's card — simply is not in the list, so it resolves to
 * `undefined` and the component renders an inert "unavailable" state.
 *
 * That is why the card can show media at all without handing the model the
 * ability to make the browser fetch a URL of its choosing.
 */

import { createMemo } from "solid-js"
import type { FileRefHost, ResolvedFile } from "@/a2ui/runtime/fileRefs"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifacts,
} from "@/hooks/useAgentArtifacts"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/** How many of the user's most recent artifacts a card may reference. */
const LOOKUP_PAGE_SIZE = 100

export function useGenUIFileHost(): FileRefHost {
  const surfaces = useSurfaceCoordinator()
  const artifacts = useAgentArtifacts(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => LOOKUP_PAGE_SIZE
  )

  const index = createMemo(() => {
    // Guarded per the repo's Solid Query rule: reading `.data` while the query
    // is pending suspends, and this hook sits on an always-mounted path.
    if (artifacts.isPending || artifacts.isLoading) {
      return new Map<string, ResolvedFile>()
    }
    const map = new Map<string, ResolvedFile>()
    for (const item of artifacts.data?.items ?? []) {
      // A URL is required to PLAY or DISPLAY a file, but not to REFERENCE one:
      // a markdown artifact has content rather than a download URL, and must
      // still be linkable and openable in Files. So resolve it with an empty
      // url and let the media/image components treat that as unavailable.
      const resolved: ResolvedFile = {
        fileId: item.id,
        url: item.downloadURL || item.fileURL || "",
        name: item.originalFilename || item.title || item.path,
        mime: item.contentType || item.fileType || "application/octet-stream",
        sizeBytes: item.sizeBytes,
        posterUrl: item.previewURL || undefined,
      }
      map.set(item.id, resolved)
      // Storage-level id, when the backend reports one, so a card may name
      // either identifier.
      if (item.fileID) map.set(item.fileID, resolved)
    }
    return map
  })

  return {
    resolve: (fileId) => index().get(fileId),
    open: () => surfaces.openFiles(),
  }
}
