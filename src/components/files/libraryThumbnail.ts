import type { AgentArtifact } from "@/api/agentArtifacts"
import { safeBrowserURL } from "@/lib/artifactTypes"

// Artifact previewURL is a signed URL for the original body, not a resized
// thumbnail. Never fetch a multi-megabyte document for a small list icon.
// Grid view is the explicit visual browsing mode and gates loads on visibility.
export function libraryThumbnailURL(
  artifact: Pick<
    AgentArtifact,
    "sizeBytes" | "previewURL" | "fileURL" | "downloadURL"
  >,
  grid = false
): string {
  const url = safeBrowserURL(
    artifact.previewURL || artifact.fileURL || artifact.downloadURL
  )
  if (grid || url.startsWith("blob:")) return url
  return artifact.sizeBytes > 0 && artifact.sizeBytes <= 64 * 1024 ? url : ""
}
