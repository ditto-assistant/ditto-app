import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { findDocxJobArtifact } from "./taskArtifacts"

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
