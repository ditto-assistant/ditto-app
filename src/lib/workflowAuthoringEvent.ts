/** A server-originated completion, shown as an event rather than user text. */
export const WORKFLOW_AUTHORING_ORIGIN = "workflow_authoring"

const markers = new Set([
  "Workflow is ready",
  "Workflow change is ready",
  "Workflow authoring could not start",
  "Workflow authoring was interrupted",
])

const failureMarkers = new Set([
  "Workflow authoring could not start",
  "Workflow authoring was interrupted",
])

export function workflowAuthoringMarker(
  prompt: string,
  messageOrigin?: string
): string | null {
  if (messageOrigin !== WORKFLOW_AUTHORING_ORIGIN) return null
  const marker = (prompt.split("\n", 1)[0] ?? "").trim()
  return markers.has(marker) ? marker : null
}

export function isWorkflowAuthoringFailureMarker(
  marker: string | null | undefined
): boolean {
  return marker != null && failureMarkers.has(marker)
}
