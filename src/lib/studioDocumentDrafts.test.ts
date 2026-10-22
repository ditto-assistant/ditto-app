import { describe, expect, it } from "vitest"
import {
  creativeProjectDraftKey,
  writeCreativeProjectDraft,
} from "./creativeProjectManifest"
import {
  documentProjectForArtifact,
  recentStudioDocumentDrafts,
} from "./studioDocumentDrafts"
import { recordV2RecentFile } from "./v2RecentFiles"

const scope = { uid: "member-a", graphKgID: "app_42_owner" }
const artifact = {
  id: "document-1",
  agentId: "main",
  kgId: scope.graphKgID,
  revision: 3,
  title: "Workshop notes",
  artifactType: "document",
}

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

describe("Studio document drafts", () => {
  it("anchors a project to a canonical document without storing its body", () => {
    const project = documentProjectForArtifact(scope.graphKgID, artifact, 100)
    expect(project).toMatchObject({
      projectId: artifact.id,
      graphKgID: scope.graphKgID,
      medium: "document",
      selectedOutput: {
        graphKgID: scope.graphKgID,
        agentId: "main",
        artifactId: artifact.id,
        revision: 3,
      },
    })
    expect(project?.jobs).toEqual([])
    expect(JSON.stringify(project)).not.toContain("content")
    expect(documentProjectForArtifact("another-graph", artifact)).toBeNull()
    expect(
      documentProjectForArtifact(scope.graphKgID, {
        ...artifact,
        artifactType: "image",
      })
    ).toBeNull()
  })

  it("anchors the Library markdown document without changing its canonical type", () => {
    const markdown = {
      ...artifact,
      artifactType: "markdown",
      fileType: "md",
      contentType: "text/markdown",
      path: "documents/document-1.md",
    }
    expect(
      documentProjectForArtifact(scope.graphKgID, markdown, 100)
    ).toMatchObject({
      projectId: markdown.id,
      medium: "document",
      selectedOutput: { artifactId: markdown.id, revision: markdown.revision },
    })
    expect(markdown.artifactType).toBe("markdown")
    expect(documentProjectForArtifact("another-graph", markdown)).toBeNull()
  })

  it("discovers only the current account and graph's recent canonical drafts", () => {
    const storage = memoryStorage()
    const project = documentProjectForArtifact(scope.graphKgID, artifact, 100)!
    recordV2RecentFile(scope.uid, scope.graphKgID, artifact, 101, storage)
    expect(
      writeCreativeProjectDraft(
        { ...scope, projectId: artifact.id },
        project,
        0,
        storage,
        102
      )
    ).toEqual({ status: "saved", localRevision: 1 })

    expect(recentStudioDocumentDrafts(scope, storage).drafts).toMatchObject([
      { manifest: { projectId: artifact.id }, localRevision: 1 },
    ])
    expect(
      recentStudioDocumentDrafts({ ...scope, uid: "member-b" }, storage).drafts
    ).toEqual([])
    expect(
      recentStudioDocumentDrafts({ ...scope, graphKgID: "other" }, storage)
        .drafts
    ).toEqual([])
  })

  it("rejects a corrupt local note without blocking its Library recent file", () => {
    const storage = memoryStorage()
    recordV2RecentFile(scope.uid, scope.graphKgID, artifact, 101, storage)
    storage.setItem(
      creativeProjectDraftKey({ ...scope, projectId: artifact.id }),
      "{broken"
    )
    expect(recentStudioDocumentDrafts(scope, storage)).toEqual({
      drafts: [],
      invalidCount: 1,
      storageUnavailable: false,
    })
  })
})
