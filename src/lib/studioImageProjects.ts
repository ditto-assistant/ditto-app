import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  type CreativeProjectDraft,
  type CreativeProjectManifestV1,
  CreativeProjectManifestV1Schema,
  readCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { readV2RecentFiles } from "@/lib/v2RecentFiles"

export interface StudioImageScope {
  uid: string
  graphKgID: string
}

type ImageIdentity = Pick<
  AgentArtifact,
  | "id"
  | "agentId"
  | "kgId"
  | "revision"
  | "title"
  | "artifactType"
  | "contentType"
>

function imageRef(graphKgID: string, artifact: ImageIdentity) {
  if (
    !artifact.id.trim() ||
    !artifact.agentId.trim() ||
    !Number.isInteger(artifact.revision) ||
    artifact.revision < 0 ||
    (artifact.kgId !== undefined && artifact.kgId !== graphKgID) ||
    (artifact.artifactType !== "image_generation" &&
      !artifact.contentType.startsWith("image/"))
  )
    return null
  return {
    graphKgID,
    agentId: artifact.agentId,
    artifactId: artifact.id,
    revision: artifact.revision,
  }
}

/** Every Studio image version is a canonical Library artifact, not a copied URL. */
export function imageProjectForArtifact(
  graphKgID: string,
  artifact: ImageIdentity,
  prompt: string,
  now = Date.now()
): CreativeProjectManifestV1 | null {
  const ref = imageRef(graphKgID, artifact)
  if (!ref) return null
  const project = {
    version: 1,
    projectId: artifact.id,
    graphKgID,
    title: (artifact.title.trim() || "Untitled image").slice(0, 200),
    medium: "image",
    createdAt: now,
    updatedAt: now,
    inputs: { brief: "", prompt, script: "", sources: [] },
    jobs: [],
    outputs: [{ ...ref, jobId: null }],
    selectedOutput: ref,
    exportRecipe: {
      format: artifact.contentType.startsWith("image/")
        ? artifact.contentType.slice(6).split(";")[0] || "image"
        : "image",
      options: {},
    },
    provenance: { attribution: "", rights: "", notes: "" },
  }
  const parsed = CreativeProjectManifestV1Schema.safeParse(project)
  return parsed.success ? parsed.data : null
}

export function addImageVersion(
  project: CreativeProjectManifestV1,
  artifact: ImageIdentity,
  prompt: string,
  now = Date.now()
): CreativeProjectManifestV1 | null {
  if (project.medium !== "image") return null
  const ref = imageRef(project.graphKgID, artifact)
  if (!ref) return null
  const alreadyListed = project.outputs.some(
    (output) =>
      output.agentId === ref.agentId &&
      output.artifactId === ref.artifactId &&
      output.revision === ref.revision
  )
  const selected = project.selectedOutput
  const next = {
    ...project,
    updatedAt: Math.max(project.updatedAt, now),
    inputs: {
      ...project.inputs,
      prompt,
      sources:
        selected &&
        !project.inputs.sources.some(
          (source) =>
            source.agentId === selected.agentId &&
            source.artifactId === selected.artifactId &&
            source.revision === selected.revision
        )
          ? [...project.inputs.sources, selected]
          : project.inputs.sources,
    },
    outputs: alreadyListed
      ? project.outputs
      : [...project.outputs, { ...ref, jobId: null }],
    selectedOutput: ref,
  }
  const parsed = CreativeProjectManifestV1Schema.safeParse(next)
  return parsed.success ? parsed.data : null
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** Library recents remains the local discovery index for first image artifacts. */
export function recentStudioImageDrafts(
  scope: StudioImageScope,
  storage?: DraftStorage
): CreativeProjectDraft[] {
  if (!scope.uid.trim()) return []
  return readV2RecentFiles(scope.uid, scope.graphKgID, storage).flatMap(
    (recent) => {
      const result = readCreativeProjectDraft(
        { ...scope, projectId: recent.artifactId },
        storage
      )
      if (result.status !== "ready") return []
      const project = result.draft.manifest
      return project.medium === "image" &&
        project.outputs.some(
          (output) =>
            output.agentId === recent.agentId &&
            output.artifactId === recent.artifactId
        )
        ? [result.draft]
        : []
    }
  )
}
