import type { AgentArtifact } from "@/api/agentArtifacts"

/**
 * Pure helpers for the V2 preview bar. Kept out of the component so the label
 * and filename rules can be tested without mounting queries.
 */

/** What the bar shows as the file's name, in the order the user recognises. */
export function v2PreviewTitle(artifact?: AgentArtifact): string {
  if (!artifact) return "File"
  const candidates = [
    artifact.title,
    artifact.originalFilename,
    artifact.path?.split("/").pop(),
    artifact.path,
  ]
  for (const candidate of candidates) {
    const trimmed = candidate?.trim()
    if (trimmed) return trimmed
  }
  return "File"
}

/**
 * The filename a browser download gets. The path's own basename wins over the
 * title because titles are prose ("Q3 revenue notes") and lose the extension
 * the OS needs to pick an application.
 */
export function v2PreviewDownloadName(artifact: AgentArtifact): string {
  const candidates = [
    artifact.originalFilename,
    artifact.path?.split("/").pop(),
    artifact.title,
  ]
  for (const candidate of candidates) {
    const trimmed = candidate?.trim()
    if (trimmed) return trimmed
  }
  return artifact.fileType ? `file.${artifact.fileType}` : "file"
}

export interface V2PreviewStatusInput {
  saving: boolean
  renaming: boolean
  deleting: boolean
  sourceMode: boolean
  editable: boolean
}

/**
 * The inline status text in the bar. Empty means "say nothing": the old footer
 * always occupied 64px to announce `MD PREVIEW`, which told the reader less
 * than the file already did.
 */
export function v2PreviewStatusLabel(input: V2PreviewStatusInput): string {
  if (input.deleting) return "Deleting…"
  if (input.saving) return "Saving…"
  if (input.renaming) return "Renaming…"
  if (input.sourceMode && !input.editable) return "Read-only"
  return ""
}
