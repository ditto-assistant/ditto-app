import { BookmarkCheck, File, FileImage, FileText, Volume2 } from "lucide-solid"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  isAudioArtifact,
  isImageArtifact,
  isPdfArtifact,
} from "@/lib/artifactTypes"

export const getArtifactIcon = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return BookmarkCheck
  if (isAudioArtifact(artifact)) return Volume2
  if (isImageArtifact(artifact)) return FileImage
  if (artifact.fileType === "markdown") return FileText
  return File
}

export const getArtifactKindLabel = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return "Bookmark"
  if (artifact.artifactType === "image_generation") return "Generated image"
  if (isImageArtifact(artifact)) return "Image"
  if (isPdfArtifact(artifact)) return "PDF"
  if (isAudioArtifact(artifact)) return "Audio"
  if (artifact.artifactType === "attachment") {
    return artifact.fileType === "markdown"
      ? "Markdown attachment"
      : "Attachment"
  }
  return artifact.fileType === "markdown" ? "Markdown" : artifact.fileType
}
