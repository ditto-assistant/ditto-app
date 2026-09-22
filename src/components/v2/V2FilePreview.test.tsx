/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"
import { readV2FileDraft, writeV2FileDraft } from "@/lib/v2FileDrafts"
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
  readArtifact: vi.fn(),
  refetch: vi.fn(),
  openImage: vi.fn(),
  viewMemory: vi.fn(),
  activeKgIDAccessor: vi.fn<() => string | undefined>(),
  userAccessor: vi.fn<() => { uid: string }>(),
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
  readAccessor: vi.fn<
    () => {
      data: unknown
      isPending: boolean
      isLoading: boolean
      isError: boolean
    }
  >(),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  readAgentArtifact: mocks.readArtifact,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.userAccessor }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.activeKgIDAccessor,
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({ data: [], isPending: false, isLoading: false }),
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: mocks.openImage }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: mocks.viewMemory }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

const idleQuery = { data: undefined, isPending: false, isLoading: false }

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactRead: () => ({
    get data() {
      return mocks.readAccessor().data
    },
    get isPending() {
      return mocks.readAccessor().isPending
    },
    get isLoading() {
      return mocks.readAccessor().isLoading
    },
    get isError() {
      return mocks.readAccessor().isError
    },
    refetch: mocks.refetch,
  }),
  useAgentArtifactShare: () => mocks.share,
  useShareAccessList: () => idleQuery,
  useUpdateAgentArtifactContent: () => ({
    isPending: false,
    mutate: mocks.update,
    mutateAsync: mocks.update,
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
    localStorage.clear()
    mocks.userAccessor.mockReturnValue({ uid: "user-1" })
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
    mocks.readAccessor.mockImplementation(() => mocks.read)
    mocks.refetch.mockImplementation(async () => ({
      data: mocks.read.data,
      isSuccess: true,
    }))
    mocks.update.mockResolvedValue({ ...artifact, revision: 4 })
    mocks.readArtifact.mockReset()
    mocks.activeKgIDAccessor.mockReset()
    mocks.activeKgIDAccessor.mockReturnValue("")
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

  it("edits rendered Markdown in place with a source-mode escape hatch", async () => {
    renderPreview()

    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    expect(editor).toHaveAttribute("contenteditable", "true")
    expect(within(editor).getByRole("heading", { name: "Brief" })).toBeVisible()
    expect(
      screen.queryByRole("textbox", { name: "Edit Project brief" })
    ).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )

    expect(
      screen.getByRole("textbox", { name: "Edit Project brief" })
    ).toHaveValue("# Brief")
    expect(
      screen.getByRole("button", { name: "Show visual editor" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("saves the visual Markdown draft on Cmd+S", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>Revised brief</p>"

    await fireEvent.input(editor)
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    expect(mocks.update).toHaveBeenCalledWith({
      agentId: "agent-9",
      artifactId: "artifact-1",
      content: "Revised brief",
      baseRevision: 3,
      kg: "",
      silent: true,
    })
  })

  it("keeps the original revision and blocks save when a focused draft conflicts with a remote read", async () => {
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(read)
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>My local draft</p>"
    editor.focus()
    await fireEvent.input(editor)

    setRead({
      ...mocks.read,
      data: { artifact, content: "Remote revision", revision: 4 },
    })

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This file changed elsewhere"
      )
    )
    expect(editor).toHaveTextContent("My local draft")

    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    expect(mocks.update).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Keep my edits" })
    ).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Load latest" }))

    await waitFor(() => expect(editor).toHaveTextContent("Remote revision"))
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("adopts a remote update when the focused draft is still clean", async () => {
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(read)
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.focus()

    setRead({
      ...mocks.read,
      data: { artifact, content: "Remote revision", revision: 4 },
    })

    await waitFor(() => expect(editor).toHaveTextContent("Remote revision"))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  it("replaces a focused editor when navigating to another file", async () => {
    const [read, setRead] = createSignal(mocks.read)
    const [target, setTarget] = createSignal({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
    })
    mocks.readAccessor.mockImplementation(read)
    render(() => <V2FilePreview target={target()} onBack={vi.fn()} />)
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.focus()

    const nextArtifact = {
      ...artifact,
      id: "artifact-2",
      title: "Second file",
      path: "docs/Second file.md",
      content: "# Second file",
    }
    setTarget({
      artifactId: nextArtifact.id,
      agentId: nextArtifact.agentId,
      artifact: nextArtifact,
    })
    setRead({
      ...mocks.read,
      data: {
        artifact: nextArtifact,
        content: "# Second file",
        revision: 1,
      },
    })

    await waitFor(() => expect(editor).toHaveTextContent("Second file"))
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("refetches before loading the latest version after a save conflict", async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: { artifact, content: "Fresh remote revision", revision: 4 },
      isSuccess: true,
    })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>My local draft</p>"
    await fireEvent.input(editor)
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    await screen.findByRole("alert")
    await fireEvent.click(screen.getByRole("button", { name: "Load latest" }))

    await waitFor(() =>
      expect(editor).toHaveTextContent("Fresh remote revision")
    )
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps the conflict visible when the latest version cannot be fetched", async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: mocks.read.data,
      isSuccess: false,
    })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>My local draft</p>"
    await fireEvent.input(editor)
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    await screen.findByRole("alert")
    await fireEvent.click(screen.getByRole("button", { name: "Load latest" }))

    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledTimes(1))
    expect(editor).toHaveTextContent("My local draft")
    expect(screen.getByRole("alert")).toBeInTheDocument()
  })

  it("refetches the latest revision before keeping local edits", async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: { artifact, content: "Fresh remote revision", revision: 4 },
      isSuccess: true,
    })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>My local draft</p>"
    await fireEvent.input(editor)
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })

    await screen.findByRole("alert")
    await fireEvent.click(screen.getByRole("button", { name: "Keep my edits" }))

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2))
    expect(mocks.update).toHaveBeenLastCalledWith({
      agentId: "agent-9",
      artifactId: "artifact-1",
      content: "My local draft",
      baseRevision: 4,
      kg: "",
      silent: true,
    })
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })

  it("hydrates ditto artifact image embeds through the active graph", async () => {
    const imageId = "22222222-2222-4222-8222-222222222222"
    mocks.read = {
      ...mocks.read,
      data: {
        artifact,
        content: `![Generated chart](ditto://artifact/image-agent/${imageId})`,
        revision: 3,
      },
    }
    mocks.readArtifact.mockResolvedValue({
      artifact: {
        ...artifact,
        id: imageId,
        agentId: "image-agent",
        fileType: "png",
        contentType: "image/png",
        previewURL: "https://cdn.example.com/chart.png",
      },
    })
    renderPreview()

    const image = screen.getByRole("img", { name: "Generated chart" })
    await waitFor(() =>
      expect(image).toHaveAttribute("src", "https://cdn.example.com/chart.png")
    )
    expect(mocks.readArtifact).toHaveBeenCalledWith("image-agent", imageId, "")
    expect(screen.getByText("Loading image artifact")).toHaveClass("hidden")
  })

  it("keeps same-ID image embeds isolated by resolved agent", async () => {
    const imageId = "44444444-4444-4444-8444-444444444444"
    mocks.read = {
      ...mocks.read,
      data: {
        artifact,
        content: [
          `![Agent A chart](ditto://artifact/image-agent-a/${imageId})`,
          `![Agent B chart](ditto://artifact/image-agent-b/${imageId})`,
        ].join("\n"),
        revision: 3,
      },
    }
    mocks.readArtifact.mockImplementation(async (agentId: string) => ({
      artifact: {
        ...artifact,
        id: imageId,
        agentId,
        fileType: "png",
        contentType: "image/png",
        previewURL: `https://cdn.example.com/${agentId}.png`,
      },
    }))
    renderPreview()

    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "Agent A chart" })
      ).toHaveAttribute("src", "https://cdn.example.com/image-agent-a.png")
      expect(
        screen.getByRole("img", { name: "Agent B chart" })
      ).toHaveAttribute("src", "https://cdn.example.com/image-agent-b.png")
    })
    expect(mocks.readArtifact).toHaveBeenCalledWith(
      "image-agent-a",
      imageId,
      ""
    )
    expect(mocks.readArtifact).toHaveBeenCalledWith(
      "image-agent-b",
      imageId,
      ""
    )
  })

  it("reloads same-agent image embeds after the active graph changes", async () => {
    const imageId = "55555555-5555-4555-8555-555555555555"
    const imageHref = `ditto://artifact/image-agent/${imageId}`
    const [activeKgID, setActiveKgID] = createSignal("graph-a")
    const [read, setRead] = createSignal({
      ...mocks.read,
      data: {
        artifact,
        content: `![Graph A chart](${imageHref})`,
        revision: 3,
      },
    })
    mocks.activeKgIDAccessor.mockImplementation(activeKgID)
    mocks.readAccessor.mockImplementation(read)
    mocks.readArtifact.mockImplementation(
      async (agentId: string, artifactId: string, kgID: string) => ({
        artifact: {
          ...artifact,
          id: artifactId,
          agentId,
          fileType: "png",
          contentType: "image/png",
          previewURL: `https://cdn.example.com/${kgID}.png`,
        },
      })
    )
    renderPreview()

    await waitFor(() =>
      expect(
        screen.getByRole("img", { name: "Graph A chart" })
      ).toHaveAttribute("src", "https://cdn.example.com/graph-a.png")
    )
    expect(mocks.readArtifact).toHaveBeenCalledWith(
      "image-agent",
      imageId,
      "graph-a"
    )

    setActiveKgID("graph-b")
    setRead({
      ...read(),
      data: {
        artifact,
        content: `![Graph B chart](${imageHref})`,
        revision: 4,
      },
    })

    await waitFor(() =>
      expect(
        screen.getByRole("img", { name: "Graph B chart" })
      ).toHaveAttribute("src", "https://cdn.example.com/graph-b.png")
    )
    expect(mocks.readArtifact).toHaveBeenCalledWith(
      "image-agent",
      imageId,
      "graph-b"
    )
    expect(mocks.readArtifact).toHaveBeenCalledTimes(2)
  })

  it("shows a real failure when a ditto artifact image cannot be loaded", async () => {
    const imageId = "33333333-3333-4333-8333-333333333333"
    mocks.read = {
      ...mocks.read,
      data: {
        artifact,
        content: `![Missing chart](ditto://artifact/image-agent/${imageId})`,
        revision: 3,
      },
    }
    mocks.readArtifact.mockRejectedValue(new Error("missing"))
    renderPreview()

    await waitFor(() =>
      expect(
        screen.getByText("Image artifact preview is unavailable")
      ).toBeVisible()
    )
    expect(screen.getByRole("img", { name: "Missing chart" })).toHaveClass(
      "hidden"
    )
  })

  it("applies Markdown block shortcuts inside the visual editor", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = "<p>#</p>"
    editor.focus()
    const shortcutText = editor.querySelector("p")?.firstChild
    if (!shortcutText) throw new Error("Expected shortcut text")

    const range = document.createRange()
    range.setStart(shortcutText, 1)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    await fireEvent.keyDown(editor, { key: " " })

    expect(editor.querySelector("h1")).not.toBeNull()
    expect(editor.querySelector("p")).toBeNull()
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
  const scope = {
    uid: "user-1",
    kgID: "",
    agentId: artifact.agentId,
    artifactId: artifact.id,
  }
  const editDraft = async (content = "Local draft") => {
    const editor = screen.getByRole("textbox", {
      name: "Markdown artifact content",
    })
    editor.innerHTML = `<p>${content}</p>`
    await fireEvent.input(editor)
    return editor
  }
  const back = () =>
    fireEvent.click(screen.getByRole("button", { name: "Back to files" }))

  it("keeps the draft on Stay and discards it only on explicit Discard", async () => {
    const onBack = renderPreview()
    await editDraft()
    expect(readV2FileDraft(scope)?.content).toContain("Local draft")
    await back()
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Stay" }))
    expect(
      screen.getByRole("textbox", { name: "Markdown artifact content" })
    ).toHaveTextContent("Local draft")
    await back()
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(readV2FileDraft(scope)).toBeNull()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("waits for save acknowledgement before leaving", async () => {
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    const onBack = renderPreview()
    await editDraft()
    await back()
    await fireEvent.click(
      screen.getByRole("button", { name: "Save and leave" })
    )
    expect(onBack).not.toHaveBeenCalled()
    expect(readV2FileDraft(scope)?.content).toContain("Local draft")
    resolve({ ...artifact, revision: 4 })
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(readV2FileDraft(scope)).toBeNull()
  })

  it("keeps failed save work and the pending leave recoverable", async () => {
    mocks.update.mockRejectedValueOnce(new Error("offline"))
    const onBack = renderPreview()
    await editDraft()
    await back()
    await fireEvent.click(
      screen.getByRole("button", { name: "Save and leave" })
    )
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveTextContent("could not be saved")
    )
    expect(onBack).not.toHaveBeenCalled()
    expect(readV2FileDraft(scope)?.content).toContain("Local draft")
    await fireEvent.click(
      screen.getByRole("button", { name: "Save and leave" })
    )
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
  })

  it("restores device edits after remount without claiming a server save", async () => {
    renderPreview()
    await editDraft()
    cleanup()
    renderPreview()
    expect(
      screen.getByRole("textbox", { name: "Markdown artifact content" })
    ).toHaveTextContent("Local draft")
    expect(
      screen.getByText(
        "Restored unsaved edits from this device. Save to update the file."
      )
    ).toBeVisible()
    expect(screen.getByText("Unsaved changes")).toBeVisible()
    expect(mocks.update).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        baseRevision: 3,
        kg: "",
        content: "Local draft",
      })
    )
  })

  it("restores a draft as a conflict when the server changed since its base", () => {
    writeV2FileDraft(scope, {
      content: "My edits",
      sourceContent: "Earlier version",
      baseRevision: 2,
    })
    renderPreview()
    expect(
      screen.getByRole("textbox", { name: "Markdown artifact content" })
    ).toHaveTextContent("My edits")
    expect(screen.getByText("Save conflict")).toBeVisible()
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("preserves newer edits when an older save succeeds", async () => {
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    renderPreview()
    await editDraft("First edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await editDraft("Newer edit")
    resolve({ ...artifact, revision: 4 })
    await waitFor(() =>
      expect(screen.getByText("Unsaved changes")).toBeVisible()
    )
    expect(readV2FileDraft(scope)).toMatchObject({
      content: "Newer edit",
      sourceContent: "First edit",
      baseRevision: 4,
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "Newer edit", baseRevision: 4 })
    )
  })

  it("ignores an old save acknowledgement after an account change", async () => {
    const [uid, setUID] = createSignal("user-1")
    mocks.userAccessor.mockImplementation(() => ({ uid: uid() }))
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    renderPreview()
    await editDraft("First account edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    setUID("user-2")
    await editDraft("Second account edit")
    resolve({ ...artifact, revision: 99 })
    await waitFor(() =>
      expect(readV2FileDraft({ ...scope, uid: "user-2" })).toMatchObject({
        content: "Second account edit",
        baseRevision: 3,
      })
    )
    expect(readV2FileDraft(scope)?.content).toBe("First account edit")
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
  })

  it("warns on a dirty browser refresh and stops warning after discard", async () => {
    renderPreview()
    const clean = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    await editDraft()
    const dirty = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
    await back()
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }))
    const discarded = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(discarded)
    expect(discarded.defaultPrevented).toBe(false)
  })
  it("advances a restored draft base when only remote metadata changed", async () => {
    writeV2FileDraft(scope, {
      content: "My edits",
      sourceContent: "# Brief",
      baseRevision: 2,
    })
    renderPreview()
    expect(screen.queryByText("Save conflict")).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: "My edits", baseRevision: 3 })
    )
  })

  it("does not attribute an old seeded file to a new pending account or graph", async () => {
    const [current, setCurrent] = createSignal({
      uid: "user-1",
      kg: "",
      pending: false,
    })
    mocks.userAccessor.mockImplementation(() => ({ uid: current().uid }))
    mocks.activeKgIDAccessor.mockImplementation(() => current().kg)
    mocks.readAccessor.mockImplementation(() => ({
      ...mocks.read,
      isPending: current().pending,
    }))
    renderPreview()
    await editDraft("Original account edit")
    setCurrent({ uid: "user-2", kg: "app_other_owner", pending: true })
    expect(
      screen.queryByRole("textbox", { name: "Markdown artifact content" })
    ).not.toBeInTheDocument()
    expect(
      readV2FileDraft({ ...scope, uid: "user-2", kgID: "app_other_owner" })
    ).toBeNull()
    expect(readV2FileDraft(scope)?.content).toBe("Original account edit")
  })

  it.each(["", "other-graph"])(
    "exposes saved response provenance only inside its source graph: %s",
    async (sourceKgID) => {
      mocks.read.data = {
        artifact: {
          ...artifact,
          metadata: {
            origin: "chat-response",
            originPairID: "pair-origin",
            sourceKgID,
          },
        },
        content: "# Brief",
        revision: 3,
      }
      renderPreview()
      const trigger = screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
      await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
      await fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
      await fireEvent.click(trigger)
      const item = screen.queryByRole("menuitem", {
        name: "View source message",
      })
      if (sourceKgID) expect(item).not.toBeInTheDocument()
      else {
        expect(item).toBeInTheDocument()
        await fireEvent.click(item!)
        expect(mocks.viewMemory).toHaveBeenCalledWith("pair-origin")
      }
    }
  )
  it("does not apply an old save after leaving and returning to the same scope", async () => {
    const [uid, setUID] = createSignal("user-1")
    mocks.userAccessor.mockImplementation(() => ({ uid: uid() }))
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    renderPreview()
    await editDraft("Old edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    setUID("user-2")
    setUID("user-1")
    await editDraft("Returned edit")
    resolve({ ...artifact, revision: 99 })
    await Promise.resolve()
    expect(readV2FileDraft(scope)).toMatchObject({
      content: "Returned edit",
      baseRevision: 3,
      sourceContent: "# Brief",
    })
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
  })
  it.each(["visual", "source"])(
    "retains newer %s edits while Load latest waits for its refetch",
    async (mode) => {
      mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
      let resolve!: (value: unknown) => void
      mocks.refetch.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done
        })
      )
      renderPreview()
      await editDraft("Original local draft")
      await fireEvent.click(screen.getByRole("button", { name: "Save" }))
      await screen.findByRole("alert")
      await fireEvent.click(screen.getByRole("button", { name: "Load latest" }))
      if (mode === "source") {
        await fireEvent.click(
          screen.getByRole("button", { name: "Show file source" })
        )
        await fireEvent.input(
          screen.getByRole("textbox", { name: "Edit Project brief" }),
          { target: { value: "Newer local draft" } }
        )
      } else await editDraft("Newer local draft")
      resolve({
        data: { artifact, content: "Fresh remote revision", revision: 4 },
        isSuccess: true,
      })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Load latest" })
        ).toBeEnabled()
      )
      expect(readV2FileDraft(scope)).toMatchObject({
        content: "Newer local draft",
        baseRevision: 3,
        sourceContent: "# Brief",
      })
      if (mode === "source")
        expect(
          screen.getByRole("textbox", { name: "Edit Project brief" })
        ).toHaveValue("Newer local draft")
      else
        expect(
          screen.getByRole("textbox", { name: "Markdown artifact content" })
        ).toHaveTextContent("Newer local draft")
      expect(screen.getByText("Save conflict")).toBeVisible()
    }
  )
})
