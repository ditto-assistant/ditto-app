import { describe, expect, it } from "vitest"
import {
  clearCreativeProjectDraft,
  creativeProjectDraftKey,
  type CreativeProjectDraftScope,
  type CreativeProjectManifestV1,
  CreativeProjectManifestV1Schema,
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "./creativeProjectManifest"

const scope: CreativeProjectDraftScope = {
  uid: "member-a",
  graphKgID: "app_42_owner",
  projectId: "project-1",
}

const source = {
  graphKgID: scope.graphKgID,
  agentId: "main",
  artifactId: "source-1",
  revision: 2,
}
const output = {
  graphKgID: scope.graphKgID,
  agentId: "main",
  artifactId: "output-1",
  revision: 1,
  jobId: "job-1",
}
const selectedOutput = {
  graphKgID: output.graphKgID,
  agentId: output.agentId,
  artifactId: output.artifactId,
  revision: output.revision,
}

const manifest = (): CreativeProjectManifestV1 => ({
  version: 1,
  projectId: scope.projectId,
  graphKgID: scope.graphKgID,
  title: "Portrait variation",
  medium: "image",
  createdAt: 100,
  updatedAt: 101,
  inputs: {
    brief: "Keep the subject recognizable",
    prompt: "Warm window light",
    script: "",
    sources: [source],
  },
  jobs: [
    {
      graphKgID: scope.graphKgID,
      jobId: "job-1",
      attempt: 1,
      provider: "example-provider",
      model: "example-model",
      parameters: { quality: "high", seed: 3 },
    },
  ],
  outputs: [output],
  selectedOutput,
  exportRecipe: { format: "png", options: { width: 1024 } },
  provenance: {
    attribution: "User reference image",
    rights: "User supplied",
    notes: "",
  },
})

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

describe("creative project manifest", () => {
  it("references a selected canonical output without storing its body", () => {
    const project = manifest()
    expect(CreativeProjectManifestV1Schema.safeParse(project).success).toBe(
      true
    )
    expect(JSON.stringify(project)).not.toContain("contentBase64")
    expect(JSON.stringify(project)).not.toContain("downloadURL")
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        content: "copied artifact body",
      }).success
    ).toBe(false)
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        outputs: [{ ...output, downloadURL: "https://files.example/body" }],
      }).success
    ).toBe(false)
  })

  it("rejects cross-graph references and a selected output absent from outputs", () => {
    const project = manifest()
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        selectedOutput: source,
      }).success
    ).toBe(false)
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        selectedOutput: null,
        inputs: {
          ...project.inputs,
          sources: [{ ...source, graphKgID: "another-graph" }],
        },
      }).success
    ).toBe(false)
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        selectedOutput: null,
        jobs: [{ ...project.jobs[0], graphKgID: "another-graph" }],
      }).success
    ).toBe(false)
    expect(
      CreativeProjectManifestV1Schema.safeParse({
        ...project,
        jobs: [],
      }).success
    ).toBe(false)
  })

  it("saves a scoped local draft and rejects stale writes", () => {
    const storage = memoryStorage()
    const project = manifest()
    expect(writeCreativeProjectDraft(scope, project, 0, storage, 200)).toEqual({
      status: "saved",
      localRevision: 1,
    })
    expect(readCreativeProjectDraft(scope, storage)).toMatchObject({
      status: "ready",
      draft: { localRevision: 1, manifest: project },
    })
    expect(writeCreativeProjectDraft(scope, project, 0, storage, 201)).toEqual({
      status: "conflict",
    })
    expect(writeCreativeProjectDraft(scope, project, 1, storage, 201)).toEqual({
      status: "saved",
      localRevision: 2,
    })
  })

  it("keeps local recovery separate by user, graph, and project", () => {
    const storage = memoryStorage()
    expect(
      writeCreativeProjectDraft(scope, manifest(), 0, storage, 200).status
    ).toBe("saved")
    for (const changed of [
      { ...scope, uid: "member-b" },
      { ...scope, graphKgID: "" },
      { ...scope, projectId: "project-2" },
    ]) {
      expect(readCreativeProjectDraft(changed, storage)).toEqual({
        status: "missing",
      })
    }
    expect(clearCreativeProjectDraft(scope, storage)).toBe(true)
    expect(readCreativeProjectDraft(scope, storage)).toEqual({
      status: "missing",
    })
  })

  it("refuses future, malformed, and cross-scope records without overwriting them", () => {
    const storage = memoryStorage()
    const key = creativeProjectDraftKey(scope)
    storage.setItem(key, JSON.stringify({ storageVersion: 2 }))
    expect(readCreativeProjectDraft(scope, storage)).toEqual({
      status: "invalid",
    })
    expect(
      writeCreativeProjectDraft(scope, manifest(), 0, storage, 200)
    ).toEqual({ status: "invalid" })
    expect(storage.getItem(key)).toBe(JSON.stringify({ storageVersion: 2 }))
    storage.setItem(key, "not json")
    expect(readCreativeProjectDraft(scope, storage).status).toBe("invalid")
  })

  it("reports storage failure separately from a successful local save", () => {
    const unavailable = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
    }
    expect(readCreativeProjectDraft(scope, unavailable).status).toBe(
      "unavailable"
    )
    expect(
      writeCreativeProjectDraft(scope, manifest(), 0, unavailable, 200).status
    ).toBe("unavailable")
  })
})
