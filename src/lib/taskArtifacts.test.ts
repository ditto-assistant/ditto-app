import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { findDocxJobArtifact, jobHasProject } from "./taskArtifacts"

const artifact = (id: string, path: string, fileType: string) =>
  ({ id, path, fileType, contentType: "", title: path }) as AgentArtifact

describe("completed DOCX task navigation", () => {
  it("selects the exact document artifact instead of a project artifact", () => {
    const result = findDocxJobArtifact([
      artifact("project-1", "workspace.zip", "zip"),
      artifact("docx-7", "reports/risk_status.docx", "docx"),
    ])

    expect(result?.id).toBe("docx-7")
    expect(result?.path).toBe("reports/risk_status.docx")
  })

  it("returns no navigation target while the document artifact is missing", () => {
    expect(
      findDocxJobArtifact([artifact("project-1", "workspace.zip", "zip")])
    ).toBeUndefined()
  })
})

describe("jobHasProject", () => {
  const projects = [
    { projectDir: "one", agentId: "code" },
    { projectDir: "two", agentId: "main" },
  ]
  const made = (projectDir?: string) => [
    { metadata: projectDir ? { projectDir } : {} },
  ]

  it("needs a listed project that this run saved files into", () => {
    expect(jobHasProject("code", projects, made("one"))).toBe(true)
    expect(jobHasProject(undefined, projects, made("two"))).toBe(true)
  })

  it("is not fooled by another task's or another agent's project", () => {
    expect(jobHasProject("code", projects, [])).toBe(false)
    expect(jobHasProject("code", projects, made())).toBe(false)
    expect(jobHasProject("code", projects, made("two"))).toBe(false)
    expect(jobHasProject("code", [], made("one"))).toBe(false)
  })
})
