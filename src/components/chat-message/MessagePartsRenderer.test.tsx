import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import MessagePartsRenderer from "./MessagePartsRenderer"

const mockViewArtifact = vi.fn()

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({
    viewArtifact: mockViewArtifact,
  }),
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({
    handleImageClick: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const artifactResult = (
  id: string,
  artifact: Record<string, unknown>,
  operation?: string
): ContentV2 => ({
  type: "tool_result",
  content: "",
  toolCallResponse: {
    id,
    output: JSON.stringify(operation ? { operation, artifact } : { artifact }),
  },
})

describe("MessagePartsRenderer artifact tool labels", () => {
  it("uses artifact operation labels for completed create and present calls", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-create",
          name: "artifacts",
          args: `{"operation":"create","path":"test_artifact.md"}`,
        },
      },
      artifactResult("call-create", {
        id: "artifact-1",
        title: "test_artifact.md",
        path: "test_artifact.md",
        revision: 1,
      }),
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-present",
          name: "artifacts",
          args: `{"artifact_id":"artifact-1","operation":"present"}`,
        },
      },
      artifactResult("call-present", {
        id: "artifact-1",
        title: "test_artifact.md",
        path: "test_artifact.md",
        revision: 1,
      }),
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-tools" />
    ))

    expect(screen.getByText("Created artifact")).toBeInTheDocument()
    expect(screen.getByText("Presented artifact")).toBeInTheDocument()
    expect(screen.queryByText("Updated artifacts")).not.toBeInTheDocument()
  })

  it("opens artifact results that only return artifact_id", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-present",
          name: "artifacts",
          args: `{"artifact_id":"artifact-1","operation":"present"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-present",
          output: JSON.stringify({
            artifact_id: "artifact-1",
            operation: "present",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-present" />
    ))

    expect(screen.getAllByText("Presented artifact").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText("Open"))
    expect(mockViewArtifact).toHaveBeenCalledWith("artifact-1")
  })

  it("renders artifact tool errors as error results", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-error",
          name: "artifacts",
          args: `{"operation":"delete"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-error",
          output: JSON.stringify({
            error: 'unsupported artifacts operation "delete"',
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-error" />
    ))

    expect(screen.getByText("Artifact error")).toBeInTheDocument()
    expect(
      screen.getAllByText('unsupported artifacts operation "delete"').length
    ).toBeGreaterThan(0)
    expect(screen.queryByText("Research Results")).not.toBeInTheDocument()
  })
})

describe("MessagePartsRenderer attachments", () => {
  it("renders Markdown attachments as documents", () => {
    const parts: ContentV2[] = [
      {
        type: "text/markdown",
        content: "https://example.com/notes.md",
        originalFilename: "notes.md",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="markdown-attachment" />
    ))

    expect(screen.getByText("Markdown File")).toBeInTheDocument()
    expect(screen.getByText("notes.md")).toBeInTheDocument()
    expect(
      screen.getByLabelText("Open Markdown file: notes.md")
    ).toBeInTheDocument()
  })
})
