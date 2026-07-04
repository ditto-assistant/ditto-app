import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import {
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY,
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE,
} from "@/lib/androidModeration"

const mockViewArtifact = vi.fn()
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

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({
      theme: "system",
      accent: null,
      customPalette: null,
      fontFamily: "system",
      fontSize: "medium",
      textSpacing: "normal",
      density: "comfortable",
      radius: "default",
      userChat: { family: "system", style: "normal" },
      agentChat: { family: "system", style: "normal" },
    }),
    setAppearance: vi.fn(),
    resetAppearance: vi.fn(),
    effectiveTheme: () => "light",
  }),
}))

vi.mock("@/components/modals/Settings/Settings", () => ({
  SettingsInlineTabContent: (props: { tab: string; target?: string }) => (
    <div>
      {props.target ?? props.tab} settings inline content
      <span data-testid="inline-tab">{props.tab}</span>
      <span data-testid="inline-target">{props.target ?? ""}</span>
    </div>
  ),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isLoading: false,
    data: {
      preferences: {
        enterKeyBehavior: "send",
      },
    },
  }),
  useUserPreferences: () => ({
    isPending: false,
    mutate: vi.fn(),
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
  if (activityToggle.getAttribute("aria-expanded") === "false") {
    fireEvent.click(activityToggle)
  }
  expect(activityToggle).toHaveAttribute("aria-expanded", "true")
  return activityToggle
}

describe("MessagePartsRenderer activity grouping", () => {
  it("groups recalled memories, reasoning, and actions but shows them expanded", () => {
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
    expect(activityToggle).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText("2 memories + reasoning + 1 action")
    ).toBeInTheDocument()
    expect(screen.getByText("Answer stays visible.")).toBeInTheDocument()
    expect(screen.getByText("Recalled Memories (2)")).toBeInTheDocument()
    expect(screen.getByText("Thought process")).toBeInTheDocument()
    expect(screen.getAllByText("Searched the web").length).toBeGreaterThan(0)

    fireEvent.click(activityToggle)

    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByText("2 memories + reasoning + 1 action")
    ).toBeInTheDocument()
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
    expect(activityToggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getAllByText("Searching the web...").length).toBeGreaterThan(
      0
    )
    expect(screen.getByText("1 action")).toBeInTheDocument()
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
  it("shows ordinary tool activity expanded inline by default", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-web",
          name: "search_web",
          args: `{"queries":["ditto"]}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-web",
          output: JSON.stringify({
            queries: [
              {
                query: "ditto",
                results: [{ title: "Ditto", url: "https://example.com" }],
              },
            ],
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="expanded-tools" />
    ))

    expect(screen.getByRole("button", { name: /Worked/i })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    expect(screen.getAllByText("Searched the web").length).toBeGreaterThan(0)
    expect(screen.getByText("ditto")).toBeInTheDocument()
  })

  it("keeps surface-opening app actions inside the normal tool activity stream", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-open-files",
          output: JSON.stringify({
            kind: "app_action",
            action: {
              id: "open-files",
              kind: "open_surface",
              surface: "files",
              title: "Open Files",
              description: "Review the files Ditto just found.",
              cta: "Open Files",
            },
          }),
        },
      },
    ]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="app-action" />)

    expect(screen.getByRole("button", { name: /Worked/i })).toBeInTheDocument()
    expect(
      screen.queryByRole("article", { name: "Open Files" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Open Files" })).toBeNull()
  })

  it("renders ui_action setting results as chat action bubbles", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-open-theme",
          output: JSON.stringify({
            kind: "ui_action",
            title: "Open Theme Settings",
            description:
              "Open your Theme settings to personalize the app's look.",
            action: {
              target: "preferences.theme",
              type: "open_setting",
            },
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-open-accent",
          output: JSON.stringify({
            title: "Open Accent Settings",
            target: "preferences.accent",
            description:
              "Open your Accent color settings to personalize your highlights.",
            action: "open_setting",
          }),
        },
      },
    ]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="ui-action" />)

    expect(
      screen.queryByRole("button", { name: /Working|Worked/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("article", { name: "Open Theme Settings" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("preferences.theme settings inline content", {
        exact: false,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("article", { name: "Open Accent Settings" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("preferences.accent settings inline content", {
        exact: false,
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/"kind": "ui_action"/)).toBeNull()
  })

  it("renders generic preferences actions as inline settings instead of an open-settings button", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-open-preferences",
          output: JSON.stringify({
            kind: "open_settings_tab",
            tab: "preferences",
            target: "preferences",
            title: "Personalization Settings",
            description: "Tune how Ditto looks and feels.",
            cta: "Open in Settings",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="preferences-action" />
    ))

    expect(
      screen.queryByRole("button", { name: /Working|Worked/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("article", { name: "Personalization Settings" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open in Settings" })
    ).toBeNull()
    expect(
      screen.getByText("preferences settings inline content", { exact: false })
    ).toBeInTheDocument()
  })

  it("renders every settings tab action inline instead of as an open-settings button", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-open-models",
          output: JSON.stringify({
            kind: "open_settings_tab",
            tab: "models",
            title: "Model Settings",
            description: "Choose the model Ditto should use.",
            cta: "Open in Settings",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="models-action" />
    ))

    expect(
      screen.getByRole("article", { name: "Model Settings" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("models settings inline content")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open in Settings" })
    ).toBeNull()
  })

  it("renders capability walkthrough settings tools inline in chat", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-discover-preferences",
          output: JSON.stringify({
            kind: "capability_walkthrough",
            query: "change my theme",
            capabilities: [
              {
                title: "Interface",
                summary: "Personalize the app.",
                category: "account",
                kind: "settings",
                how_to: ["Open Settings", "Pick a theme"],
                deep_link: "/settings/preferences",
                example_queries: ["switch to dark mode"],
              },
            ],
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="walkthrough-inline" />
    ))

    expect(
      screen.queryByRole("button", { name: /Working|Worked/i })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Walkthrough")).toBeInTheDocument()
    expect(
      screen.getByText("preferences settings inline content")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Open full settings/i })
    ).toBeInTheDocument()
  })

  it("renders GitHub linking actions as the GitHub app control only", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-link-github",
          output: JSON.stringify({
            title: "Link GitHub",
            description: "Connect GitHub so Ditto can work with repositories.",
            target: "github",
            action: "open_setting",
            cta: "Open in Settings",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="github-action" />
    ))

    expect(
      screen.getByRole("article", { name: "Link GitHub" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("github settings inline content", { exact: false })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open in Settings" })
    ).toBeNull()
    expect(screen.queryByText("apps settings inline content")).toBeNull()
  })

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
