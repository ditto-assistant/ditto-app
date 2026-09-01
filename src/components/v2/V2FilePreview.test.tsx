/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import V2FilePreview from "./V2FilePreview"

const artifact = {
  id: "artifact-1",
  agentId: "agent-9",
  title: "Project brief",
  path: "docs/Project brief.md",
  artifactType: "document",
  fileType: "md",
  contentType: "text/markdown",
  userId: "user-1",
  sizeBytes: 20,
  editable: true,
  content: "# Brief",
  createdAt: "2026-07-26T12:00:00Z",
  updatedAt: "2026-07-26T12:00:00Z",
} as AgentArtifact

const mocks = vi.hoisted(() => ({
  rename: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  openImage: vi.fn(),
  read: {
    data: undefined as unknown,
    isPending: false,
    isLoading: false,
    isError: false,
  },
  share: {
    data: undefined as unknown,
    isPending: false,
    isLoading: false,
  },
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({ data: [], isPending: false, isLoading: false }),
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: mocks.openImage }),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

const idleQuery = { data: undefined, isPending: false, isLoading: false }

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactRead: () => mocks.read,
  useAgentArtifactShare: () => mocks.share,
  useShareAccessList: () => idleQuery,
  useUpdateAgentArtifactContent: () => ({
    isPending: false,
    mutate: mocks.update,
  }),
  useRenameAgentArtifact: () => ({ isPending: false, mutate: mocks.rename }),
  useDeleteAgentArtifact: () => ({
    isPending: false,
    mutateAsync: mocks.remove,
  }),
  usePublishAgentArtifactShare: () => ({ isPending: false, mutate: vi.fn() }),
  useUnpublishAgentArtifactShare: () => ({ isPending: false, mutate: vi.fn() }),
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
}))

function renderPreview(onBack = vi.fn()) {
  render(() => (
    <V2FilePreview
      target={{ artifactId: artifact.id, agentId: artifact.agentId, artifact }}
      onBack={onBack}
    />
  ))
  return onBack
}

describe("V2FilePreview", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.read = {
      data: { artifact, content: "# Brief", revision: 3 },
      isPending: false,
      isLoading: false,
      isError: false,
    }
    mocks.share = {
      data: undefined,
      isPending: false,
      isLoading: false,
    }
  })

  // The point of the redesign: chrome is one bar, not header + segmented
  // control + footer.
  it("spends a single bar on chrome", () => {
    renderPreview()
    expect(document.querySelectorAll(".v2-preview-bar")).toHaveLength(1)
    expect(document.querySelector(".v2-editor-tools")).toBeNull()
    expect(document.querySelector(".v2-editor-footer")).toBeNull()
  })

  it("exposes common file actions in a desktop ribbon", () => {
    renderPreview()

    const ribbon = screen.getByRole("group", { name: "File actions" })
    expect(
      within(ribbon).getByRole("button", { name: "Share" })
    ).toBeInTheDocument()
    expect(
      within(ribbon).getByRole("button", { name: "Details" })
    ).toBeInTheDocument()
    expect(
      within(ribbon).getByRole("button", { name: "Copy contents" })
    ).toBeInTheDocument()
    expect(
      within(ribbon).getByRole("button", { name: "Download" })
    ).toBeInTheDocument()

    expect(
      screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
    ).toHaveClass("v2-preview-overflow")
  })

  it.each([759, 760, 761])(
    "keeps every secondary file action reachable at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
      mocks.read = {
        ...mocks.read,
        data: {
          artifact: {
            ...artifact,
            fileURL: "https://files.example.test/project-brief.md",
          },
          content: "# Brief",
          revision: 3,
        },
      }
      mocks.share = {
        data: { publicUrl: "https://share.example.test/project-brief" },
        isPending: false,
        isLoading: false,
      }
      renderPreview()

      const trigger = screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
      await fireEvent.pointerDown(trigger, {
        button: 0,
        pointerType: "mouse",
      })
      await fireEvent.pointerUp(trigger, {
        button: 0,
        pointerType: "mouse",
      })
      await fireEvent.click(trigger)

      for (const action of [
        "Rename",
        "Copy path",
        "Copy share link",
        "Open in new tab",
        "Delete",
      ]) {
        expect(screen.getByRole("menuitem", { name: action })).toBeVisible()
      }
    }
  )

  it("offers a labelled fullscreen toggle that reports its state", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "View full screen" })

    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()

    await fireEvent.click(toggle)

    const exit = screen.getByRole("button", { name: "Exit full screen" })
    expect(exit).toHaveAttribute("aria-pressed", "true")
    expect(
      document.querySelector(".v2-file-preview.is-fullscreen")
    ).not.toBeNull()
  })

  it("leaves fullscreen on Escape", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "View full screen" })
    )

    await fireEvent.keyDown(window, { key: "Escape" })

    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()
  })

  it("moves focus into the fullscreen surface and back to the toggle", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "View full screen" })

    await fireEvent.click(toggle)
    expect(document.activeElement).toBe(
      document.querySelector(".v2-file-preview")
    )

    await fireEvent.click(
      screen.getByRole("button", { name: "Exit full screen" })
    )
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "View full screen" })
    )
  })

  it("toggles source with one pressed-state control instead of a second bar", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "Show file source" })

    expect(toggle).toHaveAttribute("aria-pressed", "false")
    await fireEvent.click(toggle)

    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("textbox", { name: /Edit/ })).toBeInTheDocument()
  })

  it("saves the source draft on Cmd+S", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )

    const editor = screen.getByRole("textbox", { name: /Edit/ })
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-9",
        artifactId: "artifact-1",
        baseRevision: 3,
      })
    )
  })

  it("renames from the title, committing the new path", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename Project brief" })
    )

    const input = screen.getByRole("textbox", { name: "File path" })
    expect(input).toHaveValue("docs/Project brief.md")
    await fireEvent.input(input, { target: { value: "docs/Renamed.md" } })
    await fireEvent.keyDown(input, { key: "Enter" })

    expect(mocks.rename).toHaveBeenCalledWith(
      expect.objectContaining({ path: "docs/Renamed.md", title: "Renamed.md" })
    )
  })

  it("abandons a rename on Escape", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename Project brief" })
    )
    await fireEvent.keyDown(
      screen.getByRole("textbox", { name: "File path" }),
      {
        key: "Escape",
      }
    )

    expect(mocks.rename).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Rename Project brief" })
    ).toBeInTheDocument()
  })

  it("does not offer rename or delete on a read-only file", () => {
    mocks.read = {
      ...mocks.read,
      data: {
        artifact: { ...artifact, editable: false },
        content: "# Brief",
        revision: 3,
      },
    }
    renderPreview()

    expect(
      screen.getByRole("button", { name: "File: Project brief" })
    ).toBeDisabled()
  })

  it("keeps a back affordance to the file list", async () => {
    const onBack = renderPreview()
    await fireEvent.click(screen.getByRole("button", { name: "Back to files" }))
    expect(onBack).toHaveBeenCalled()
  })

  it("shows a loading state instead of an empty canvas while the read is in flight", () => {
    mocks.read = {
      data: undefined,
      isPending: true,
      isLoading: true,
      isError: false,
    }
    render(() => (
      <V2FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    expect(screen.getByRole("status")).toHaveTextContent("Opening file…")
  })

  it("reports a file it could not open", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
    }
    render(() => (
      <V2FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    expect(
      screen.getByText("This file could not be opened.")
    ).toBeInTheDocument()
  })

  it("tells the directory which file resolved, so Recents can record it", () => {
    const onArtifactResolved = vi.fn()
    render(() => (
      <V2FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
        onArtifactResolved={onArtifactResolved}
      />
    ))

    expect(onArtifactResolved).toHaveBeenCalledWith(artifact)
  })
})
