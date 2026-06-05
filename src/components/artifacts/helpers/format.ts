import type { AgentArtifact } from "@/api/agentArtifacts"

export const formatTimestamp = (value: string | Date) => {
  if (!value) return "Unknown"
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return "Unknown"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

export const timestampValue = (value: string | Date) => {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

export const truncateText = (value: string | undefined, maxLength = 180) => {
  if (!value) return ""
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength).trim()}...`
}

export const metadataString = (
  artifact: AgentArtifact,
  key: string
): string | undefined => {
  const value = artifact.metadata?.[key]
  return typeof value === "string" ? value.trim() : undefined
}

export const getBookmarkTitle = (artifact: AgentArtifact) =>
  truncateText(
    metadataString(artifact, "userMessage") ||
      metadataString(artifact, "assistantMessage") ||
      artifact.title,
    64
  ) || "Saved conversation"

export const getBookmarkPreview = (artifact: AgentArtifact) =>
  truncateText(
    metadataString(artifact, "assistantMessage") ||
      metadataString(artifact, "userMessage") ||
      artifact.path,
    180
  )
