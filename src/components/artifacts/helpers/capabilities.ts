import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  artifactActionCapabilities,
  artifactViewerCapabilities,
  isImageArtifact,
} from "@/lib/artifactTypes"
import { metadataString } from "./format"

export const canOpenSourceMemory = (artifact: AgentArtifact) =>
  !!artifact.sourcePairID &&
  (artifact.artifactType === "attachment" || isImageArtifact(artifact))

export const shouldShowLineCount = (
  artifact: AgentArtifact,
  content?: string
) => artifactViewerCapabilities(artifact, { content }).shouldShowLineCount

export const canReadArtifactContent = (
  artifact: AgentArtifact,
  content?: string
) => artifactViewerCapabilities(artifact, { content }).canReadContent

export const shouldShowViewerPath = (
  artifact: AgentArtifact,
  content?: string
) => artifactViewerCapabilities(artifact, { content }).shouldShowViewerPath

export const shouldShowDocumentChrome = (
  artifact: AgentArtifact,
  content?: string
) => artifactViewerCapabilities(artifact, { content }).shouldShowDocumentChrome

export const canCopyArtifactValue = (
  artifact: AgentArtifact,
  content?: string
) => artifactActionCapabilities(artifact, { content }).canCopy

export const canDownloadMarkdownArtifact = (
  artifact: AgentArtifact,
  content?: string
) => artifactActionCapabilities(artifact, { content }).canDownloadMarkdown

export const canPublishArtifact = (artifact: AgentArtifact) =>
  artifactActionCapabilities(artifact).canPublish

type DeployableArtifactProjectTarget = {
  projectDir: string
  serviceUrl: string
}

export const deployableArtifactProjectTarget = (
  artifact: AgentArtifact
): DeployableArtifactProjectTarget | null => {
  const meta = artifact.metadata as Record<string, unknown> | undefined
  const fromMeta =
    typeof meta?.projectDir === "string" ? meta.projectDir.trim() : ""

  if (!fromMeta || meta?.projectType === "code") {
    return null
  }

  return {
    projectDir: fromMeta,
    serviceUrl: typeof meta?.serviceUrl === "string" ? meta.serviceUrl : "",
  }
}

export const imageEditSourceArtifactID = (artifact: AgentArtifact) =>
  metadataString(artifact, "sourceArtifactID") ||
  metadataString(artifact, "sourceArtifactId")

const isImageEditVersionArtifact = (artifact: AgentArtifact) =>
  isImageArtifact(artifact) &&
  metadataString(artifact, "operation") === "edit_image" &&
  !!imageEditSourceArtifactID(artifact)

export const shouldIncludeArtifactInSavedList = (
  artifact: AgentArtifact,
  selectedArtifactID: string | null
) => !isImageEditVersionArtifact(artifact) || artifact.id === selectedArtifactID

export const nextImageEditVersionsForSelection = (
  versions: AgentArtifact[],
  selectedArtifactID: string | null,
  artifact: AgentArtifact | null
) => {
  if (!selectedArtifactID) return []
  if (!artifact) return versions
  if (!isImageArtifact(artifact)) return []
  return versions.some((version) => version.id === artifact.id)
    ? versions
    : [artifact]
}
