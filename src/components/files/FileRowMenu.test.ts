import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { artifactDetails } from "./FileRowMenu"

const artifact = {
  id: "artifact-1",
  agentId: "agent-9",
  title: "Project brief",
  path: "notes/project-brief.md",
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
  totalLines: 12,
  createdAt: "2026-08-01T12:00:00Z",
  updatedAt: "2026-08-02T12:00:00Z",
} as AgentArtifact

describe("artifactDetails", () => {
  // The dialog renders its Subjects section only when both ids are present, so
  // dropping either one silently removes the section from V2.
  it("carries the ids the details dialog needs to load subjects", () => {
    const details = artifactDetails(artifact)

    expect(details.kind).toBe("file")
    expect(details.agentId).toBe("agent-9")
    expect(details.artifactId).toBe("artifact-1")
  })

  it("shows the size when the server sent one", () => {
    const size = (details: ReturnType<typeof artifactDetails>) =>
      details.fields.find((field) => field.label === "Size")?.value
    expect(size(artifactDetails({ ...artifact, sizeBytes: 672 }))).toBe("672 B")
    expect(size(artifactDetails(artifact))).toBeUndefined()
  })

  it("describes the file with the same fields prod shows", () => {
    const details = artifactDetails(artifact)

    expect(details.fields.map((field) => field.label)).toEqual([
      "Type",
      "Path",
      "Lines",
      "Updated",
      "Created",
    ])
    expect(details.fields[1]).toMatchObject({
      value: "notes/project-brief.md",
      mono: true,
    })
  })

  it("falls back to the path when the file has no title", () => {
    const details = artifactDetails({ ...artifact, title: "" })

    expect(details.title).toBe("notes/project-brief.md")
  })
})
