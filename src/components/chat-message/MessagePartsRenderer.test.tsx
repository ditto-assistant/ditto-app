import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import {
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY,
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE,
} from "@/lib/androidModeration"

const mockViewArtifact = vi.fn()
const mockExecuteUiAction = vi.hoisted(() => vi.fn())
const platformMock = vi.hoisted(() => ({
  info: {
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  },
  isNativePlatform: false,
}))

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

vi.mock("@/hooks/useUiActionExecutor", () => ({
  useUiActionExecutor: () => ({
    executeUiAction: mockExecuteUiAction,
  }),
}))

vi.mock("@/components/chat-message/InlineSettingsActionPanel", () => ({
  InlineSettingsActionPanel: (props: {
    action: { target?: string } | null
  }) => (
    <>
      {props.action ? (
        <div aria-label="Inline settings controls">
          Inline settings panel: {props.action.target ?? "settings"}
        </div>
      ) : null}
    </>
  ),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: vi.fn(() => false),
    viewMemory: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({
    viewSubjectById: vi.fn(),
  }),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => platformMock.info,
  isNativePlatform: () => platformMock.isNativePlatform,
}))

import MessagePartsRenderer from "./MessagePartsRenderer"

beforeEach(() => {
  Object.assign(platformMock.info, {
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  })
  platformMock.isNativePlatform = false
})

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

const openActivity = () => {
  const activityToggle = screen.getByRole("button", {
    name: /Working|Worked/i,
  })
  expect(activityToggle).toHaveAttribute("aria-expanded", "false")
  fireEvent.click(activityToggle)
  expect(activityToggle).toHaveAttribute("aria-expanded", "true")
  return activityToggle
}

describe("MessagePartsRenderer activity grouping", () => {
  it("collapses recalled memories, reasoning, and actions into one activity row", () => {
    const parts: ContentV2[] = [
      {
        type: "seed_memories",
        content: JSON.stringify({
          memories: [
            { pairID: "memory-1", preview: "First recalled memory" },
            { pairID: "memory-2", preview: "Second recalled memory" },
          ],
        }),
      },
      {
        type: "reasoning",
        content: "Checking recent memory and web context.",
        isStreaming: false,
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-search",
          name: "search_web",
          args: `{"query":"ditto"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-search",
          output: JSON.stringify({ results: [] }),
        },
      },
      {
        type: "text",
        content: "Answer stays visible.",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="activity-group" />
    ))

    const activityToggle = screen.getByRole("button", { name: /Worked/i })
    expect(screen.getByText("Worked")).toBeInTheDocument()
    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByText("2 memories + reasoning + 1 action")
    ).toBeInTheDocument()
    expect(screen.getByText("Answer stays visible.")).toBeInTheDocument()

    fireEvent.click(activityToggle)

    expect(activityToggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Recalled Memories (2)")).toBeInTheDocument()
    expect(screen.getByText("Thought process")).toBeInTheDocument()
    expect(screen.getAllByText("Searched the web").length).toBeGreaterThan(0)

    fireEvent.click(activityToggle)

    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByText("Thought process")).toBeInTheDocument()
  })

  it("labels pending activity as Working", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-search",
          name: "search_web",
          args: `{"query":"ditto"}`,
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="working-activity" />
    ))

    const activityToggle = screen.getByRole("button", { name: /Working/i })
    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByText("Searching the web...")).toBeInTheDocument()
    expect(screen.getByText("1 action")).toBeInTheDocument()
  })

  it("renders UI action results directly and opens settings controls inline", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-ui-action",
          name: "ui_action",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-ui-action",
          output: JSON.stringify({
            kind: "ui_action",
            title: "Open settings",
            description: "Ditto can take you there.",
            action: {
              type: "open_setting",
              target: "apps.github",
            },
          }),
        },
      },
    ]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="ui-action" />)

    expect(
      screen.queryByRole("button", { name: /Worked/i })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Open settings")).toBeInTheDocument()
    expect(screen.getByText("Open GitHub")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Adjust/i }))

    expect(mockExecuteUiAction).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Inline settings controls")).toHaveTextContent(
      "Inline settings panel: apps.github"
    )
  })
})

describe("MessagePartsRenderer Android explicit content placeholder", () => {
  it("does not hide content on native Android when safety metadata is present and safe", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Medical guidance discussing suicide prevention resources.",
        safety: {
          flagged: false,
          explicit: false,
          androidDisplayBlocked: false,
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-tagged-safe" />
    ))

    expect(
      screen.queryByTestId("android-explicit-message-placeholder")
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Medical guidance discussing suicide prevention resources."
      )
    ).toBeInTheDocument()
  })

  it("hides flagged stored content on native Android", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Unsafe stored response",
        safety: {
          flagged: true,
          explicit: true,
          androidDisplayBlocked: true,
          code: "moderation_blocked",
        },
      },
      {
        type: "image",
        content: "https://example.com/unsafe-image.png",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-explicit" />
    ))

    expect(
      screen.getByTestId("android-explicit-message-placeholder")
    ).toBeInTheDocument()
    expect(
      screen.getByText(ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE)
    ).toBeInTheDocument()
    expect(
      screen.getByText(ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY)
    ).toBeInTheDocument()
    expect(screen.queryByText("Unsafe stored response")).not.toBeInTheDocument()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })

  it("hides explicit stored text on native Android even without safety metadata", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "He made her come twice before he fucked her.",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-untagged" />
    ))

    expect(
      screen.getByTestId("android-explicit-message-placeholder")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("He made her come twice before he fucked her.")
    ).not.toBeInTheDocument()
  })

  it("renders flagged stored content outside native Android", () => {
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Stored response",
        safety: {
          flagged: true,
          explicit: true,
          androidDisplayBlocked: true,
          code: "moderation_blocked",
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="non-android-explicit" />
    ))

    expect(screen.getByText("Stored response")).toBeInTheDocument()
    expect(
      screen.queryByTestId("android-explicit-message-placeholder")
    ).not.toBeInTheDocument()
  })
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

    expect(screen.getByText("artifact work")).toBeInTheDocument()
    expect(screen.queryByText(/tool calls|responses/)).not.toBeInTheDocument()

    openActivity()

    expect(screen.getByText("Created artifact")).toBeInTheDocument()
    expect(screen.getAllByText("Presented artifact").length).toBeGreaterThan(0)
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

    openActivity()

    expect(screen.getAllByText("Presented artifact").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText("Open"))
    expect(mockViewArtifact).toHaveBeenCalledWith("artifact-1")
  })

  it("opens listed artifact results that only provide artifactURI", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-list",
          name: "artifacts",
          args: `{"operation":"list"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-list",
          output: JSON.stringify({
            artifacts: [
              {
                artifactURI: "ditto://artifact/agent-1/artifact-uri",
                title: "URI artifact",
                path: "docs/uri-artifact.md",
              },
            ],
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-list-uri" />
    ))

    openActivity()
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle artifact result details" })
    )

    const itemButton = screen
      .getByText("docs/uri-artifact.md")
      .closest("button")
    expect(itemButton).not.toBeNull()
    expect(itemButton).not.toBeDisabled()
    fireEvent.click(itemButton!)

    expect(mockViewArtifact).toHaveBeenCalledWith("artifact-uri", "agent-1")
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

    openActivity()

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

  it("opens a Markdown attachment with an artifactId as an editable artifact", () => {
    mockViewArtifact.mockClear()
    const parts: ContentV2[] = [
      {
        type: "text/markdown",
        content: "https://example.com/notes.md",
        originalFilename: "notes.md",
        artifactId: "art-123",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="markdown-editable" />
    ))

    fireEvent.click(screen.getByLabelText("Open Markdown file: notes.md"))
    expect(mockViewArtifact).toHaveBeenCalledWith("art-123")
  })

  it("reserves a fixed frame for single image attachments", () => {
    const parts: ContentV2[] = [
      {
        type: "image",
        content: "/assets/simulator/slow-portrait.svg",
        alt: "Portrait attachment",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="single-image" />
    ))

    const image = screen.getByAltText("Portrait attachment")
    const frame = image.closest("[data-chat-image-frame]")

    expect(frame).toBeInTheDocument()
    expect(frame).toHaveClass("w-72", "sm:w-[28rem]")
    expect(frame?.getAttribute("style")).toContain("aspect-ratio: 4 / 3")
    expect(image).toHaveClass("h-full", "w-full", "object-contain")
  })

  it("reserves one fixed frame for mixed-dimension image galleries", () => {
    const parts: ContentV2[] = [
      {
        type: "image",
        content: "/assets/simulator/slow-wide.svg",
        alt: "Wide attachment",
      },
      {
        type: "image",
        content: "/assets/simulator/slow-portrait.svg",
        alt: "Portrait attachment",
      },
      {
        type: "image",
        content: "/assets/simulator/slow-square.svg",
        alt: "Square attachment",
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="gallery-image" />
    ))

    expect(
      screen.getByRole("region", { name: "Image carousel with 3 images" })
    ).toBeInTheDocument()
    const frames = container.querySelectorAll("[data-chat-image-frame]")
    expect(frames).toHaveLength(1)
    expect(frames[0]).toHaveClass("rounded-md", "border")
    expect(frames[0]?.getAttribute("style")).toContain("aspect-ratio: 4 / 3")
    for (const image of screen.getAllByRole("img")) {
      expect(image).toHaveClass("h-full", "w-full", "object-contain")
    }
  })
})
