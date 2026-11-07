import { describe, expect, it } from "vitest"
import { workflowAuthoringMarker } from "./workflowAuthoringEvent"

describe("workflowAuthoringMarker", () => {
  it("shows a server-owned completion marker", () => {
    expect(
      workflowAuthoringMarker("Workflow is ready", "workflow_authoring")
    ).toBe("Workflow is ready")
  })

  it("does not promote typed or arbitrary content to an event", () => {
    expect(workflowAuthoringMarker("Workflow is ready")).toBeNull()
    expect(workflowAuthoringMarker("Workflow is ready", "mcp")).toBeNull()
    expect(
      workflowAuthoringMarker("Do something else", "workflow_authoring")
    ).toBeNull()
  })
})
