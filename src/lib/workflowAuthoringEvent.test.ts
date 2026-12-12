import { describe, expect, it } from "vitest"
import {
  isWorkflowAuthoringFailureMarker,
  workflowAuthoringMarker,
} from "./workflowAuthoringEvent"

describe("workflowAuthoringMarker", () => {
  it("shows a server-owned completion marker", () => {
    expect(
      workflowAuthoringMarker("Workflow is ready", "workflow_authoring")
    ).toBe("Workflow is ready")
    expect(
      workflowAuthoringMarker(
        "Workflow authoring was interrupted",
        "workflow_authoring"
      )
    ).toBe("Workflow authoring was interrupted")
  })

  it("does not promote typed or arbitrary content to an event", () => {
    expect(workflowAuthoringMarker("Workflow is ready")).toBeNull()
    expect(workflowAuthoringMarker("Workflow is ready", "mcp")).toBeNull()
    expect(
      workflowAuthoringMarker("Do something else", "workflow_authoring")
    ).toBeNull()
  })
})

describe("isWorkflowAuthoringFailureMarker", () => {
  it("identifies failed and interrupted workflow authoring markers", () => {
    expect(
      isWorkflowAuthoringFailureMarker("Workflow authoring could not start")
    ).toBe(true)
    expect(
      isWorkflowAuthoringFailureMarker("Workflow authoring was interrupted")
    ).toBe(true)
    expect(isWorkflowAuthoringFailureMarker("Workflow is ready")).toBe(false)
    expect(isWorkflowAuthoringFailureMarker("Workflow change is ready")).toBe(
      false
    )
    expect(isWorkflowAuthoringFailureMarker(null)).toBe(false)
  })
})
