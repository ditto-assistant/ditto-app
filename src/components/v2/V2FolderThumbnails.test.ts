import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { selectV2FolderThumbnail } from "./V2FilesSurface"

function artifact(
  overrides: Partial<AgentArtifact> & Pick<AgentArtifact, "id" | "title">
): AgentArtifact {
  const { id, title, ...rest } = overrides
  return {
    id,
    kgId: "",
    userId: "user-1",
    agentId: "main",
    path: title,
    title,
    artifactType: "document",
    fileType: "md",
    contentType: "text/markdown",
    content: "",
    downloadURL: "",
    fileURL: "",
    previewURL: "",
    storageKey: "",
    fileID: "",
    originalFilename: "",
    sourcePairID: "",
    sourceUserContentID: null,
    messageRole: "assistant",
    contentIndex: null,
    revision: 1,
    editable: true,
    sizeBytes: 100,
    totalLines: 1,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    ...rest,
  }
}

describe("V2 folder thumbnails", () => {
  it("selects a real image preview from the full artifact dataset", () => {
    const preview = selectV2FolderThumbnail(
      "images",
      [
        artifact({ id: "doc", title: "Launch memo" }),
        artifact({
          id: "image",
          title: "Memory map sketch",
          artifactType: "image",
          fileType: "png",
          contentType: "image/png",
          previewURL: "/assets/simulator/memory-map-sketch.png",
          updatedAt: "2026-08-02T00:00:00.000Z",
        }),
      ],
      () => 0,
      "",
      0
    )

    expect(preview).toMatchObject({
      kind: "image",
      meta: "PNG",
      title: "Memory map sketch",
    })
    expect(preview?.imageURL).toContain(
      "/assets/simulator/memory-map-sketch.png"
    )
  })

  it("uses real file and project names for non-image covers", () => {
    const docs = selectV2FolderThumbnail(
      "docs",
      [artifact({ id: "doc", title: "Google Drive Access Rollout Memo" })],
      () => 0,
      "",
      0
    )
    const projects = selectV2FolderThumbnail(
      "projects",
      [
        artifact({
          id: "project-file",
          title: "index.html",
          metadata: { projectDir: "projects/client-portal" },
        }),
      ],
      () => 0,
      "",
      0
    )

    expect(docs).toMatchObject({
      kind: "document",
      meta: "MD",
      title: "Google Drive Access Rollout Memo",
    })
    expect(projects).toMatchObject({
      kind: "project",
      meta: "Project",
      title: "client-portal",
    })
  })

  it("only gives Recents a cover when the file was actually opened", () => {
    const oldFile = artifact({ id: "old", title: "Older file" })
    const recentFile = artifact({ id: "recent", title: "Recently opened" })
    const accessedAt = (value: AgentArtifact) =>
      value.id === recentFile.id ? 200 : 0

    expect(
      selectV2FolderThumbnail(
        "recents",
        [oldFile, recentFile],
        accessedAt,
        "",
        0
      )
    ).toMatchObject({ title: "Recently opened" })
    expect(
      selectV2FolderThumbnail("recents", [oldFile], accessedAt, "", 0)
    ).toBeNull()
  })

  it("uses the real workspace label and graph count for Memories", () => {
    expect(
      selectV2FolderThumbnail("memories", [], () => 0, "Personal", 4)
    ).toEqual({
      imageURL: "",
      kind: "memory",
      meta: "4 graphs",
      title: "Personal",
    })
  })
})
