import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"

/** Strip trailing .md from double-extension paths like foo.py.md → foo.py */
export const stripMdWrapper = (name: string): string =>
  /\.\w+\.md$/i.test(name) ? name.replace(/\.md$/i, "") : name

export const artifactDisplayPath = (artifact: AgentArtifact) =>
  stripMdWrapper(
    artifact.path || artifact.originalFilename || artifact.title || "Untitled"
  )

export const joinArtifactPath = (...parts: string[]) =>
  parts
    .flatMap((part) => part.split("/"))
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/")

export const titleFromPath = (path: string, fallback = "") => {
  const trimmed = path.trim()
  if (!trimmed) return fallback.trim()
  return trimmed.split("/").filter(Boolean).pop() ?? trimmed
}

export const getArtifactPreviewURL = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  artifact.previewURL ||
  attachment?.previewURL ||
  artifact.downloadURL ||
  artifact.fileURL ||
  attachment?.url ||
  attachment?.fileURL ||
  ""

export const getArtifactOpenURL = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  artifact.downloadURL ||
  artifact.fileURL ||
  attachment?.url ||
  attachment?.fileURL ||
  artifact.previewURL ||
  attachment?.previewURL ||
  ""

export const getAttachmentPreviewURL = (
  attachment?: AgentArtifactAttachment | null
) => attachment?.previewURL || attachment?.url || attachment?.fileURL || ""

export const getAttachmentOpenURL = (
  attachment?: AgentArtifactAttachment | null
) => attachment?.url || attachment?.fileURL || attachment?.previewURL || ""
