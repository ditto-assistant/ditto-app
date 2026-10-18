import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  type CreativeProjectDraft,
  type CreativeProjectManifestV1,
  CreativeProjectManifestV1Schema,
  readCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { readV2RecentFiles } from "@/lib/v2RecentFiles"

export interface StudioDocumentScope {
  uid: string
  graphKgID: string
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** Project identity is the first canonical document's ID for this first slice. */
export function documentProjectForArtifact(
  graphKgID: string,
  artifact: Pick<
    AgentArtifact,
    "id" | "agentId" | "kgId" | "revision" | "title" | "artifactType"
  >,
  now = Date.now()
): CreativeProjectManifestV1 | null {
  if (
    (artifact.artifactType !== "document" &&
      artifact.artifactType !== "markdown") ||
    (artifact.kgId !== undefined && artifact.kgId !== graphKgID)
  )
    return null
  const output = {
    graphKgID,
    agentId: artifact.agentId,
    artifactId: artifact.id,
    revision: artifact.revision,
  }
  const project = {
    version: 1,
    projectId: artifact.id,
    graphKgID,
    title: artifact.title || "Untitled document",
    medium: "document",
    createdAt: now,
    updatedAt: now,
    inputs: { brief: "", prompt: "", script: "", sources: [] },
    jobs: [],
    outputs: [{ ...output, jobId: null }],
    selectedOutput: output,
    exportRecipe: null,
    provenance: { attribution: "", rights: "", notes: "" },
  }
  const parsed = CreativeProjectManifestV1Schema.safeParse(project)
  return parsed.success ? parsed.data : null
}

export interface RecentStudioDocumentDrafts {
  drafts: CreativeProjectDraft[]
  invalidCount: number
  storageUnavailable: boolean
}

/** Reuse Library's recent artifact IDs as the local discovery index. */
export function recentStudioDocumentDrafts(
  scope: StudioDocumentScope,
  storage?: DraftStorage
): RecentStudioDocumentDrafts {
  if (!scope.uid.trim())
    return { drafts: [], invalidCount: 0, storageUnavailable: false }
  const drafts: CreativeProjectDraft[] = []
  let invalidCount = 0
  let storageUnavailable = false
  for (const recent of readV2RecentFiles(scope.uid, scope.graphKgID, storage)) {
    const result = readCreativeProjectDraft(
      { ...scope, projectId: recent.artifactId },
      storage
    )
    if (result.status === "invalid") invalidCount += 1
    if (result.status === "unavailable") storageUnavailable = true
    if (result.status !== "ready") continue
    const project = result.draft.manifest
    const selected = project.selectedOutput
    if (
      project.medium !== "document" ||
      selected?.agentId !== recent.agentId ||
      selected.artifactId !== recent.artifactId
    )
      continue
    drafts.push(result.draft)
  }
  return { drafts, invalidCount, storageUnavailable }
}
