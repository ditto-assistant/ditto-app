import { describe, expect, it } from "vitest"
import { writeCreativeProjectDraft } from "./creativeProjectManifest"
import {
  addImageVersion,
  imageProjectForArtifact,
  recentStudioImageDrafts,
} from "./studioImageProjects"
import { recordV2RecentFile } from "./v2RecentFiles"

const scope = { uid: "person-a", graphKgID: "" }
const source = {
  id: "image-1",
  agentId: "main",
  revision: 1,
  title: "Blue bird",
  artifactType: "image_generation",
  contentType: "image/png",
}

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

describe("Studio image projects", () => {
  it("keeps generated and edited images as canonical output versions", () => {
    const first = imageProjectForArtifact("", source, "A blue bird", 100)!
    const next = addImageVersion(
      first,
      { ...source, id: "image-2", title: "Blue bird in flight" },
      "Put the bird in flight",
      101
    )!

    expect(next.outputs.map((output) => output.artifactId)).toEqual([
      "image-1",
      "image-2",
    ])
    expect(next.selectedOutput?.artifactId).toBe("image-2")
    expect(first.exportRecipe?.format).toBe("png")
    expect(
      imageProjectForArtifact(
        "",
        { ...source, contentType: "image/webp" },
        "A blue bird",
        100
      )?.exportRecipe?.format
    ).toBe("webp")
    expect(next.inputs.sources.map((ref) => ref.artifactId)).toEqual([
      "image-1",
    ])
    expect(JSON.stringify(next)).not.toContain("downloadURL")
    expect(JSON.stringify(next)).not.toContain("contentBase64")
    expect(addImageVersion(next, source, "Again", 102)?.outputs).toHaveLength(2)
    expect(
      addImageVersion(
        next,
        { ...source, id: "wrong", kgId: "another" },
        "",
        102
      )
    ).toBeNull()
  })

  it("discovers saved image projects only in the matching account and graph", () => {
    const storage = memoryStorage()
    const project = imageProjectForArtifact("", source, "A blue bird", 100)!
    recordV2RecentFile(scope.uid, scope.graphKgID, source, 101, storage)
    expect(
      writeCreativeProjectDraft(
        { ...scope, projectId: project.projectId },
        project,
        0,
        storage,
        102
      ).status
    ).toBe("saved")
    expect(recentStudioImageDrafts(scope, storage)).toHaveLength(1)
    expect(
      recentStudioImageDrafts({ ...scope, uid: "person-b" }, storage)
    ).toEqual([])
    expect(
      recentStudioImageDrafts({ ...scope, graphKgID: "graph-b" }, storage)
    ).toEqual([])
  })
})
