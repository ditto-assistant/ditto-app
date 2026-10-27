/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render as renderWithDOM,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { batch, createSignal } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { Editor } from "@tiptap/core"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"
import { getAPIBaseURL } from "@/lib/apiBase"
import { readV2FileDraft, writeV2FileDraft } from "@/lib/v2FileDrafts"
import V2FilePreview, { DOCUMENT_AUTOSAVE_DELAY_MS } from "./V2FilePreview"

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
  downloading: vi.fn(),
  download: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  readArtifact: vi.fn(),
  releaseWorkbook: undefined as (() => void) | undefined,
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
  watchApp:
    vi.fn<
      (serviceUrl: string, onUrl: (url: string | null) => void) => () => void
    >(),
  readAccessor: vi.fn<
    () => {
      data: unknown
      isPending: boolean
      isLoading: boolean
      isError: boolean
    }
  >(),
}))

vi.mock("./WorkbookEditor", async () => {
  await new Promise<void>((resolve) => {
    mocks.releaseWorkbook = resolve
  })
  return {
    default: (props: { sourceId?: string; artifactId?: string }) => (
      <div
        data-testid="workbook-ready"
        data-source-id={props.sourceId}
        data-artifact-id={props.artifactId}
      />
    ),
  }
})

vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    downloading: mocks.downloading,
    download: mocks.download,
  }),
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

vi.mock("@/hooks/useDocumentAssistant", () => ({
  useDocumentAssistant: () => ({
    busy: () => false,
    error: () => null,
    failedInstructions: () => [],
    failedRequestLimitReached: () => false,
    discardFailedInstruction: vi.fn(),
    result: () => null,
    messages: () => [],
    submit: vi.fn(async () => null),
    stop: vi.fn(),
    dismissResult: vi.fn(),
    recordOutcome: vi.fn(),
  }),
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
vi.mock("@/lib/deployedAppUrl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deployedAppUrl")>()),
  watchDeployedAppUrl: mocks.watchApp,
}))

// Details fields render normally; subject extraction is unrelated network work.
vi.mock("@/components/artifacts/ArtifactSubjectsSection", () => ({
  ArtifactSubjectsSection: () => <div data-testid="artifact-subjects" />,
}))

vi.mock("@/components/MarkdownRenderer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/MarkdownRenderer")>()),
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

const render = (ui: () => import("solid-js").JSX.Element) =>
  renderWithDOM(() => (
    <QueryClientProvider client={new QueryClient()}>{ui()}</QueryClientProvider>
  ))

function renderPreview(onBack = vi.fn()) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <V2FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={onBack}
        focusDocument
      />
    </QueryClientProvider>
  ))
  return onBack
}

const editorInstance = (element: HTMLElement): Editor =>
  (element as HTMLElement & { editor: Editor }).editor

/** Browser edits reach ProseMirror through its asynchronous DOM observer. */
async function replaceEditorHTML(editor: HTMLElement, html: string) {
  editor.focus()
  editor.innerHTML = html
  const text = editor.textContent ?? ""
  await fireEvent.input(editor)
  await waitFor(() =>
    expect(editorInstance(editor).state.doc.textContent).toBe(text)
  )
}

describe("V2FilePreview", () => {
  // jsdom has no Range geometry. ProseMirror uses it when preserving selection;
  // document scroll positions are asserted separately with explicit rectangles.
  const rangeGeometry = ["getClientRects", "getBoundingClientRect"] as const
  const originalGeometry = rangeGeometry.map((name) =>
    Object.getOwnPropertyDescriptor(Range.prototype, name)
  )
  beforeAll(() => {
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [],
    })
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(),
    })
  })
  afterAll(() => {
    rangeGeometry.forEach((name, index) => {
      const original = originalGeometry[index]
      if (original) Object.defineProperty(Range.prototype, name, original)
      else Reflect.deleteProperty(Range.prototype, name)
    })
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.downloading.mockReturnValue(false)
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
    mocks.update.mockReset()
    mocks.update.mockResolvedValue({ ...artifact, revision: 4 })
    mocks.readArtifact.mockReset()
    mocks.activeKgIDAccessor.mockReset()
    mocks.activeKgIDAccessor.mockReturnValue("")
    mocks.watchApp.mockReset()
    mocks.watchApp.mockReturnValue(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    ["video/mp4", "video"],
    ["audio/mp4", "audio"],
    ["application/octet-stream", "audio"],
  ])("renders %s MP4 with the correct media controls", async (mime, tag) => {
    const file = {
      ...artifact,
      title: "Synthetic clip",
      path: "synthetic.mp4",
      artifactType: "attachment",
      fileType: "mp4",
      contentType: mime,
      editable: false,
      downloadURL: "https://cdn.example.com/synthetic.mp4",
    }
    mocks.read.data = { artifact: file, content: "", revision: 1 }
    render(() => (
      <V2FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() => expect(document.querySelector(tag)).not.toBeNull())
    const media = document.querySelector(tag)!
    expect(media).toHaveAttribute("src", file.downloadURL)
    expect(media).toHaveAttribute("controls")
    expect(media).toHaveAttribute("preload", "metadata")
    expect(media).not.toHaveAttribute("autoplay")
    expect(
      document.querySelector(tag === "video" ? "audio" : "video")
    ).toBeNull()
    if (tag === "video") expect(media).toHaveAttribute("playsinline")
  })

  it("labels read-MIME-only generic video as Video in actual file details", async () => {
    const file = {
      ...artifact,
      title: "Generic clip",
      path: "generic.bin",
      artifactType: "attachment",
      fileType: "attachment",
      contentType: "application/octet-stream",
      content: "",
      editable: false,
    }
    mocks.read.data = {
      artifact: file,
      content: "",
      revision: 1,
      attachment: {
        kind: "file",
        contentType: "video/mp4",
        fileType: "mp4",
        filename: "generic.bin",
        url: "https://cdn.example.com/generic.bin",
        fileURL: "",
        previewURL: "",
        modelReadable: false,
        hint: "",
      },
    }
    render(() => (
      <V2FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull())
    expect(document.querySelector("audio")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Details" }))
    const dialog = await screen.findByRole("dialog")
    const typeField = within(dialog).getByText("Type", {
      exact: true,
    }).parentElement!
    expect(
      within(typeField).getByText("Video", { exact: true })
    ).toBeInTheDocument()
    expect(
      within(typeField).queryByText("Attachment", { exact: true })
    ).toBeNull()
  })

  // The point of the redesign: chrome is one bar, not header + segmented
  // control + footer.
  it("retains preview actions for legacy XLSX without workbook metadata or a source URL", async () => {
    const legacy = {
      ...artifact,
      title: "Legacy.xlsx",
      path: "Legacy.xlsx",
      fileType: "xlsx",
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      content: "",
      editable: false,
    }
    mocks.read.data = { artifact: legacy }
    render(() => (
      <V2FilePreview
        target={{
          artifactId: legacy.id,
          agentId: legacy.agentId,
          artifact: legacy,
        }}
        onBack={() => {}}
      />
    ))
    await waitFor(() =>
      expect(document.querySelector(".v2-file-preview")).not.toHaveClass(
        "has-workbook"
      )
    )
    expect(document.querySelector(".v2-preview-bar")).toBeInTheDocument()
  })
  it("shows a workbook loading state until the editor chunk resolves", async () => {
    const workbook = {
      ...artifact,
      title: "Budget.xlsx",
      metadata: { workbookFormat: "xlsx" },
    }
    mocks.read.data = { artifact: workbook, content: "", revision: 3 }
    render(() => (
      <V2FilePreview
        target={{
          artifactId: workbook.id,
          agentId: workbook.agentId,
          artifact: workbook,
        }}
        onBack={() => {}}
      />
    ))
    try {
      await waitFor(() => expect(mocks.releaseWorkbook).toBeTypeOf("function"))
      expect(screen.getByText("Opening workbook…")).toHaveAttribute(
        "role",
        "status"
      )
    } finally {
      mocks.releaseWorkbook?.()
    }
    expect(await screen.findByTestId("workbook-ready")).toBeInTheDocument()
  })
  it("passes a stable legacy attachment identity without making it a writable artifact target", async () => {
    const workbook = {
      ...artifact,
      title: "Same.xlsx",
      path: "Same.xlsx",
      fileType: "xlsx",
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileURL: "https://example.com/source.xlsx",
    }
    mocks.read.data = { artifact: workbook, content: "", revision: 3 }
    render(() => (
      <V2FilePreview
        target={{
          artifactId: workbook.id,
          agentId: workbook.agentId,
          artifact: workbook,
        }}
        onBack={() => {}}
      />
    ))
    await waitFor(() => expect(mocks.releaseWorkbook).toBeTypeOf("function"))
    mocks.releaseWorkbook?.()
    const editor = await screen.findByTestId("workbook-ready")
    expect(editor).toHaveAttribute(
      "data-source-id",
      JSON.stringify([workbook.agentId, workbook.id])
    )
    expect(editor).not.toHaveAttribute("data-artifact-id")
  })
  it("spends a single bar on chrome", () => {
    renderPreview()
    expect(document.querySelectorAll(".v2-preview-bar")).toHaveLength(1)
    expect(document.querySelector(".v2-editor-tools")).toBeNull()
    expect(document.querySelector(".v2-editor-footer")).toBeNull()
  })

  it("keeps the document ribbon focused on sharing with utilities in overflow", () => {
    renderPreview()

    const ribbon = screen.getByRole("group", { name: "File actions" })
    expect(
      within(ribbon).getByRole("button", { name: "Share" })
    ).toBeInTheDocument()
    expect(
      within(ribbon).queryByRole("button", { name: "Details" })
    ).not.toBeInTheDocument()
    expect(
      within(ribbon).queryByRole("button", { name: "Copy contents" })
    ).not.toBeInTheDocument()
    expect(
      within(ribbon).queryByRole("button", { name: "Download" })
    ).not.toBeInTheDocument()

    expect(
      screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
    ).toHaveClass("v2-preview-overflow")
  })

  it("closes file actions from the trigger when initial menu focus fails", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    expect(trigger).not.toHaveAttribute("aria-controls")
    trigger.focus()
    const focus = vi
      .spyOn(HTMLElement.prototype, "focus")
      .mockImplementation(() => {})
    await fireEvent.click(trigger)
    await Promise.resolve()
    expect(trigger).toHaveAttribute(
      "aria-controls",
      screen.getByRole("menu", { name: "File actions" }).id
    )
    expect(document.activeElement).toBe(trigger)
    focus.mockRestore()
    await fireEvent.keyDown(trigger, { key: "Escape" })
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(document.activeElement).toBe(trigger)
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
        "Details",
        "Copy contents",
        "Download",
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

  it("disables an in-flight Download and skips it in drawer keyboard navigation", async () => {
    mocks.downloading.mockReturnValue(true)
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
    )
    const download = screen.getByRole("menuitem", { name: "Download" })
    expect(download).toBeDisabled()
    await fireEvent.click(download)
    expect(mocks.download).not.toHaveBeenCalled()
    const path = screen.getByRole("menuitem", { name: "Copy path" })
    path.focus()
    await fireEvent.keyDown(path, { key: "ArrowDown" })
    expect(document.activeElement).not.toBe(download)
  })

  it("returns focus to the actions button and closes the drawer when focus leaves", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    await fireEvent.click(trigger)
    const details = await screen.findByRole("menuitem", { name: "Details" })
    // Tabbing out of the drawer closes it.
    await fireEvent.focusOut(details, { relatedTarget: document.body })
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()

    // Shift+Tab back to the button closes it too.
    await fireEvent.click(trigger)
    await fireEvent.focusOut(
      await screen.findByRole("menuitem", { name: "Details" }),
      { relatedTarget: trigger }
    )
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    // Clicking the button again to close returns focus to it.
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.click(trigger)
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    expect(trigger).toHaveFocus()

    // Choosing an action closes the drawer and returns focus to the button.
    await fireEvent.click(trigger)
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: "Copy path" })
    )
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it.each([
    ["touch", 0],
    ["touch", 1],
    ["pen", 0],
    ["pen", 1],
  ] as const)(
    "keeps a %s detail=%s trigger tap closed after pointer focus dismissal",
    async (pointerType, detail) => {
      renderPreview()
      const trigger = screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
      await fireEvent.click(trigger)
      const item = await screen.findByRole("menuitem", { name: "Details" })
      item.focus()
      await fireEvent.pointerDown(trigger, { button: 0, pointerType })
      trigger.focus()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      await fireEvent.pointerUp(trigger, { button: 0, pointerType })
      await fireEvent.click(trigger, { detail })
      expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
      expect(trigger).toHaveFocus()

      // The next complete pointer activation still opens normally.
      await fireEvent.pointerDown(trigger, { button: 0, pointerType })
      await fireEvent.pointerUp(trigger, { button: 0, pointerType })
      await fireEvent.click(trigger, { detail })
      expect(screen.getByRole("menu", { name: "File actions" })).toBeVisible()
    }
  )

  it("assigns distinct stable drawer identities to mounted preview instances", async () => {
    render(() => (
      <>
        <V2FilePreview
          target={{
            artifactId: artifact.id,
            agentId: artifact.agentId,
            artifact,
          }}
          onBack={vi.fn()}
        />
        <V2FilePreview
          target={{
            artifactId: artifact.id,
            agentId: artifact.agentId,
            artifact,
          }}
          onBack={vi.fn()}
        />
      </>
    ))
    const triggers = screen.getAllByRole("button", {
      name: "More file actions for Project brief",
    })
    expect(triggers).toHaveLength(2)
    const ids: string[] = []
    for (const trigger of triggers) {
      await fireEvent.click(trigger)
      const menu = await screen.findByRole("menu", { name: "File actions" })
      ids.push(menu.id)
      expect(trigger).toHaveAttribute("aria-controls", menu.id)
      await fireEvent.keyDown(trigger, { key: "Escape" })
      expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    }
    expect(new Set(ids).size).toBe(2)
  })
  it("clears abandoned pointer intent before a keyboard activation", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
    trigger.focus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await fireEvent.keyDown(trigger, { key: "Enter" })
    await fireEvent.click(trigger, { detail: 0 })
    expect(screen.getByRole("menu", { name: "File actions" })).toBeVisible()
  })

  it("does not reuse cancelled pointer intent for keyboard activation", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
    trigger.focus()
    await fireEvent.pointerCancel(trigger)
    await fireEvent.click(trigger, { detail: 0 })
    expect(screen.getByRole("menu", { name: "File actions" })).toBeVisible()
  })

  it.each(["iframe", "input"])(
    "preserves settled %s focus after null-relatedTarget drawer dismissal",
    async (tag) => {
      renderPreview()
      const trigger = screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
      await fireEvent.click(trigger)
      const item = await screen.findByRole("menuitem", { name: "Details" })
      const outside = document.createElement(tag)
      document.querySelector(".v2-file-preview")!.append(outside)
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true)
      const active = vi.spyOn(document, "activeElement", "get")
      active.mockReturnValue(item)
      const restore = vi.spyOn(trigger, "focus")
      // Cross-document focus can omit relatedTarget; the microtask must use
      // the settled active element without pulling focus back to the trigger.
      fireEvent.focusOut(item, { relatedTarget: null })
      active.mockReturnValue(outside)
      await waitFor(() =>
        expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
      )
      expect(document.activeElement).toBe(outside)
      expect(restore).not.toHaveBeenCalled()
      active.mockRestore()
      focused.mockRestore()
      outside.remove()
    }
  )

  it("restores drawer focus after an unfocusable outside click without stealing input focus", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(document.body)
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()

    const input = document.createElement("input")
    document.body.append(input)
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(input)
    input.focus()
    expect(input).toHaveFocus()
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    input.remove()
  })

  it.each(["true", "", "plaintext-only"])(
    "leaves focus to an outside contenteditable=%j target",
    async (value) => {
      renderPreview()
      const trigger = screen.getByRole("button", {
        name: "More file actions for Project brief",
      })
      const editable = document.createElement("div")
      editable.setAttribute("contenteditable", value)
      document.querySelector(".v2-file-preview")!.append(editable)
      await fireEvent.click(trigger)
      await screen.findByRole("menuitem", { name: "Details" })
      const restore = vi.spyOn(trigger, "focus")
      await fireEvent.pointerDown(editable)
      expect(restore).not.toHaveBeenCalled()
      expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    }
  )

  it("restores drawer focus after a press on an invalid contenteditable value", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    const inert = document.createElement("div")
    inert.setAttribute("contenteditable", "typo")
    document.querySelector(".v2-file-preview")!.append(inert)
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(inert)
    expect(trigger).toHaveFocus()
  })

  it("restores drawer focus after an outside button click that browsers may not focus", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    const outside = document.createElement("button")
    document.querySelector(".v2-file-preview")!.append(outside)
    await fireEvent.click(trigger)
    await screen.findByRole("menuitem", { name: "Details" })
    await fireEvent.pointerDown(outside)
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
  })

  it("dismisses the drawer when null-relatedTarget focus leaves the document", async () => {
    renderPreview()
    const trigger = screen.getByRole("button", {
      name: "More file actions for Project brief",
    })
    await fireEvent.click(trigger)
    const details = await screen.findByRole("menuitem", { name: "Details" })
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false)
    await fireEvent.focusOut(details, { relatedTarget: null })
    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    )
    focused.mockRestore()
  })

  it("opens documents focused by default with a labelled fullscreen toggle", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "Exit full screen" })

    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(
      document.querySelector(".v2-file-preview.is-fullscreen")
    ).not.toBeNull()

    await fireEvent.click(toggle)

    const exit = screen.getByRole("button", { name: "View full screen" })
    expect(exit).toHaveAttribute("aria-pressed", "false")
    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()
  })

  it("keeps focused desktop documents inside the app shell", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    renderPreview()

    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "View full screen" })
    ).not.toBeInTheDocument()
  })

  it("returns to files with one Escape from a clean focused document", async () => {
    const onBack = renderPreview()

    await fireEvent.keyDown(window, { key: "Escape" })

    expect(onBack).toHaveBeenCalledOnce()
  })

  it("keeps embedded document previews inline until explicitly expanded", async () => {
    const onBack = vi.fn()
    render(() => (
      <V2FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={onBack}
        backLabel="Close file preview"
      />
    ))
    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "View full screen" })
    )
    expect(
      document.querySelector(".v2-file-preview.is-fullscreen")
    ).not.toBeNull()
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(document.querySelector(".v2-file-preview.is-fullscreen")).toBeNull()
    expect(onBack).not.toHaveBeenCalled()
  })

  it("does not close the document when an editor tool already handled Escape", () => {
    const onBack = renderPreview()
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    })
    escape.preventDefault()
    window.dispatchEvent(escape)
    expect(onBack).not.toHaveBeenCalled()
  })

  it("moves focus into the fullscreen surface and back to the toggle", async () => {
    renderPreview()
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

  it("keeps the draft when switching between editing and reading", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>Unsaved draft</p>")
    await fireEvent.click(
      screen.getByRole("button", { name: "Switch to reading mode" })
    )
    expect(editor).toHaveAttribute("contenteditable", "false")
    expect(editor.textContent).toContain("Unsaved draft")
    await fireEvent.click(
      screen.getByRole("button", { name: "Switch to editing mode" })
    )
    expect(editor).toHaveAttribute("contenteditable", "true")
    expect(editor.textContent).toContain("Unsaved draft")
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("builds the outline from actual Markdown headings and updates edited titles", async () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000)
    mocks.read.data = {
      artifact,
      content:
        "# Brief\n\n## **Scope**\n\nMilestones\n---\n\n```md\n# Code sample\n```",
      revision: 3,
    }
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    expect(
      screen.queryByRole("navigation", { name: "Document outline" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show document outline" })
    )
    const outline = screen.getByRole("navigation", { name: "Document outline" })
    for (const heading of ["Brief", "Scope", "Milestones"])
      expect(
        within(outline).getByRole("button", { name: heading })
      ).toBeVisible()
    expect(within(outline).queryByText("Code sample")).not.toBeInTheDocument()

    await replaceEditorHTML(editor, "<h1>Updated brief</h1><p>Unsaved work</p>")
    await waitFor(() =>
      expect(
        within(outline).getByRole("button", { name: "Updated brief" })
      ).toBeVisible()
    )
    expect(
      within(outline).queryByRole("button", { name: "Brief" })
    ).not.toBeInTheDocument()
    editor.parentElement!.scrollTop = 180
    await fireEvent.click(
      screen.getByRole("button", { name: "Hide document outline" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Show document outline" })
    )
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )
    expect(editor.parentElement!.scrollTop).toBe(180)
    expect(editor).toHaveTextContent("Unsaved work")
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("keeps the live editor mounted while an edit autosaves", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<h1>Revised brief</h1>")
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )

    await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DELAY_MS)
    expect(mocks.update).toHaveBeenCalledOnce()
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )
    expect(editor).toHaveTextContent("Revised brief")
  })

  it("closes a narrow outline with Escape while focus remains on its toggle", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "Show document outline" })
    toggle.focus()
    await fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBe(
      document.querySelector(".v2-document-outline")
    )
    await fireEvent.keyDown(toggle, { key: "Escape" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(document.activeElement).toBe(toggle)
    expect(
      screen.getByRole("textbox", { name: "Document content" })
    ).toBeVisible()
  })

  it("keeps the live editor mounted while an edit autosaves", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<h1>Revised brief</h1>")
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )

    await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DELAY_MS)
    expect(mocks.update).toHaveBeenCalledOnce()
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )
    expect(editor).toHaveTextContent("Revised brief")
  })

  it("navigates duplicate headings in the document scroll owner without moving the shell", async () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000)
    mocks.read.data = {
      artifact,
      content: "# Brief\n\n## Scope\n\nFirst\n\n## Scope\n\nSecond",
      revision: 3,
    }
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show document outline" })
    )
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    const heading = editor.querySelectorAll<HTMLElement>("h2")[1]
    const owner = editor.parentElement!
    const shell = document.querySelector<HTMLElement>(".v2-file-preview")!
    const toolbar = screen.getByRole("toolbar", { name: "Document formatting" })
    vi.spyOn(heading, "getBoundingClientRect").mockReturnValue({
      top: 500,
    } as DOMRect)
    vi.spyOn(owner, "getBoundingClientRect").mockReturnValue({
      top: 100,
    } as DOMRect)
    Object.defineProperty(toolbar, "offsetHeight", { value: 52 })
    owner.scrollTop = 160
    shell.scrollTop = 90
    const targets = within(
      screen.getByRole("navigation", { name: "Document outline" })
    ).getAllByRole("button", { name: "Scope" })
    await fireEvent.click(targets[1])
    expect(owner.scrollTop).toBe(528)
    expect(shell.scrollTop).toBe(90)
    expect(document.activeElement).toBe(editor)
    expect(window.getSelection()?.anchorNode).toBe(heading)
    expect(targets[1]).toHaveAttribute("aria-current", "location")

    await fireEvent.click(
      screen.getByRole("button", { name: "Switch to reading mode" })
    )
    await fireEvent.click(targets[1])
    expect(document.activeElement).toBe(heading)
    expect(editor).toHaveAttribute("contenteditable", "false")
    expect(shell.scrollTop).toBe(90)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("shows an honest empty outline and keeps view-only documents on the paper canvas", async () => {
    mocks.read.data = {
      artifact: { ...artifact, editable: false },
      content: "Plain document",
      revision: 3,
    }
    renderPreview()
    expect(screen.getByText("Read-only")).toBeVisible()
    expect(
      screen.getByRole("textbox", { name: "Document content" })
    ).toHaveTextContent("Plain document")
    expect(
      screen.getByRole("textbox", { name: "Document content" })
    ).toHaveAttribute("contenteditable", "false")
    expect(
      screen.queryByRole("toolbar", { name: "Document formatting" })
    ).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show document outline" })
    )
    expect(screen.getByText("Headings will appear here.")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Save" })
    ).not.toBeInTheDocument()
  })

  it("never saves a partial document as the whole file", async () => {
    mocks.read.data = {
      artifact,
      content: "# Loaded prefix",
      revision: 3,
      truncated: true,
    }
    renderPreview()
    expect(
      screen.getByRole("textbox", { name: "Document content" })
    ).toHaveAttribute("contenteditable", "false")
    expect(screen.getByText(/This is a partial preview/)).toBeVisible()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )
    const source = screen.getByRole("textbox", { name: "Read Project brief" })
    expect(source).toHaveAttribute("readonly")
    await fireEvent.keyDown(source, { key: "s", metaKey: true })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("carries file identity into the image viewer", async () => {
    const image = {
      ...artifact,
      fileType: "png",
      contentType: "image/png",
      path: "images/photo.png",
      content: "",
    }
    mocks.read.data = {
      artifact: image,
      content: "",
      revision: 3,
      attachment: {
        url: "https://example.test/photo.png",
        mimeType: "image/png",
      },
    }
    renderPreview()
    const open = screen.queryByRole("button", { name: "Open image viewer" })
    expect(open).not.toBeNull()
    await fireEvent.click(open!)
    expect(mocks.openImage).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        filename: "photo.png",
        contentType: "image/png",
        artifact: expect.objectContaining({ id: artifact.id, kg: "" }),
      })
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
      name: "Document content",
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

  it("keeps the document assistant open when the same file refetches after saving", async () => {
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(read)
    renderPreview()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit with Ditto" })
      ).toBeEnabled()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit with Ditto" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Edit with Ditto" })
      ).toBeVisible()
    )
    setRead({
      ...mocks.read,
      data: {
        artifact: { ...artifact, updatedAt: "2026-07-26T12:01:00Z" },
        content: "# Brief",
        revision: 4,
      },
    })
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Edit with Ditto" })
      ).toBeVisible()
    )
  })

  it("closes the document assistant when the active graph changes", async () => {
    const [graph, setGraph] = createSignal("")
    mocks.activeKgIDAccessor.mockImplementation(graph)
    renderPreview()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit with Ditto" })
      ).toBeEnabled()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit with Ditto" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Edit with Ditto" })
      ).toBeVisible()
    )
    setGraph("app_other_owner")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit with Ditto" })
      ).toBeNull()
    )
  })

  it("saves the visual Markdown draft on Cmd+S", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>Revised brief</p>")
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
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>My local draft</p>")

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
      name: "Document content",
    })
    editor.focus()

    setRead({
      ...mocks.read,
      data: { artifact, content: "Remote revision", revision: 4 },
    })

    await waitFor(() => expect(editor).toHaveTextContent("Remote revision"))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Save" })
    ).not.toBeInTheDocument()
  })

  it("does not create a local draft merely by focusing the document", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })

    editor.focus()
    await waitFor(() => expect(editorInstance(editor).isFocused).toBe(true))

    expect(
      screen.queryByRole("button", { name: "Save" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Saved")).toBeVisible()
    expect(readV2FileDraft(scope)).toBeNull()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it.each(["initial", "replacement"])(
    "recovers the visual editor after an incompatible %s document",
    async (entry) => {
      const incompatibleContent = "<p><mark>Preserve this highlight</mark></p>"
      const [read, setRead] = createSignal({
        ...mocks.read,
        data: {
          artifact,
          content: entry === "initial" ? incompatibleContent : "# Brief",
          revision: 3,
        },
      })
      mocks.readAccessor.mockImplementation(read)
      renderPreview()
      if (entry === "replacement") {
        const previous = editorInstance(
          screen.getByRole("textbox", { name: "Document content" })
        )
        setRead({
          ...read(),
          data: { artifact, content: incompatibleContent, revision: 4 },
        })
        await waitFor(() => expect(previous.isDestroyed).toBe(true))
      }
      expect(
        await screen.findByText(
          /This document includes formatting that needs source editing\./
        )
      ).toBeVisible()
      expect(
        screen.getByRole("textbox", { name: "Document content" })
      ).toHaveAttribute("contenteditable", "false")
      expect(readV2FileDraft(scope)).toBeNull()

      setRead({
        ...read(),
        data: { artifact, content: "# Compatible document", revision: 5 },
      })

      await waitFor(() =>
        expect(
          screen.getByRole("textbox", { name: "Document content" })
        ).toHaveAttribute("contenteditable", "true")
      )
      const recovered = screen.getByRole("textbox", {
        name: "Document content",
      })
      expect(editorInstance(recovered).isDestroyed).toBe(false)
      expect(
        within(recovered).getByRole("heading", { name: "Compatible document" })
      ).toBeVisible()
      expect(screen.queryByText(/includes formatting that needs/)).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Save" })
      ).not.toBeInTheDocument()
      await replaceEditorHTML(recovered, "<p>Recovered edit</p>")
      await fireEvent.click(screen.getByRole("button", { name: "Save" }))
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({ content: "Recovered edit", baseRevision: 5 })
      )
    }
  )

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
      name: "Document content",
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

  it("does not retain the previous file's undo history when the new file has identical content", async () => {
    const [read, setRead] = createSignal(mocks.read)
    const [target, setTarget] = createSignal({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
    })
    mocks.readAccessor.mockImplementation(read)
    render(() => <V2FilePreview target={target()} onBack={vi.fn()} />)
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>Shared content</p>")
    expect(editorInstance(editor).can().undo()).toBe(true)
    const nextArtifact = {
      ...artifact,
      id: "artifact-2",
      title: "Second file",
      path: "docs/Second file.md",
      content: "Shared content",
    }

    setTarget({
      artifactId: nextArtifact.id,
      agentId: nextArtifact.agentId,
      artifact: nextArtifact,
    })
    setRead({
      ...mocks.read,
      data: { artifact: nextArtifact, content: "Shared content", revision: 1 },
    })

    await waitFor(() => expect(editorInstance(editor).can().undo()).toBe(false))
    await fireEvent.keyDown(editor, { key: "z", metaKey: true })
    expect(editor).toHaveTextContent("Shared content")
    expect(
      readV2FileDraft({ ...scope, artifactId: nextArtifact.id })
    ).toBeNull()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("refetches before loading the latest version after a save conflict", async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: { artifact, content: "Fresh remote revision", revision: 4 },
      isSuccess: true,
    })
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>My local draft</p>")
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
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>My local draft</p>")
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
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>My local draft</p>")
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

  describe("live app", () => {
    const liveApp = {
      ...artifact,
      title: "Dashboard",
      path: "apps/dashboard/index.html",
      artifactType: "code",
      fileType: "html",
      contentType: "text/html",
      content: "",
      metadata: { serviceUrl: "https://ditto-app-0123456789ab-uc.a.run.app" },
    } as AgentArtifact

    const showLiveApp = () => {
      mocks.read = {
        ...mocks.read,
        data: { artifact: liveApp, content: "", revision: 3 },
      }
      render(() => (
        <V2FilePreview
          target={{
            artifactId: liveApp.id,
            agentId: liveApp.agentId,
            artifact: liveApp,
          }}
          onBack={vi.fn()}
        />
      ))
    }

    it("waits for the resolved address instead of loading the stored URL", async () => {
      showLiveApp()
      expect(await screen.findByText("Opening the live app…")).toBeVisible()
      expect(mocks.watchApp).toHaveBeenCalledWith(
        "https://ditto-app-0123456789ab-uc.a.run.app/",
        expect.any(Function)
      )
      expect(document.querySelector("iframe")).toBeNull()
    })

    it("does not resolve the address when stored HTML renders instead", async () => {
      const html = "<!doctype html><title>Dashboard</title><p>stored</p>"
      mocks.read = {
        ...mocks.read,
        data: {
          artifact: { ...liveApp, content: html },
          content: html,
          revision: 3,
        },
      }
      render(() => (
        <V2FilePreview
          target={{
            artifactId: liveApp.id,
            agentId: liveApp.agentId,
            artifact: { ...liveApp, content: html },
          }}
          onBack={vi.fn()}
        />
      ))
      await waitFor(() =>
        expect(document.querySelector("iframe.v2-html-preview")).not.toBeNull()
      )
      // Resolving can open a space session; nothing here would load it.
      expect(mocks.watchApp).not.toHaveBeenCalled()
    })

    // safeBrowserURL answers "" (not undefined) for an address it refuses,
    // so the preview leaves the pending state for the no-preview fallback.
    it("does not stay pending on an address it will not load", async () => {
      mocks.watchApp.mockImplementation((_url, onUrl) => {
        onUrl("javascript:alert(1)")
        return () => {}
      })
      showLiveApp()
      expect(
        await screen.findByText(
          "No browser preview is available for this file."
        )
      ).toBeVisible()
      expect(screen.queryByText("Opening the live app…")).toBeNull()
      expect(document.querySelector("iframe")).toBeNull()
    })

    it("explains a Space app the caller may not open", async () => {
      mocks.watchApp.mockImplementation((_url, onUrl) => {
        onUrl(null)
        return () => {}
      })
      showLiveApp()
      expect(
        await screen.findByText("This app is private to its Space.")
      ).toBeVisible()
      expect(document.querySelector("iframe")).toBeNull()
    })

    it("loads the resolved session address", async () => {
      const session = "https://apps.heyditto.ai/s/session-1/"
      mocks.watchApp.mockImplementation((_url, onUrl) => {
        onUrl(session)
        return () => {}
      })
      showLiveApp()
      await waitFor(() =>
        expect(document.querySelector("iframe")).toHaveAttribute("src", session)
      )
    })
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

    const image = await screen.findByRole("img", { name: "Generated chart" })
    await waitFor(() =>
      expect(image).toHaveAttribute("src", "https://cdn.example.com/chart.png")
    )
    expect(mocks.readArtifact).toHaveBeenCalledWith("image-agent", imageId, "")
    expect(screen.queryByText("Loading image artifact")).not.toBeVisible()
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
    expect(screen.getByAltText("Missing chart")).not.toBeVisible()
  })

  it("applies Markdown block shortcuts inside the visual editor", async () => {
    renderPreview()
    const editor = screen.getByRole("textbox", {
      name: "Document content",
    })
    await replaceEditorHTML(editor, "<p>#</p>")
    const shortcutText = editor.querySelector("p")?.firstChild
    if (!shortcutText) throw new Error("Expected shortcut text")

    const range = document.createRange()
    range.setStart(shortcutText, 1)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    await fireEvent.keyDown(editor, { key: " " })
    // jsdom does not apply the browser's text insertion default action.
    shortcutText.textContent = "# "
    await fireEvent.input(editor, { inputType: "insertText", data: " " })

    await waitFor(() => expect(editor.querySelector("h1")).not.toBeNull())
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
    const input = screen.getByRole("textbox", { name: "File path" })
    await fireEvent.input(input, { target: { value: "docs/Other.md" } })
    await fireEvent.keyDown(input, { key: "Escape" })
    // Browsers can blur the field as Escape removes it; that blur must not
    // commit the abandoned edit.
    await fireEvent.blur(input)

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

  // A file preview must never run artifact HTML as the app: with
  // allow-scripts, allow-same-origin on an app-origin frame would let the file
  // read the app's storage, including the Firebase refresh token.
  describe("HTML frame origin (DITTO-400)", () => {
    const htmlFile = (
      previewURL: string,
      content = "",
      metadata?: Record<string, unknown>
    ) =>
      ({
        ...artifact,
        title: "page.html",
        path: "site/page.html",
        artifactType: "html",
        fileType: "html",
        contentType: "text/html",
        content,
        previewURL,
        ...(metadata ? { metadata } : {}),
      }) as AgentArtifact

    const showHtmlFile = async (file: AgentArtifact) => {
      mocks.read = {
        ...mocks.read,
        data: { artifact: file, content: file.content, revision: 3 },
      }
      render(() => (
        <V2FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          onBack={vi.fn()}
        />
      ))
      return waitFor(() => {
        const frames = document.querySelectorAll("iframe.v2-html-preview")
        expect(frames).toHaveLength(1)
        return frames[0]!
      })
    }
    const sandboxTokens = (frame: Element) =>
      (frame.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean)

    // A service URL loads whatever watchDeployedAppUrl resolves (DITTO-818):
    // the URL itself for a public app or one that is not a Ditto deployment.
    beforeEach(() => {
      mocks.watchApp.mockImplementation((url, onUrl) => {
        onUrl(url)
        return () => {}
      })
    })

    it("renders stored HTML without the app's origin", async () => {
      const frame = await showHtmlFile(
        htmlFile("", "<script>void parent.localStorage.length</script>")
      )
      expect(frame.hasAttribute("srcdoc")).toBe(true)
      expect(sandboxTokens(frame)).toContain("allow-scripts")
      expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
    })

    it.each([
      ["an app-origin URL", `${window.location.origin}/files/page.html`],
      ["a relative path", "/files/page.html"],
      ["a blob: URL", `blob:${window.location.origin}/0b3c5f1e`],
    ])("never gives %s the app's origin", async (_label, previewURL) => {
      const frame = await showHtmlFile(htmlFile(previewURL))
      expect(frame.getAttribute("src")).toBe(
        new URL(previewURL, window.location.href).href
      )
      expect(sandboxTokens(frame)).toContain("allow-scripts")
      expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
    })

    it("keeps a generic file on another origin opaque", async () => {
      const frame = await showHtmlFile(
        htmlFile("https://files.example/site/page.html")
      )
      expect(frame).toHaveAttribute(
        "src",
        "https://files.example/site/page.html"
      )
      expect(sandboxTokens(frame)).toContain("allow-scripts")
      expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
    })

    // metadata.serviceUrl is client-writable and wins over the file's own
    // preview URL, so it must go through the same origin check. The preview
    // URL here is on another origin: a frame that took its sandbox from it, or
    // that special-cased the service URL, would keep allow-same-origin.
    const OTHER_ORIGIN_PREVIEW = "https://files.example/site/page.html"
    it.each([
      ["serviceUrl", "an app-origin URL", `${window.location.origin}/app/`],
      ["serviceUrl", "a relative path", "/__/auth/handler"],
      ["serviceUrl", "a blob: URL", `blob:${window.location.origin}/0b3c5f1e`],
      ["serviceURL", "an app-origin URL", `${window.location.origin}/app/`],
      [
        "serviceUrl",
        "an arbitrary external URL",
        "https://attacker.example/app",
      ],
      [
        "serviceUrl",
        "a same-site URL",
        "https://share.heyditto.ai/artifact/page",
      ],
      [
        "serviceURL",
        "an arbitrary external URL",
        "https://attacker.example/app",
      ],
    ])(
      "never gives metadata.%s set to %s the app's origin",
      async (key, _label, serviceUrl) => {
        const frame = await showHtmlFile(
          htmlFile(OTHER_ORIGIN_PREVIEW, "", { [key]: serviceUrl })
        )
        expect(frame.getAttribute("src")).toBe(
          new URL(serviceUrl, window.location.href).href
        )
        expect(sandboxTokens(frame)).toContain("allow-scripts")
        expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
      }
    )

    it("lets a Space-only app's session URL keep its own origin", async () => {
      const session =
        new URL(getAPIBaseURL()).origin +
        "/api/v2/apps/ditto-app-0123456789ab/~s." +
        "a".repeat(64) +
        "/"
      mocks.watchApp.mockImplementation((_url, onUrl) => {
        onUrl(session)
        return () => {}
      })
      const frame = await showHtmlFile(
        htmlFile(OTHER_ORIGIN_PREVIEW, "", {
          serviceUrl: "https://ditto-app-0123456789ab-uc.a.run.app/",
        })
      )
      expect(frame).toHaveAttribute("src", session)
      expect(sandboxTokens(frame)).toEqual(
        expect.arrayContaining(["allow-scripts", "allow-same-origin"])
      )
    })

    it("lets a deployed app in metadata.serviceUrl keep its own origin", async () => {
      const live = "https://ditto-app-0123456789ab-uc.a.run.app/"
      const frame = await showHtmlFile(
        htmlFile(OTHER_ORIGIN_PREVIEW, "", { serviceUrl: live })
      )
      expect(frame).toHaveAttribute("src", live)
      expect(sandboxTokens(frame)).toEqual(
        expect.arrayContaining(["allow-scripts", "allow-same-origin"])
      )
    })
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
      name: "Document content",
    })
    await replaceEditorHTML(editor, `<p>${content}</p>`)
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
      screen.getByRole("textbox", { name: "Document content" })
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
      screen.getByRole("textbox", { name: "Document content" })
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
      screen.getByRole("textbox", { name: "Document content" })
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
      screen.queryByRole("textbox", { name: "Document content" })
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
          screen.getByRole("textbox", { name: "Document content" })
        ).toHaveTextContent("Newer local draft")
      expect(screen.getByText("Save conflict")).toBeVisible()
    }
  )

  const openSource = async () => {
    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )
    return screen.getByRole("textbox", { name: "Edit Project brief" })
  }
  const advanceAutosave = () =>
    vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DELAY_MS)

  it.each(["before debounce", "while saving"] as const)(
    "preserves document mode intent through cache acknowledgement and refetch when Reading is selected %s",
    async (selectionTime) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      const [read, setRead] = createSignal(mocks.read)
      mocks.readAccessor.mockImplementation(read)
      let acknowledge!: (value: unknown) => void
      let saveSettled = false
      mocks.update.mockReturnValueOnce(
        new Promise((resolve) => {
          acknowledge = (value) => {
            saveSettled = true
            resolve(value)
          }
        })
      )
      renderPreview()
      const source = await openSource()
      await fireEvent.input(source, { target: { value: "Edited brief" } })
      const selectReading = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Switch to reading mode" })
        )
      if (selectionTime === "before debounce") await selectReading()
      await advanceAutosave()
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ content: "Edited brief", baseRevision: 3 })
      )
      expect(saveSettled).toBe(false)
      if (selectionTime === "while saving") await selectReading()
      const expectReading = () => {
        expect(
          screen.getByRole("button", { name: "Switch to editing mode" })
        ).toHaveTextContent("Reading")
        expect(
          screen.getByRole("textbox", { name: "Read Project brief" })
        ).toHaveAttribute("readonly")
        expect(
          screen.getByRole("textbox", { name: "Read Project brief" })
        ).toHaveValue("Edited brief")
        expect(
          screen.queryByRole("textbox", { name: "Edit Project brief" })
        ).not.toBeInTheDocument()
      }
      expectReading()
      // Real mutation onSuccess replaces the artifact object in the query cache
      // before mutateAsync settles. Preserve that ordering and object identity.
      const acknowledgedArtifact = {
        ...artifact,
        content: "Edited brief",
        updatedAt: "2026-07-26T12:01:00Z",
        revision: 4,
      }
      setRead({
        ...read(),
        data: {
          artifact: acknowledgedArtifact,
          content: "Edited brief",
          revision: 4,
        },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(saveSettled).toBe(false)
      expectReading()
      acknowledge(acknowledgedArtifact)
      await vi.advanceTimersByTimeAsync(0)
      expect(readV2FileDraft(scope)).toBeNull()
      expectReading()
      setRead({
        ...read(),
        data: {
          artifact: { ...acknowledgedArtifact },
          content: "Edited brief",
          revision: 4,
        },
      })
      await vi.advanceTimersByTimeAsync(0)
      expectReading()
      expect(mocks.update).toHaveBeenCalledTimes(1)
    }
  )

  it.each(["document", "account"] as const)(
    "resets document mode intent to Editing on an actual %s transition",
    async (transition) => {
      const [read, setRead] = createSignal(mocks.read)
      const [user, setUser] = createSignal({ uid: "user-1" })
      const [targetArtifact, setTargetArtifact] = createSignal(artifact)
      mocks.readAccessor.mockImplementation(read)
      mocks.userAccessor.mockImplementation(user)
      render(() => (
        <V2FilePreview
          target={{
            get artifactId() {
              return targetArtifact().id
            },
            get agentId() {
              return targetArtifact().agentId
            },
            get artifact() {
              return targetArtifact()
            },
          }}
          onBack={vi.fn()}
          focusDocument
        />
      ))
      await openSource()
      await fireEvent.click(
        screen.getByRole("button", { name: "Switch to reading mode" })
      )
      expect(
        screen.getByRole("textbox", { name: "Read Project brief" })
      ).toHaveAttribute("readonly")
      const nextArtifact = {
        ...artifact,
        id: transition === "document" ? "artifact-2" : artifact.id,
        userId: transition === "account" ? "user-2" : artifact.userId,
        content: "# New context",
      }
      batch(() => {
        if (transition === "account") setUser({ uid: "user-2" })
        setTargetArtifact(nextArtifact)
        setRead({
          ...read(),
          data: {
            artifact: nextArtifact,
            content: "# New context",
            revision: 3,
          },
        })
      })
      expect(
        screen.getByRole("button", { name: "Switch to reading mode" })
      ).toHaveTextContent("Editing")
      expect(
        screen.getByRole("textbox", { name: "Document content" })
      ).toHaveTextContent("New context")
      expect(mocks.update).not.toHaveBeenCalled()
    }
  )

  it("debounces document edits and only reports Saved after acknowledgement", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    renderPreview()
    const editor = await openSource()
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    await fireEvent.input(editor, { target: { value: "First edit" } })
    await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DELAY_MS - 1)
    await fireEvent.input(editor, { target: { value: "Latest edit" } })
    await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DELAY_MS - 1)
    expect(mocks.update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        content: "Latest edit",
        baseRevision: 3,
        artifactId: artifact.id,
        kg: "",
      })
    )
    expect(screen.getByText("Saving…")).toBeVisible()
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
    expect(readV2FileDraft(scope)?.content).toBe("Latest edit")
    resolve({ ...artifact, revision: 4 })
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText("Saved")).toBeVisible()
    expect(readV2FileDraft(scope)).toBeNull()
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })

  it("serializes newer edits using the acknowledged revision even when the cache updates first", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(read)
    let resolve!: (value: unknown) => void
    mocks.update.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    mocks.update.mockResolvedValueOnce({ ...artifact, revision: 5 })
    renderPreview()
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "First edit" } })
    await advanceAutosave()
    await fireEvent.input(editor, { target: { value: "Newer edit" } })
    await advanceAutosave()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    setRead({
      ...read(),
      data: { artifact, content: "First edit", revision: 4 },
    })
    expect(screen.queryByText("Save conflict")).not.toBeInTheDocument()
    resolve({ ...artifact, revision: 4 })
    await vi.advanceTimersByTimeAsync(0)
    expect(editor).toHaveValue("Newer edit")
    expect(readV2FileDraft(scope)).toMatchObject({
      content: "Newer edit",
      sourceContent: "First edit",
      baseRevision: 4,
    })
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
    await advanceAutosave()
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: "Newer edit",
        baseRevision: 4,
      })
    )
    expect(mocks.update).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Saved")).toBeVisible()
  })

  it("pauses autosave after failure until Retry save without losing later edits", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    mocks.update.mockRejectedValueOnce(new Error("offline"))
    renderPreview()
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "Offline edit" } })
    await advanceAutosave()
    expect(screen.getByText("Save failed")).toBeVisible()
    await fireEvent.input(editor, { target: { value: "Later offline edit" } })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(readV2FileDraft(scope)?.content).toBe("Later offline edit")
    await fireEvent.click(screen.getByRole("button", { name: "Retry save" }))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: "Later offline edit",
        baseRevision: 3,
      })
    )
    expect(screen.getByText("Saved")).toBeVisible()
    await fireEvent.input(editor, { target: { value: "Online edit" } })
    await advanceAutosave()
    expect(mocks.update).toHaveBeenCalledTimes(3)
  })

  it("never retries a conflicted autosave or overwrites its local draft", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    renderPreview()
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "Conflicting edit" } })
    await advanceAutosave()
    await fireEvent.input(editor, { target: { value: "More local work" } })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(screen.getByText("Save conflict")).toBeVisible()
    expect(readV2FileDraft(scope)).toMatchObject({
      content: "More local work",
      sourceContent: "# Brief",
      baseRevision: 3,
    })
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  it("cancels a scheduled write when the document target changes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const [read, setRead] = createSignal(mocks.read)
    const [target, setTarget] = createSignal({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
    })
    mocks.readAccessor.mockImplementation(read)
    render(() => <V2FilePreview target={target()} onBack={vi.fn()} />)
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "First document draft" } })
    const next = { ...artifact, id: "artifact-2", title: "Second document" }
    setTarget({ artifactId: next.id, agentId: next.agentId, artifact: next })
    setRead({
      ...read(),
      data: { artifact: next, content: "Second content", revision: 8 },
    })
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(readV2FileDraft(scope)?.content).toBe("First document draft")
    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Edit Second document" }),
      {
        target: { value: "Second document draft" },
      }
    )
    await advanceAutosave()
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        artifactId: next.id,
        content: "Second document draft",
        baseRevision: 8,
      })
    )
  })

  it("preserves recovered work until explicit save or a new edit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    writeV2FileDraft(scope, {
      content: "Recovered work",
      sourceContent: "# Brief",
      baseRevision: 3,
    })
    renderPreview()
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    const editor = await openSource()
    await fireEvent.input(editor, {
      target: { value: "Continued recovered work" },
    })
    await advanceAutosave()
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        content: "Continued recovered work",
        baseRevision: 3,
      })
    )
  })

  it("pauses a scheduled autosave while the leave decision is open", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const onBack = renderPreview()
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "Pending work" } })
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(screen.getByRole("dialog")).toBeVisible()
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Stay" }))
    await advanceAutosave()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(onBack).not.toHaveBeenCalled()
  })

  it("cancels a scheduled write on unmount while retaining the local draft", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    renderPreview()
    const editor = await openSource()
    await fireEvent.input(editor, { target: { value: "Recoverable work" } })
    cleanup()
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(readV2FileDraft(scope)?.content).toBe("Recoverable work")
  })
})
