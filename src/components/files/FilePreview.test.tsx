/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render as renderWithDOM,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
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
  onTestFinished,
  vi,
} from "vitest"
import { useLocation } from "@solidjs/router"
import { TestRouter } from "@/test/renderWithRouter"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"
import * as artifactDownloads from "@/lib/artifactDownloads"
import { readFileDraft, writeFileDraft } from "@/lib/fileDrafts"
import { getAPIBaseURL } from "@/lib/apiBase"
import FilePreview, { DOCUMENT_AUTOSAVE_DELAY_MS } from "./FilePreview"
import { rememberFilePreviewReturnFocusOrigin } from "./filePreviewFocusReturn"
import type { FilePreviewTarget } from "./FilesDirectory"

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
  submitPairFeedback: vi.fn(),
  pdfMounts: 0,
  lastPdfProps: null as Record<string, unknown> | null,
  rename: vi.fn(),
  downloading: vi.fn(),
  download: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  viewArtifact: vi.fn(),
  remove: vi.fn(),
  readArtifact: vi.fn(),
  mintStreamToken: vi.fn(),
  releaseWorkbook: undefined as (() => void) | undefined,
  refetch: vi.fn(),
  openImage: vi.fn(),
  viewMemory: vi.fn(),
  activeKgIDAccessor: vi.fn<() => string | undefined>(),
  canAdministerAccessor: vi.fn<() => boolean>(),
  activeGraphAccessor: vi.fn<
    () => {
      ready: boolean
      kgID: string | undefined
      companyID?: string
      companySlug?: string
      canWrite?: boolean
      canAdminister?: boolean
    }
  >(),
  userAccessor: vi.fn<() => { uid: string }>(),
  userProfile: {
    data: { handle: "peyton", username: "peyton" } as
      | { handle?: string; username?: string }
      | undefined,
  },
  publishShare: vi.fn(),
  unpublishShare: vi.fn(),
  setHandle: vi.fn(),
  shareRefetch: vi.fn(),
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
    isError: false as boolean | undefined,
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

vi.mock("../workbook/WorkbookEditor", async () => {
  await new Promise<void>((resolve) => {
    mocks.releaseWorkbook = resolve
  })
  return {
    default: (props: {
      sourceId?: string
      artifactId?: string
      initialFilename?: string
      initialURL?: string
      fileTitle?: () => JSX.Element
      fileActions?: () => JSX.Element
      fileMenu?: () => JSX.Element
    }) => (
      <div
        data-testid="workbook-ready"
        data-source-id={props.sourceId}
        data-artifact-id={props.artifactId}
        data-filename={props.initialFilename}
        data-url={props.initialURL}
      >
        {props.fileTitle?.()}
        {props.fileActions?.()}
        {props.fileMenu?.()}
      </div>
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
  mintAgentArtifactStreamToken: mocks.mintStreamToken,
}))

vi.mock("@/api/pairFeedback", () => ({
  submitPairFeedback: mocks.submitPairFeedback,
  deletePairFeedback: vi.fn(),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

const assistantSheets = vi.hoisted(() => ({
  instances: [] as Array<{
    onInstructionChange: (value: string) => void
    onReturnInstruction: (value: string) => void
  }>,
}))
// Renders the real sheet and records each mounted instance's props, so a test
// can replay a callback the way a closed sheet's unfinished send does.
vi.mock(
  "@/components/artifacts/DocumentAssistantSheet",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/components/artifacts/DocumentAssistantSheet")
      >()
    return {
      ...actual,
      default: (props: Parameters<typeof actual.default>[0]) => {
        assistantSheets.instances.push(props)
        return actual.default(props)
      },
    }
  }
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.userAccessor,
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.activeKgIDAccessor,
  useActiveGraphState: () => () => {
    const graph = mocks.activeGraphAccessor()
    return {
      ...graph,
      canAdminister: graph.canAdminister ?? mocks.canAdministerAccessor(),
    }
  },
  writableActiveGraphTarget: (graph: {
    ready?: boolean
    canWrite?: boolean
    alias?: string
    kgID?: string
    label?: string
    companyID?: string
    companySlug?: string
    companyName?: string
  }) =>
    graph.ready && graph.canWrite
      ? {
          alias: graph.alias,
          kgID: graph.kgID,
          label: graph.label,
          companyID: graph.companyID,
          companySlug: graph.companySlug,
          companyName: graph.companyName,
        }
      : null,
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      return mocks.userProfile.data
    },
    get isSuccess() {
      return mocks.userProfile.data !== undefined
    },
    get isRefetchError() {
      return false
    },
  }),
  useSetDittoHandle: () => ({
    isPending: false,
    mutate: mocks.setHandle,
  }),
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
    keepFailedInstruction: vi.fn(),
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
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: mocks.viewMemory }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

vi.mock("@/api/deployedApps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/deployedApps")>()),
  getDeployedAppAccess: () => new Promise(() => {}),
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

vi.mock("@/components/PdfPreview", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.pdfMounts += 1
    mocks.lastPdfProps = props
    return (
      <div
        data-testid="pdf-preview-mock"
        data-mount={String(mocks.pdfMounts)}
        data-url={String(props.url ?? "")}
        data-filename={String(props.filename ?? "")}
      />
    )
  },
}))

const idleQuery = { data: undefined, isPending: false, isLoading: false }

vi.mock("@/hooks/useAgentArtifacts", async () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useAgentArtifactRead: () => ({
    get data() {
      return mocks.readAccessor().data
    },
    get isSuccess() {
      const query = mocks.readAccessor()
      return !query.isPending && !query.isError && query.data !== undefined
    },
    get isRefetchError() {
      const query = mocks.readAccessor()
      return !!query.isError && query.data !== undefined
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
    get fetchStatus() {
      const query = mocks.readAccessor() as { fetchStatus?: string }
      return query.fetchStatus ?? "idle"
    },
    get error() {
      const query = mocks.readAccessor() as { error?: unknown }
      return query.error ?? null
    },
    refetch: mocks.refetch,
  }),
  useAgentArtifactShare: () => ({
    get data() {
      return mocks.share.data
    },
    get isPending() {
      return mocks.share.isPending
    },
    get isError() {
      return mocks.share.isError
    },
    get isSuccess() {
      return (
        !mocks.share.isPending && !mocks.share.isError && !!mocks.share.data
      )
    },
    get isRefetchError() {
      return false
    },
    refetch: mocks.shareRefetch,
  }),
  useShareAccessList: () => idleQuery,
  // The real library: a request is one transaction there, which decides what shows when.
  useUpdateAgentArtifactContent: await (async () => {
    const { useMutation } = await import("@tanstack/solid-query")
    return (options?: { failOffline?: boolean }) =>
      useMutation(() => ({
        mutationFn: (input: unknown) => mocks.update(input),
        networkMode: options?.failOffline ? "always" : "online",
      }))
  })(),
  useCreateAgentArtifact: () => ({ isPending: false, mutate: mocks.create }),
  useRenameAgentArtifact: () => ({ isPending: false, mutate: mocks.rename }),
  useDeleteAgentArtifact: (options?: {
    onFailure?: (message: string) => void
  }) => ({
    isPending: false,
    mutate: async (input: unknown) => {
      try {
        return await mocks.remove(input)
      } catch (error) {
        options?.onFailure?.("Failed to delete file")
        throw error
      }
    },
  }),
  usePublishAgentArtifactShare: () => ({
    isPending: false,
    mutate: mocks.publishShare,
  }),
  useUnpublishAgentArtifactShare: () => ({
    isPending: false,
    mutate: mocks.unpublishShare,
  }),
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
}))

const render = (ui: () => import("@solidjs/web").JSX.Element) =>
  renderWithDOM(() => (
    <QueryClientProvider client={new QueryClient()}>{ui()}</QueryClientProvider>
  ))

function renderPreview(onBack = vi.fn()) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <FilePreview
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

describe("FilePreview", () => {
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
      isError: false,
    }
    mocks.userProfile = {
      data: { handle: "peyton", username: "peyton" },
    }
    mocks.publishShare.mockReset()
    mocks.publishShare.mockResolvedValue({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      shareId: "share-1",
      published: true,
      visibility: "public",
      publicUrl: "https://share.example.test/s/share-1",
      username: "peyton",
      handle: "peyton",
      ownerType: "user",
    })
    mocks.unpublishShare.mockReset()
    mocks.unpublishShare.mockResolvedValue(undefined)
    mocks.setHandle.mockReset()
    mocks.setHandle.mockResolvedValue({ handle: "newuser" })
    mocks.shareRefetch.mockReset()
    mocks.readAccessor.mockImplementation(() => mocks.read)
    mocks.refetch.mockImplementation(async () => ({
      data: mocks.read.data,
      isSuccess: true,
    }))
    mocks.update.mockReset()
    mocks.update.mockResolvedValue({ ...artifact, revision: 4 })
    mocks.readArtifact.mockReset()
    mocks.mintStreamToken.mockReset()
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "https://api.example.test/api/v5/artifact-streams/test-token",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: true,
      contentType: "audio/mp4",
      sizeBytes: 4096,
    })
    mocks.activeKgIDAccessor.mockReset()
    mocks.activeKgIDAccessor.mockReturnValue("")
    mocks.watchApp.mockReset()
    mocks.watchApp.mockReturnValue(() => {})
    mocks.canAdministerAccessor.mockReset()
    mocks.canAdministerAccessor.mockReturnValue(true)
    mocks.activeGraphAccessor.mockReset()
    mocks.activeGraphAccessor.mockReturnValue({ ready: true, kgID: "" })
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
      <FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() => expect(document.querySelector(tag)).not.toBeNull())
    const media = document.querySelector(tag)!
    if (tag === "video") {
      expect(media).toHaveAttribute("src", file.downloadURL)
      expect(media).toHaveAttribute("controls")
      expect(media).toHaveAttribute("playsinline")
    } else {
      await waitFor(() =>
        expect(media).toHaveAttribute(
          "src",
          "https://api.example.test/api/v5/artifact-streams/test-token"
        )
      )
      expect(media).not.toHaveAttribute("src", file.downloadURL)
      expect(media).toHaveAttribute("controlslist", "nodownload noplaybackrate")
      expect(
        screen.getByRole("slider", { name: /audio progress/i })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("group", { name: /playback speed/i })
      ).toBeInTheDocument()
    }
    expect(media).toHaveAttribute("preload", "metadata")
    expect(media).not.toHaveAttribute("autoplay")
    expect(
      document.querySelector(tag === "video" ? "audio" : "video")
    ).toBeNull()
  })

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])(
    "checks Space audio trash access (admin %s, write %s)",
    async (admin, write, allowed) => {
      const kg = "app_course_owner"
      mocks.activeKgIDAccessor.mockReturnValue(kg)
      mocks.activeGraphAccessor.mockReturnValue({
        ready: true,
        kgID: kg,
        canAdminister: admin,
        canWrite: write,
      })
      const file = {
        ...artifact,
        kgId: kg,
        revision: 3,
        title: "Lesson",
        path: "course/lesson.mp3",
        artifactType: "attachment",
        fileType: "mp3",
        contentType: "audio/mpeg",
        editable: false,
        downloadURL: "",
        previewURL: "",
        fileURL: "",
      }
      mocks.read.data = { artifact: file, content: "", revision: 3 }
      render(() => (
        <FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          onBack={vi.fn()}
        />
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: /more file actions/i })
      )
      const action = screen.queryByRole("menuitem", { name: "Delete" })
      if (!allowed) {
        expect(action).toBeNull()
        return
      }
      await fireEvent.click(action!)
      await fireEvent.click(
        await screen.findByRole("button", { name: "Move to trash" })
      )
      expect(mocks.remove).toHaveBeenCalledWith({
        agentId: file.agentId,
        artifactId: file.id,
        kg,
        retention: { uid: "user-1", revision: 3 },
      })
    }
  )

  describe("a stored file that can't be edited here", () => {
    const pdf = {
      ...artifact,
      revision: 3,
      title: "paper.pdf",
      path: "docs/paper.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      editable: false,
      content: "",
      downloadURL: "https://cdn.example.com/paper.pdf",
    }
    const open = async (
      file: typeof pdf & { metadata?: Record<string, unknown> },
      canWrite = true
    ) => {
      mocks.activeGraphAccessor.mockReturnValue({
        ready: true,
        kgID: "",
        canWrite,
      })
      mocks.read.data = { artifact: file, content: "", revision: 3 }
      const onBack = vi.fn()
      render(() => (
        <FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          folders={() => ["", "Receipts"]}
          onBack={onBack}
        />
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: /more file actions/i })
      )
      return onBack
    }
    const actions = () =>
      screen.getAllByRole("menuitem").map((item) => item.textContent)

    it.each([
      ["PDF", {}],
      [
        "recording",
        { path: "a.mp3", fileType: "mp3", contentType: "audio/mpeg" },
      ],
      ["video", { path: "a.mp4", fileType: "mp4", contentType: "video/mp4" }],
      [
        "captions file",
        { path: "a.srt", fileType: "srt", contentType: "application/x-subrip" },
      ],
    ])("offers the row's actions on an open %s", async (_, type) => {
      await open({ ...pdf, ...type })
      expect(actions()).toEqual(
        expect.arrayContaining(["Rename", "Move to folder…", "Delete"])
      )
    })

    it("renames it from its title and keeps its extension", async () => {
      await open(pdf)
      await fireEvent.click(
        screen.getByRole("button", { name: "Rename paper.pdf" })
      )
      const input = screen.getByRole("textbox", { name: "File name" })
      await fireEvent.input(input, { target: { value: "Thesis" } })
      await fireEvent.keyDown(input, { key: "Enter" })
      expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          path: "docs/Thesis.pdf",
          title: "Thesis",
          baseRevision: 3,
        })
      )
    })

    it("opens the move window with the Library's folders", async () => {
      await open(pdf)
      await fireEvent.click(
        screen.getByRole("menuitem", { name: "Move to folder…" })
      )
      const dialog = within(await screen.findByTestId("space-file-dialog"))
      expect(
        within(dialog.getByRole("combobox", { name: "Folder" }))
          .getAllByRole("option")
          .map((option) => option.textContent)
      ).toEqual(["Top level", "docs", "Receipts"])
    })

    it("deletes it after a confirmation and goes back", async () => {
      const onBack = await open(pdf)
      await fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      expect(mocks.remove).not.toHaveBeenCalled()
      await fireEvent.click(
        await screen.findByRole("button", { name: "Delete" })
      )
      expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({
        agentId: pdf.agentId,
        artifactId: pdf.id,
      })
      await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    })

    it.each([
      ["in a Space the person can only read", pdf, false],
      [
        "that belongs to a Ditto Code project",
        { ...pdf, metadata: { projectDir: "site" } },
        true,
      ],
    ])("offers none of them on a file %s", async (_, file, canWrite) => {
      await open(file, canWrite)
      expect(
        screen.getByRole("button", { name: "File: paper.pdf" })
      ).toBeDisabled()
      for (const name of ["Rename", "Move to folder…", "Delete"])
        expect(actions()).not.toContain(name)
    })
  })

  it("hides Download and Open in new tab actions for non-admin Space viewers on audio artifacts", async () => {
    mocks.activeKgIDAccessor.mockReturnValue("app_course_owner")
    mocks.canAdministerAccessor.mockReturnValue(false)
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "https://api.example.test/api/v5/artifact-streams/viewer-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: false,
      contentType: "audio/mpeg",
      sizeBytes: 159_383_552,
    })
    const file = {
      ...artifact,
      title: "Lecture 1",
      path: "course/lecture-1.mp3",
      artifactType: "attachment",
      fileType: "mp3",
      contentType: "audio/mpeg",
      editable: false,
      downloadURL: "",
      previewURL: "",
      fileURL: "",
    }
    mocks.read.data = { artifact: file, content: "", revision: 1 }
    render(() => (
      <FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/viewer-tok"
      )
    )
    expect(screen.queryByRole("button", { name: /^download$/i })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: /more file actions/i })
    )
    expect(screen.queryByRole("menuitem", { name: /download/i })).toBeNull()
    expect(
      screen.queryByRole("menuitem", { name: /open in new tab/i })
    ).toBeNull()
  })

  it("honors the authoritative server canDownload verdict even when client role data is stale", async () => {
    mocks.activeKgIDAccessor.mockReturnValue("app_course_owner")
    // Stale client cache says non-admin, but backend stream-token authorizes download.
    mocks.canAdministerAccessor.mockReturnValue(false)
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "https://api.example.test/api/v5/artifact-streams/admin-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: true,
      contentType: "audio/mpeg",
      sizeBytes: 159_383_552,
    })
    const file = {
      ...artifact,
      title: "Lecture 1",
      path: "course/lecture-1.mp3",
      artifactType: "attachment",
      fileType: "mp3",
      contentType: "audio/mpeg",
      editable: false,
      downloadURL: "",
      previewURL: "",
      fileURL: "https://example.test/admin-audio-open.mp3",
    }
    mocks.read.data = { artifact: file, content: "", revision: 1 }
    render(() => (
      <FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /^download$/i }).length
      ).toBeGreaterThan(0)
    )
    await fireEvent.click(
      screen.getByRole("button", { name: /more file actions/i })
    )
    expect(screen.getByRole("menuitem", { name: /download/i })).toBeVisible()
    expect(
      screen.getByRole("menuitem", { name: /open in new tab/i })
    ).toBeVisible()
  })

  it("hides Download when stale client role says admin but server canDownload is false", async () => {
    mocks.activeKgIDAccessor.mockReturnValue("app_course_owner")
    mocks.canAdministerAccessor.mockReturnValue(true)
    mocks.mintStreamToken.mockResolvedValue({
      streamURL:
        "https://api.example.test/api/v5/artifact-streams/demoted-viewer-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: false,
      contentType: "audio/mpeg",
      sizeBytes: 159_383_552,
    })
    const file = {
      ...artifact,
      title: "Lecture 2",
      path: "course/lecture-2.mp3",
      artifactType: "attachment",
      fileType: "mp3",
      contentType: "audio/mpeg",
      editable: false,
      downloadURL: "",
      previewURL: "",
      fileURL: "",
    }
    mocks.read.data = { artifact: file, content: "", revision: 1 }
    render(() => (
      <FilePreview
        target={{ artifactId: file.id, agentId: file.agentId, artifact: file }}
        onBack={vi.fn()}
      />
    ))
    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/demoted-viewer-tok"
      )
    )
    expect(screen.queryByRole("button", { name: /^download$/i })).toBeNull()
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
      <FilePreview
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
      <FilePreview
        target={{
          artifactId: legacy.id,
          agentId: legacy.agentId,
          artifact: legacy,
        }}
        onBack={() => {}}
      />
    ))
    await waitFor(() =>
      expect(document.querySelector(".file-preview")).not.toHaveClass(
        "has-workbook"
      )
    )
    expect(document.querySelector(".preview-bar")).toBeInTheDocument()
  })
  it("shows a workbook loading state until the editor chunk resolves", async () => {
    const workbook = {
      ...artifact,
      title: "Budget.xlsx",
      metadata: { workbookFormat: "xlsx" },
    }
    mocks.read.data = { artifact: workbook, content: "", revision: 3 }
    render(() => (
      <FilePreview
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
      <FilePreview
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
  it("opens a copied spreadsheet, which has no metadata, as a spreadsheet", async () => {
    const copy = {
      ...artifact,
      title: "Budget copy.xlsx",
      path: "workbooks/1b2f copy.md",
      metadata: undefined,
    }
    const url = "https://files.test/me/workbooks/budget.xlsx"
    mocks.read.data = {
      artifact: copy,
      content: `# Budget.xlsx\n\n[workbook-source]: ${url}\n\nExcel workbook. Download: ${url}\n\n\`\`\`json\n{"sheets":[]}\n\`\`\``,
      revision: 1,
    }
    render(() => (
      <FilePreview
        target={{
          artifactId: copy.id,
          agentId: copy.agentId,
          artifact: { ...copy, content: "" },
        }}
        onBack={() => {}}
      />
    ))
    await waitFor(() => expect(mocks.releaseWorkbook).toBeTypeOf("function"))
    mocks.releaseWorkbook?.()
    const editor = await screen.findByTestId("workbook-ready")
    expect(editor).toHaveAttribute("data-artifact-id", copy.id)
    expect(editor).toHaveAttribute("data-filename", "Budget copy.xlsx")
    expect(editor).toHaveAttribute("data-url", url)
  })
  describe("an open spreadsheet", () => {
    const sheet = {
      ...artifact,
      title: "Untitled.xlsx",
      path: "workbooks/1b2f.md",
      metadata: { workbookFormat: "xlsx", workbookFilename: "Untitled.xlsx" },
    }
    const excelFile = {
      ...artifact,
      title: "Same.xlsx",
      path: "Same.xlsx",
      fileType: "xlsx",
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileURL: "https://example.com/source.xlsx",
    }
    const openSheet = async (file: AgentArtifact, onBack = vi.fn()) => {
      mocks.read.data = { artifact: file, content: "", revision: 3 }
      render(() => (
        <FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          onBack={onBack}
        />
      ))
      await waitFor(() => expect(mocks.releaseWorkbook).toBeTypeOf("function"))
      mocks.releaseWorkbook?.()
      const editor = within(await screen.findByTestId("workbook-ready"))
      // The viewer's own header is covered, so nothing may stay behind in it.
      await waitFor(() =>
        expect(
          screen.getAllByRole("button", { name: `Rename ${file.title}` })
        ).toHaveLength(1)
      )
      return { editor, onBack }
    }

    it.each([
      ["Budget.xlsx", "Budget.xlsx"],
      ["Budget", "Budget.xlsx"],
      ["Budget v1.final", "Budget v1.final.xlsx"],
    ])("renames to %s from the workbook's header", async (typed, title) => {
      const { editor } = await openSheet(sheet)
      await fireEvent.click(
        editor.getByRole("button", { name: "Rename Untitled.xlsx" })
      )
      const input = editor.getByRole("textbox", {
        name: "File name",
      }) as HTMLInputElement
      expect(document.activeElement).toBe(input)
      expect(input).toHaveValue("Untitled.xlsx")
      expect(input.selectionEnd).toBe("Untitled".length)
      await fireEvent.input(input, { target: { value: typed } })
      await fireEvent.keyDown(input, { key: "Enter" })
      expect(mocks.rename).toHaveBeenCalledWith(
        expect.objectContaining({
          title,
          path: `workbooks/${title}.md`,
          baseRevision: 3,
        })
      )
      await waitFor(() =>
        expect(document.activeElement).toBe(
          editor.getByRole("button", { name: "Rename Untitled.xlsx" })
        )
      )
    })

    it.each(["Untitled", "  ", ".xlsx"])(
      "leaves the name alone when %j is entered",
      async (typed) => {
        const { editor } = await openSheet(sheet)
        await fireEvent.click(
          editor.getByRole("button", { name: "Rename Untitled.xlsx" })
        )
        const input = editor.getByRole("textbox", { name: "File name" })
        await fireEvent.input(input, { target: { value: typed } })
        await fireEvent.keyDown(input, { key: "Enter" })
        expect(mocks.rename).not.toHaveBeenCalled()
      }
    )

    it("leaves an older name without .xlsx alone when nothing is typed", async () => {
      const { editor } = await openSheet({ ...sheet, title: "Budget" })
      await fireEvent.click(
        editor.getByRole("button", { name: "Rename Budget" })
      )
      await fireEvent.keyDown(
        editor.getByRole("textbox", { name: "File name" }),
        { key: "Enter" }
      )
      expect(editor.queryByRole("textbox", { name: "File name" })).toBeNull()
      expect(mocks.rename).not.toHaveBeenCalled()
    })

    it("cancels only the rename on Escape", async () => {
      const { editor, onBack } = await openSheet(sheet)
      await fireEvent.click(
        editor.getByRole("button", { name: "Rename Untitled.xlsx" })
      )
      await fireEvent.keyDown(
        editor.getByRole("textbox", { name: "File name" }),
        { key: "Escape" }
      )
      expect(editor.queryByRole("textbox", { name: "File name" })).toBeNull()
      expect(mocks.rename).not.toHaveBeenCalled()
      expect(onBack).not.toHaveBeenCalled()
    })

    it.each([
      ["a Library workbook", sheet],
      ["an Excel file", excelFile],
    ])("deletes %s from its actions menu", async (_, file) => {
      const { editor, onBack } = await openSheet(file)
      await fireEvent.click(
        editor.getByRole("button", {
          name: `More file actions for ${file.title}`,
        })
      )
      const menu = await editor.findByRole("menu", { name: "File actions" })
      // Actions on the text stored behind the cells have no place here.
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent)
      ).toEqual(["Details", "Rename", "Copy path", "Delete"])
      await fireEvent.click(
        within(menu).getByRole("menuitem", { name: "Delete" })
      )
      await fireEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: "Delete",
        })
      )
      expect(mocks.remove).toHaveBeenCalledWith(
        expect.objectContaining({ artifactId: file.id })
      )
      await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    })

    it("calls the file a spreadsheet in Details", async () => {
      const { editor } = await openSheet(sheet)
      await fireEvent.click(
        editor.getByRole("button", {
          name: "More file actions for Untitled.xlsx",
        })
      )
      await fireEvent.click(
        await editor.findByRole("menuitem", { name: "Details" })
      )
      const details = await screen.findByRole("dialog")
      expect(within(details).getByText("Spreadsheet")).toBeInTheDocument()
      expect(within(details).queryByText("Markdown")).toBeNull()
    })

    it("opens under its Library title after a rename", async () => {
      const { editor } = await openSheet({ ...sheet, title: "Budget.xlsx" })
      expect(
        editor.getByRole("button", { name: "Rename Budget.xlsx" })
      ).toBeInTheDocument()
      expect(screen.getByTestId("workbook-ready")).toHaveAttribute(
        "data-filename",
        "Budget.xlsx"
      )
    })

    it("offers neither rename nor delete on a read-only spreadsheet", async () => {
      mocks.read.data = {
        artifact: { ...sheet, editable: false },
        content: "",
        revision: 3,
      }
      const readOnly = { ...sheet, editable: false }
      render(() => (
        <FilePreview
          target={{
            artifactId: readOnly.id,
            agentId: readOnly.agentId,
            artifact: readOnly,
          }}
          onBack={vi.fn()}
        />
      ))
      mocks.releaseWorkbook?.()
      const editor = within(await screen.findByTestId("workbook-ready"))
      expect(
        editor.getByRole("button", { name: "File: Untitled.xlsx" })
      ).toBeDisabled()
      await fireEvent.click(
        editor.getByRole("button", {
          name: "More file actions for Untitled.xlsx",
        })
      )
      await editor.findByRole("menu", { name: "File actions" })
      expect(editor.queryByRole("menuitem", { name: "Rename" })).toBeNull()
      expect(editor.queryByRole("menuitem", { name: "Delete" })).toBeNull()
    })
  })

  it("spends a single bar on chrome", () => {
    renderPreview()
    expect(document.querySelectorAll(".preview-bar")).toHaveLength(1)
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
    ).toBeInTheDocument()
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
        isError: false,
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
      flush()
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
        <FilePreview
          target={{
            artifactId: artifact.id,
            agentId: artifact.agentId,
            artifact,
          }}
          onBack={vi.fn()}
        />
        <FilePreview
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
    flush()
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
      document.querySelector(".file-preview")!.append(outside)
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
      document.querySelector(".file-preview")!.append(editable)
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
    document.querySelector(".file-preview")!.append(inert)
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
    document.querySelector(".file-preview")!.append(outside)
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

  const checkEnterRepeat = (control: HTMLElement) => {
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(control, held)).toBe(false)
    expect(fireEvent.keyDown(control, { ...held, keyCode: 229 })).toBe(true)
    fireEvent.keyUp(control, { key: "Enter" })
    expect(fireEvent.keyDown(control, { key: "Enter" })).toBe(true)
  }

  it.each(["Show file source", "Exit full screen", "Switch to reading mode"])(
    "prevents held Enter from reversing %s",
    async (name) => {
      renderPreview()
      const toggle = screen.getByRole("button", { name })
      await fireEvent.click(toggle)
      checkEnterRepeat(toggle)
    }
  )

  it("ignores Enter repeats as focus moves into and out of file actions", async () => {
    renderPreview()
    const more = screen.getByRole("button", { name: /^More file actions/ })
    await fireEvent.click(more)
    const items = await screen.findAllByRole("menuitem")
    checkEnterRepeat(items[0])
    await fireEvent.keyDown(items[0], { key: "Escape" })
    expect(more).toHaveFocus()
    checkEnterRepeat(more)
  })

  it("opens documents focused by default with a labelled fullscreen toggle", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", { name: "Exit full screen" })

    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()

    await fireEvent.click(toggle)

    const exit = screen.getByRole("button", { name: "View full screen" })
    expect(exit).toHaveAttribute("aria-pressed", "false")
    expect(document.querySelector(".file-preview.is-fullscreen")).toBeNull()
  })

  it("keeps focused desktop documents inside the app shell", () => {
    const originalMatchMedia = window.matchMedia
    onTestFinished(() => {
      window.matchMedia = originalMatchMedia
    })
    window.matchMedia = vi.fn((query) => ({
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

    expect(document.querySelector(".file-preview.is-fullscreen")).toBeNull()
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
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={onBack}
        backLabel="Close file preview"
      />
    ))
    expect(document.querySelector(".file-preview.is-fullscreen")).toBeNull()
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "View full screen" })
    )
    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(document.querySelector(".file-preview.is-fullscreen")).toBeNull()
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
    expect(document.activeElement).toBe(document.querySelector(".file-preview"))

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
    const outline = screen.getByRole("navigation", {
      name: "Document outline",
    })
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

  it.each([false, true])(
    "opens Find from the document toolbar with editable=%s",
    async (editable) => {
      mocks.read.data = {
        artifact: { ...artifact, editable },
        content: "# Brief",
        revision: 3,
      }
      renderPreview()
      const control = editable
        ? screen.getByRole("button", { name: "Find in document" })
        : screen.getByRole("combobox", { name: "Document zoom" })
      control.focus()

      await fireEvent.keyDown(control, {
        key: "f",
        ...(editable ? { ctrlKey: true } : { metaKey: true }),
      })

      const search = await screen.findByRole("textbox", {
        name: "Find in document",
      })
      await waitFor(() => expect(search).toHaveFocus())
    }
  )

  it("leaves other document toolbar key combinations to their existing handlers", async () => {
    mocks.read.data = {
      artifact: { ...artifact, editable: false },
      content: "# Brief",
      revision: 3,
    }
    renderPreview()
    const control = screen.getByRole("combobox", { name: "Document zoom" })

    for (const modifiers of [
      { metaKey: true, ctrlKey: true },
      { metaKey: true, altKey: true },
      { ctrlKey: true, shiftKey: true },
      { ctrlKey: true, isComposing: true },
      {},
    ]) {
      expect(await fireEvent.keyDown(control, { key: "f", ...modifiers })).toBe(
        true
      )
    }
    expect(
      screen.queryByRole("textbox", { name: "Find in document" })
    ).toBeNull()
  })

  it("closes a narrow outline with Escape while focus remains on its toggle", async () => {
    renderPreview()
    const toggle = screen.getByRole("button", {
      name: "Show document outline",
    })
    toggle.focus()
    await fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBe(
      document.querySelector(".document-outline")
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
    const shell = document.querySelector<HTMLElement>(".file-preview")!
    const toolbar = screen.getByRole("toolbar", {
      name: "Document formatting",
    })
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
    expect(heading.contains(window.getSelection()!.anchorNode)).toBe(true)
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

  it("shows a known file whose body is missing as unavailable, never as an empty editable document (DITTO-955)", async () => {
    const feedback = vi.fn()
    window.addEventListener("ditto:error-feedback", feedback)
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(404, "HTTP 404: artifact content not found"),
    } as typeof mocks.read
    renderPreview()

    expect(
      screen.getByText("This file's content isn't available")
    ).toBeVisible()
    expect(
      screen.queryByRole("textbox", { name: "Document content" })
    ).toBeNull()
    expect(screen.queryByText("This file could not be opened.")).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }))
    expect(feedback).toHaveBeenCalledTimes(1)
    const event = feedback.mock.calls[0][0] as CustomEvent<{ prompt: string }>
    expect(event.detail.prompt).toContain("file_feedback_for_team")
    window.removeEventListener("ditto:error-feedback", feedback)
    expect(mocks.update).not.toHaveBeenCalled()
  })

  const openKnownFile = (read: Record<string, unknown>) => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: false,
      ...read,
    } as typeof mocks.read
    renderPreview()
  }

  it("blames the connection, not the file, when the read got no answer (DITTO-5349)", async () => {
    openKnownFile({ isError: true, error: new TypeError("Failed to fetch") })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't open this file. Check your connection and try again."
    )
    expect(screen.queryByText("This file's content isn't available")).toBeNull()
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()

    mocks.refetch.mockClear()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })

  it("says the file waits for the connection while the browser is offline (DITTO-5349)", () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    openKnownFile({ isPending: true, fetchStatus: "paused" })
    expect(screen.getByRole("status")).toHaveTextContent(
      "You're offline. This file opens when your connection is back."
    )
    expect(screen.queryByText("Opening file…")).toBeNull()
    onLine.mockRestore()
  })

  it("offers no feedback for a read failure the user can fix themselves", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(401, "HTTP 401"),
    } as typeof mocks.read
    renderPreview()

    expect(
      screen.getByText("This file's content isn't available")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()
  })

  it("carries file identity into the image viewer", async () => {
    const image = {
      ...artifact,
      title: "Renamed photo.png",
      originalFilename: "photo.png",
      fileType: "png",
      contentType: "image/png",
      path: "images/Renamed photo.png",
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
        filename: "Renamed photo.png",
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

  const openDownloadSource = async () => {
    const json = '{\n  "qa_run": "u2222",\n  "status": "ok"\n}'
    const file = {
      ...artifact,
      title: "qa.json",
      path: "qa.json.md",
      artifactType: "markdown",
      fileType: "markdown",
      content: json,
    } as AgentArtifact
    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: file, content: json, revision: 1 },
      isPending: false,
      isLoading: false,
      isError: false,
    }))
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )
    return {
      source: screen.getByRole("textbox", { name: "Edit qa.json" }),
      button: screen.getByRole("button", { name: "Download" }),
    }
  }

  it("exports a cleared draft instead of downloading the saved bytes", async () => {
    const download = vi
      .spyOn(artifactDownloads, "downloadBlob")
      .mockReturnValue(undefined)
    const { source, button } = await openDownloadSource()
    await fireEvent.click(button)
    expect(mocks.download).toHaveBeenCalledTimes(1)
    expect(download).not.toHaveBeenCalled()

    await fireEvent.input(source, { target: { value: "" } })
    await fireEvent.click(button)
    expect(mocks.download).toHaveBeenCalledTimes(1)
    expect(download).toHaveBeenCalledTimes(1)
    expect(download.mock.calls[0][0].size).toBe(0)
  })

  it("downloads an edited file only once per Enter press", async () => {
    const download = vi
      .spyOn(artifactDownloads, "downloadBlob")
      .mockReturnValue(undefined)
    const { source, button } = await openDownloadSource()
    await fireEvent.input(source, { target: { value: "{}" } })
    button.focus()
    const enter = async (repeat: boolean) => {
      if (fireEvent.keyDown(button, { key: "Enter", repeat }))
        await fireEvent.click(button, { detail: 0 })
    }
    await enter(false)
    await enter(true)
    expect(download).toHaveBeenCalledTimes(1)
    await fireEvent.keyUp(button, { key: "Enter" })
    await enter(false)
    expect(download).toHaveBeenCalledTimes(2)
  })

  it("keeps the lines of an imported JSON file and edits it as text", async () => {
    const json = '{\n  "qa_run": "u2222",\n  "status": "ok"\n}'
    const file = {
      ...artifact,
      title: "qa.json",
      path: "qa.json.md",
      artifactType: "markdown",
      fileType: "markdown",
      content: json,
    } as AgentArtifact
    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: file, content: json, revision: 1 },
      isPending: false,
      isLoading: false,
      isError: false,
    }))
    renderPreview()

    expect(
      screen.queryByRole("textbox", { name: "Document content" })
    ).toBeNull()
    expect(document.querySelector(".plain-text-preview")?.textContent).toBe(
      json
    )

    await fireEvent.click(
      screen.getByRole("button", { name: "Show file source" })
    )
    const source = screen.getByRole("textbox", { name: "Edit qa.json" })
    expect(source).toHaveValue(json)
    const edited = json.replace("ok", "done")
    await fireEvent.input(source, { target: { value: edited } })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({ content: edited })
      )
    )
  })

  const openEditedInPreview = async (name: string) => {
    const csv = name.endsWith(".csv")
    const content = csv ? "city,visits\nOslo,1" : '{"status":"ok"}'
    const file = {
      ...artifact,
      title: name,
      path: name,
      artifactType: csv ? "csv" : "unknown",
      fileType: csv ? "csv" : "json",
      contentType: csv ? "text/csv" : "application/json",
      content,
    } as AgentArtifact
    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: file, content, revision: 1 },
      isPending: false,
      isLoading: false,
      isError: false,
    }))
    mocks.update.mockResolvedValue({ ...file, revision: 2 })
    const user = {
      click: async (element: HTMLElement) => {
        element.focus()
        await fireEvent.click(element)
      },
    }
    renderPreview()
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Show file source" }))
    const edited = content.replace("ok", "done").replace("Oslo", "Rome")
    await fireEvent.input(
      screen.getByRole("textbox", { name: `Edit ${name}` }),
      {
        target: { value: edited },
      }
    )
    await user.click(screen.getByRole("button", { name: "Show file preview" }))
    expect(screen.getByText("Unsaved changes")).toBeVisible()
    return { user, edited }
  }

  it.each(["qa.csv", "qa.json"])(
    "saves unsaved changes to %s from its preview",
    async (name) => {
      const { user, edited } = await openEditedInPreview(name)

      await user.click(screen.getByRole("button", { name: "Save" }))

      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
      )
      expect(mocks.update).toHaveBeenCalledOnce()
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({ content: edited, baseRevision: 1 })
      )
      expect(screen.queryByText("Unsaved changes")).toBeNull()
      // Save went away with the focus on it.
      await waitFor(() =>
        expect(document.activeElement).not.toBe(document.body)
      )
    }
  )

  it.each(["metaKey", "ctrlKey"])(
    "saves a preview with the %s+S shortcut",
    async (modifier) => {
      const { edited } = await openEditedInPreview("qa.csv")
      const toggle = screen.getByRole("button", { name: "Show file source" })

      expect(fireEvent.keyDown(toggle, { key: "s", [modifier]: true })).toBe(
        false
      )
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith(
          expect.objectContaining({ content: edited })
        )
      )
      await waitFor(() =>
        expect(screen.queryByText("Unsaved changes")).toBeNull()
      )
      // Nothing left to save: no second write, and no browser save dialog.
      expect(
        fireEvent.keyDown(document.body, { key: "s", metaKey: true })
      ).toBe(false)
      expect(mocks.update).toHaveBeenCalledOnce()
    }
  )

  it("leaves the save shortcut to a field outside the file", async () => {
    await openEditedInPreview("qa.csv")
    const outside = document.createElement("input")
    document.body.append(outside)

    expect(fireEvent.keyDown(outside, { key: "s", metaKey: true })).toBe(true)
    expect(mocks.update).not.toHaveBeenCalled()
    outside.remove()
  })

  it("keeps Save in the preview when a save fails", async () => {
    const { user } = await openEditedInPreview("qa.csv")
    mocks.update.mockRejectedValueOnce(new Error("offline"))

    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Save failed")).toBeVisible()
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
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
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Edit with Ditto" })
      ).toBeVisible()
    )
  })

  const openDocumentAssistant = async () => {
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit with Ditto" })
      ).toBeEnabled()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit with Ditto" })
    )
    return screen.findByRole("textbox", {
      name: "Document editing instructions",
    })
  }

  it("keeps an unsent edit instruction after leaving and reopening the file", async () => {
    renderPreview()
    await fireEvent.input(await openDocumentAssistant(), {
      target: { value: "Tighten the intro" },
    })
    // Settings replaces the Files surface, which unmounts the preview.
    cleanup()

    renderPreview()

    expect(await openDocumentAssistant()).toHaveValue("Tighten the intro")
  })

  it("forgets an edit instruction the person cleared", async () => {
    renderPreview()
    const instruction = await openDocumentAssistant()
    await fireEvent.input(instruction, {
      target: { value: "Tighten the intro" },
    })
    await fireEvent.input(instruction, { target: { value: "" } })
    cleanup()

    renderPreview()

    expect(await openDocumentAssistant()).toHaveValue("")
  })

  it("keeps an edit instruction to the Space it was typed in", async () => {
    const [graph, setGraph] = createSignal("")
    mocks.activeKgIDAccessor.mockImplementation(graph)
    renderPreview()
    await fireEvent.input(await openDocumentAssistant(), {
      target: { value: "Tighten the intro" },
    })

    setGraph("app_other_owner")
    flush()
    expect(await openDocumentAssistant()).toHaveValue("")

    setGraph("")
    flush()
    expect(await openDocumentAssistant()).toHaveValue("Tighten the intro")
  })

  it("puts a send that fails after a Space switch back under the Space it was typed in", async () => {
    const [graph, setGraph] = createSignal("")
    mocks.activeKgIDAccessor.mockImplementation(graph)
    assistantSheets.instances.length = 0
    renderPreview()
    await fireEvent.input(await openDocumentAssistant(), {
      target: { value: "Tighten the intro" },
    })
    const firstSheet = assistantSheets.instances.at(-1)!
    // Sending empties the field before Ditto answers.
    firstSheet.onInstructionChange("")

    setGraph("app_other_owner")
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit with Ditto" })
      ).toBeNull()
    )
    // The aborted send hands its text back through the closed sheet.
    firstSheet.onReturnInstruction("Tighten the intro")

    expect(await openDocumentAssistant()).toHaveValue("")
    setGraph("")
    flush()
    expect(await openDocumentAssistant()).toHaveValue("Tighten the intro")
  })

  it.each(["", "Words for the other Space"])(
    "keeps a failed send and the words typed after it when the Space on screen now holds %j",
    async (elsewhere) => {
      const [graph, setGraph] = createSignal("")
      mocks.activeKgIDAccessor.mockImplementation(graph)
      assistantSheets.instances.length = 0
      renderPreview()
      const box = await openDocumentAssistant()
      const firstSheet = assistantSheets.instances.at(-1)!
      // "Tighten the intro" is on its way when the next words are typed.
      await fireEvent.input(box, { target: { value: "And shorten the end" } })

      setGraph("app_other_owner")
      flush()
      await fireEvent.input(await openDocumentAssistant(), {
        target: { value: elsewhere },
      })
      firstSheet.onReturnInstruction("Tighten the intro")
      flush()

      expect(
        screen.getByRole("textbox", { name: "Document editing instructions" })
      ).toHaveValue(elsewhere)
      setGraph("")
      flush()
      expect(await openDocumentAssistant()).toHaveValue(
        "And shorten the end\n\nTighten the intro"
      )
    }
  )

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
    flush()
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
    flush()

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
    flush()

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
    expect(readFileDraft(scope)).toBeNull()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("labels a document it can't edit on the page and leads to its source", async () => {
    const content = "<p><mark>Preserve this highlight</mark></p>"
    mocks.readAccessor.mockReturnValue({
      ...mocks.read,
      data: { artifact, content, revision: 3 },
    })
    renderPreview()

    const note = (
      await screen.findByText(/can't be edited here without losing/)
    ).closest<HTMLElement>(".doc-compatibility")!
    expect(screen.getByText("Read-only")).toBeVisible()
    expect(screen.queryByText("Editing")).toBeNull()
    expect(screen.queryByRole("button", { name: "Edit with Ditto" })).toBeNull()

    fireEvent.click(
      within(note).getByRole("button", { name: "Show file source" })
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue(content)).not.toHaveAttribute("readonly")
    )
    expect(screen.queryByText("Read-only")).toBeNull()
    expect(screen.getByText("Editing")).toBeVisible()
    const back = screen.getByRole("button", { name: "Show visual editor" })
    await waitFor(() => expect(back).toHaveFocus())

    fireEvent.click(back)
    expect(
      await screen.findByText(/can't be edited here without losing/)
    ).toBeVisible()
    expect(screen.getByText("Read-only")).toBeVisible()
  })

  it("doesn't tell someone who can't edit the file how to edit it", async () => {
    mocks.readAccessor.mockReturnValue({
      ...mocks.read,
      data: {
        artifact: { ...artifact, editable: false },
        content: "<p><mark>Preserve this highlight</mark></p>",
        revision: 3,
      },
    })
    renderPreview()

    expect(await screen.findByText("Preserve this highlight")).toBeVisible()
    expect(screen.getByText("Read-only")).toBeVisible()
    expect(screen.queryByText(/can't be edited here/)).toBeNull()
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
        flush()
        await waitFor(() => expect(previous.isDestroyed).toBe(true))
      }
      expect(
        await screen.findByText(
          /This document can't be edited here without losing/
        )
      ).toBeVisible()
      expect(
        screen.getByRole("textbox", { name: "Document content" })
      ).toHaveAttribute("contenteditable", "false")
      expect(readFileDraft(scope)).toBeNull()

      setRead({
        ...read(),
        data: { artifact, content: "# Compatible document", revision: 5 },
      })
      flush()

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
      expect(screen.queryByText(/can't be edited here/)).toBeNull()
      expect(screen.queryByText("Read-only")).toBeNull()
      expect(
        screen.getByRole("button", { name: "Switch to reading mode" })
      ).toBeVisible()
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
    render(() => <FilePreview target={target()} onBack={vi.fn()} />)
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
    flush()
    setRead({
      ...mocks.read,
      data: {
        artifact: nextArtifact,
        content: "# Second file",
        revision: 1,
      },
    })
    flush()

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
    render(() => <FilePreview target={target()} onBack={vi.fn()} />)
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
    flush()
    setRead({
      ...mocks.read,
      data: { artifact: nextArtifact, content: "Shared content", revision: 1 },
    })
    flush()

    await waitFor(() => expect(editorInstance(editor).can().undo()).toBe(false))
    await fireEvent.keyDown(editor, { key: "z", metaKey: true })
    expect(editor).toHaveTextContent("Shared content")
    expect(readFileDraft({ ...scope, artifactId: nextArtifact.id })).toBeNull()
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
        <FilePreview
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
        <FilePreview
          target={{
            artifactId: liveApp.id,
            agentId: liveApp.agentId,
            artifact: { ...liveApp, content: html },
          }}
          onBack={vi.fn()}
        />
      ))
      await waitFor(() =>
        expect(document.querySelector("iframe.html-preview")).not.toBeNull()
      )
      // Resolving can open a space session; nothing here would load it.
      expect(mocks.watchApp).not.toHaveBeenCalled()
    })

    it("shows the live app bar above a deployed project's files only", async () => {
      const metadata = { ...liveApp.metadata, projectDir: "apps/dashboard" }
      mocks.read = {
        ...mocks.read,
        data: {
          artifact: { ...liveApp, metadata },
          content: "",
          revision: 3,
        },
      }
      const target = {
        artifactId: liveApp.id,
        agentId: liveApp.agentId,
        artifact: liveApp,
      }
      const first = render(() => (
        <FilePreview target={target} onBack={vi.fn()} />
      ))
      expect(
        await screen.findByRole("group", { name: "Live app" })
      ).toBeVisible()
      first.unmount()
      // Metadata is editable: another site's address gets no bar.
      mocks.read = {
        ...mocks.read,
        data: {
          artifact: {
            ...liveApp,
            metadata: {
              ...metadata,
              serviceUrl: "https://example.com/ditto-app-0123456789ab",
            },
          },
          content: "",
          revision: 3,
        },
      }
      render(() => <FilePreview target={target} onBack={vi.fn()} />)
      await waitFor(() =>
        expect(document.querySelector("iframe")).not.toBeNull()
      )
      expect(screen.queryByRole("group", { name: "Live app" })).toBeNull()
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
    flush()
    setRead({
      ...read(),
      data: {
        artifact,
        content: `![Graph B chart](${imageHref})`,
        revision: 4,
      },
    })
    flush()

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

  it.each(["metaKey", "ctrlKey"])(
    "saves only changed source on a fresh %s+S",
    async (modifier) => {
      renderPreview()
      await fireEvent.click(
        screen.getByRole("button", { name: "Show file source" })
      )
      const editor = screen.getByRole("textbox", { name: /Edit/ })
      const shortcut = { key: "s", [modifier]: true }
      expect(fireEvent.keyDown(editor, shortcut)).toBe(false)
      expect(mocks.update).not.toHaveBeenCalled()

      await fireEvent.input(editor, { target: { value: "# Revised" } })
      expect(fireEvent.keyDown(editor, { ...shortcut, repeat: true })).toBe(
        false
      )
      expect(mocks.update).not.toHaveBeenCalled()
      expect(fireEvent.keyDown(editor, shortcut)).toBe(false)
      await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce())
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "agent-9",
          artifactId: "artifact-1",
          baseRevision: 3,
          content: "# Revised",
        })
      )
    }
  )

  it("renames from the title, committing the new path", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename Project brief" })
    )

    const input = screen.getByRole("textbox", { name: "File name" })
    expect(input).toHaveValue("Project brief")
    await fireEvent.input(input, { target: { value: "Renamed.md" } })
    await fireEvent.keyDown(input, { key: "Enter" })

    expect(mocks.rename).toHaveBeenCalledWith(
      expect.objectContaining({ path: "docs/Renamed.md", title: "Renamed.md" })
    )
  })

  describe("renaming by title", () => {
    const openRename = async (file: typeof artifact) => {
      mocks.read.data = { artifact: file, content: "", revision: 1 }
      render(() => (
        <FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          onBack={vi.fn()}
        />
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: `Rename ${file.title}` })
      )
      return screen.getByRole("textbox", {
        name: "File name",
      }) as HTMLInputElement
    }
    const newDocument = {
      ...artifact,
      title: "Untitled document",
      path: "Untitled document f4f59536-1ed8-4469-a876-ab40eb1e2522.md",
    }

    it("shows a new document's title without its generated ID", async () => {
      const input = await openRename(newDocument)
      expect(input).toHaveValue("Untitled document")
      expect(input.selectionStart).toBe(0)
      expect(input.selectionEnd).toBe("Untitled document".length)

      await fireEvent.input(input, { target: { value: "Trip plan" } })
      await fireEvent.keyDown(input, { key: "Enter" })
      expect(mocks.rename).toHaveBeenCalledWith(
        expect.objectContaining({ path: "Trip plan.md", title: "Trip plan" })
      )
    })

    it.each(["Enter", "blur"])(
      "leaves an unchanged new document alone on %s",
      async (how) => {
        const input = await openRename(newDocument)
        if (how === "Enter") await fireEvent.keyDown(input, { key: "Enter" })
        else await fireEvent.blur(input)
        expect(mocks.rename).not.toHaveBeenCalled()
      }
    )

    it("changes the title when the name matches the stored path", async () => {
      const input = await openRename({
        ...artifact,
        title: "Old title",
        path: "docs/Plan.md",
      })
      await fireEvent.input(input, { target: { value: "Plan" } })
      await fireEvent.keyDown(input, { key: "Enter" })
      expect(mocks.rename).toHaveBeenCalledWith(
        expect.objectContaining({ path: "docs/Plan.md", title: "Plan" })
      )
    })

    it("keeps the stored type of an uploaded text file", async () => {
      const input = await openRename({
        ...artifact,
        title: "notes.txt",
        path: "docs/notes.txt.md",
      })
      expect(input.selectionEnd).toBe("notes".length)
      await fireEvent.input(input, { target: { value: "ideas.txt" } })
      await fireEvent.keyDown(input, { key: "Enter" })
      expect(mocks.rename).toHaveBeenCalledWith(
        expect.objectContaining({
          path: "docs/ideas.txt.md",
          title: "ideas.txt",
        })
      )
    })

    it("edits the whole title when it has a slash", async () => {
      const input = await openRename({
        ...artifact,
        title: "Q1/Q2 plan",
        path: "docs/plan.md",
      })
      expect(input).toHaveValue("Q1/Q2 plan")
    })
  })

  describe("a file that was just created", () => {
    const open = (startTyping?: boolean) =>
      render(() => (
        <FilePreview
          focusDocument
          target={{
            artifactId: artifact.id,
            agentId: artifact.agentId,
            artifact,
            startTyping,
          }}
          onBack={vi.fn()}
        />
      ))

    it("opens with the cursor in the page", async () => {
      open(true)
      await waitFor(() =>
        expect(
          document.activeElement === screen.getByLabelText("Document content")
        ).toBe(true)
      )
    })

    it("leaves an existing file's focus on the preview", async () => {
      open()
      const page = await screen.findByLabelText("Document content")
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      expect(document.activeElement === page).toBe(false)
      expect(document.activeElement?.classList.contains("file-preview")).toBe(
        true
      )
    })
  })

  it.each([
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: false, keyCode: 229 },
  ])("keeps a rename open for IME $key ($keyCode)", async (keys) => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename Project brief" })
    )
    const input = screen.getByRole("textbox", { name: "File name" })
    await fireEvent.input(input, { target: { value: "資料" } })
    await fireEvent.keyDown(input, keys)
    expect(mocks.rename).not.toHaveBeenCalled()
    expect(input).toHaveFocus()
    expect(input).toHaveValue("資料")
  })

  it("abandons a rename on Escape", async () => {
    renderPreview()
    await fireEvent.click(
      screen.getByRole("button", { name: "Rename Project brief" })
    )
    const input = screen.getByRole("textbox", { name: "File name" })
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
      <FilePreview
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
      <FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    expect(
      screen.getByText("This file could not be opened.")
    ).toBeInTheDocument()
  })

  it("says why a file opened by id does not exist (backend#4607)", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(404, "HTTP 404", {
        payload: {
          message:
            "This file doesn't exist. It may have been deleted, or the link to it is broken.",
          code: "artifact_not_found",
          ref: "ref-4607",
          status: 404,
        },
      }),
    } as typeof mocks.read
    render(() => (
      <FilePreview
        target={{
          artifactId: "main:app_graph_uid00000a6",
          agentId: "all",
          artifact: null,
        }}
        onBack={vi.fn()}
      />
    ))

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This file could not be opened."
    )
    expect(
      screen.getByText("It may have been deleted, or the link to it is broken.")
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeVisible()
  })

  it("leaves out a reason that points at an action this pane cannot take", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(401, "HTTP 401"),
    } as typeof mocks.read
    render(() => (
      <FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("This file could not be opened.")
    expect(alert.querySelectorAll("p")).toHaveLength(1)
  })

  it("keeps the reason for a transient failure that offers feedback", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(503, "HTTP 503"),
    } as typeof mocks.read
    render(() => (
      <FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    const alert = screen.getByRole("alert")
    expect(alert.querySelectorAll("p")).toHaveLength(2)
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeVisible()
  })

  it("keeps a reason with no action even when it offers no feedback", () => {
    mocks.read = {
      data: undefined,
      isPending: false,
      isLoading: false,
      isError: true,
      error: new DittoHTTPError(451, "HTTP 451", {
        payload: { code: "region_blocked", status: 451 },
      }),
    } as typeof mocks.read
    render(() => (
      <FilePreview
        target={{ artifactId: "artifact-1", agentId: "all", artifact: null }}
        onBack={vi.fn()}
      />
    ))

    expect(
      screen.getByText(
        "Due to regulatory restrictions, Ditto can't be used from your current location."
      )
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()
  })

  // A file preview must never run artifact HTML as the app: with
  // allow-scripts, allow-same-origin on an app-origin frame would let the file
  // read the app's storage, including the Firebase refresh token.
  it.each([
    { fallback: false, editable: false, shouldNavigate: true },
    { fallback: true, editable: false, shouldNavigate: true },
    { fallback: false, editable: true, shouldNavigate: false },
  ])(
    "follows Ditto links inside the desktop document reader (%j)",
    async ({ fallback, editable, shouldNavigate }) => {
      vi.stubGlobal("dittoDesktop", { platform: "electron" })
      try {
        const file = { ...artifact, editable }
        const href = "/chat?graph=team#answer"
        const content =
          (fallback ? "<p><mark>Preserve this highlight</mark></p>\n\n" : "") +
          `[Read related chat](${href})`
        mocks.read.data = { artifact: file, content, revision: 3 }

        function Reader() {
          const location = useLocation()
          return (
            <>
              <FilePreview
                target={{
                  artifactId: file.id,
                  agentId: file.agentId,
                  artifact: file,
                }}
                onBack={vi.fn()}
                focusDocument
              />
              <output data-testid="reader-location">
                {location.pathname + location.search + location.hash}
              </output>
            </>
          )
        }
        render(() => (
          <TestRouter
            url="/files"
            routes={[{ path: "*", component: Reader }]}
          />
        ))
        const link = await screen.findByRole("link", {
          name: "Read related chat",
        })
        expect(link.closest(".tiptap") === null).toBe(fallback)
        await fireEvent.click(link)
        await waitFor(() =>
          expect(screen.getByTestId("reader-location").textContent).toBe(
            shouldNavigate ? href : "/files"
          )
        )
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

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
        <FilePreview
          target={{
            artifactId: file.id,
            agentId: file.agentId,
            artifact: file,
          }}
          onBack={vi.fn()}
        />
      ))
      return waitFor(() => {
        const frames = document.querySelectorAll("iframe.html-preview")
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

    it("keeps a Space-only app's session URL off the API's origin", async () => {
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
      expect(sandboxTokens(frame)).toContain("allow-scripts")
      expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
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
      <FilePreview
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
    expect(readFileDraft(scope)?.content).toContain("Local draft")
    await back()
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Stay" }))
    expect(
      screen.getByRole("textbox", { name: "Document content" })
    ).toHaveTextContent("Local draft")
    await back()
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(readFileDraft(scope)).toBeNull()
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
    expect(readFileDraft(scope)?.content).toContain("Local draft")
    resolve({ ...artifact, revision: 4 })
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(readFileDraft(scope)).toBeNull()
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
    expect(readFileDraft(scope)?.content).toContain("Local draft")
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
    writeFileDraft(scope, {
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
    expect(readFileDraft(scope)).toMatchObject({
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
    flush()
    await editDraft("Second account edit")
    resolve({ ...artifact, revision: 99 })
    await waitFor(() =>
      expect(readFileDraft({ ...scope, uid: "user-2" })).toMatchObject({
        content: "Second account edit",
        baseRevision: 3,
      })
    )
    expect(readFileDraft(scope)?.content).toBe("First account edit")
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
    writeFileDraft(scope, {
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
    flush()
    expect(
      screen.queryByRole("textbox", { name: "Document content" })
    ).not.toBeInTheDocument()
    expect(
      readFileDraft({ ...scope, uid: "user-2", kgID: "app_other_owner" })
    ).toBeNull()
    expect(readFileDraft(scope)?.content).toBe("Original account edit")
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
  it.each([
    ["image_generation", true],
    ["attachment", false],
  ])(
    "offers Report image only for a generated image: %s",
    async (artifactType, offered) => {
      mocks.submitPairFeedback.mockResolvedValue({ ok: { success: true } })
      const image = {
        ...artifact,
        artifactType,
        fileType: "png",
        contentType: "image/png",
        path: "generated-images/bird.png",
        previewURL: "https://storage.example/bird.png",
        sourcePairID: "pair-image",
        editable: false,
      }
      mocks.read.data = { artifact: image, content: "", revision: 3 }
      const onBack = renderPreview()
      const trigger = screen.getByRole("button", {
        name: /^More file actions for/,
      })
      await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
      await fireEvent.click(trigger)
      await screen.findByRole("menuitem", { name: "Details" })
      const item = screen.queryByRole("menuitem", { name: "Report image" })
      if (!offered) {
        expect(item).not.toBeInTheDocument()
        return
      }
      await fireEvent.click(item!)
      const dialog = await screen.findByRole("dialog", { name: "Report image" })

      // Back (Escape) leaves the report, never the preview under it.
      await fireEvent.keyDown(document, { key: "Escape" })
      await waitFor(() => expect(dialog).not.toBeInTheDocument())
      expect(onBack).not.toHaveBeenCalled()

      await fireEvent.click(trigger)
      await fireEvent.click(
        await screen.findByRole("menuitem", { name: "Report image" })
      )
      await fireEvent.click(
        await screen.findByRole("button", { name: "Harmful" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Submit report" })
      )
      await waitFor(() =>
        expect(mocks.submitPairFeedback).toHaveBeenCalledExactlyOnceWith({
          pairId: "pair-image",
          kgId: "",
          feedbackType: "dislike",
          comment: `[FLAG] Reason: harmful\nDetails: Generated image: generated-images/bird.png (artifact ${image.id}, agent ${image.agentId})`,
        })
      )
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
    flush()
    setUID("user-1")
    flush()
    await editDraft("Returned edit")
    resolve({ ...artifact, revision: 99 })
    await Promise.resolve()
    expect(readFileDraft(scope)).toMatchObject({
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
      expect(readFileDraft(scope)).toMatchObject({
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

  const missingFile = () =>
    new DittoHTTPError(404, "HTTP 404", {
      payload: { code: "artifact_not_found", status: 404 },
    })
  const documentText = () =>
    screen.getByRole("textbox", { name: "Document content" })
  const loadLatestOverMyEdit = async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: { artifact, content: "Their version", revision: 4 },
      isSuccess: true,
    })
    renderPreview()
    await editDraft("My edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    const load = await screen.findByRole("button", { name: "Load latest" })
    load.focus()
    await fireEvent.click(load)
    await waitFor(() =>
      expect(documentText()).toHaveTextContent("Their version")
    )
  }

  it("keeps the edits that Load latest replaced, and swaps them back in", async () => {
    await loadLatestOverMyEdit()
    expect(screen.getByText(/^Latest version loaded\./)).toBeVisible()

    await fireEvent.click(
      screen.getByRole("button", { name: "Restore my edits" })
    )
    await waitFor(() => expect(documentText()).toHaveTextContent("My edit"))
    // Saved on top of the version that was just loaded.
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "My edit", baseRevision: 4 })
    )

    await fireEvent.click(
      await screen.findByRole("button", { name: "Switch back" })
    )
    await waitFor(() =>
      expect(documentText()).toHaveTextContent("Their version")
    )
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText(/^Latest version loaded\./)).toBeNull()
  })

  it.each([
    ["desktop", true],
    ["a phone", false],
  ])("keeps focus in the file after Load latest on %s", async (_, desktop) => {
    const originalMatchMedia = window.matchMedia
    onTestFinished(() => {
      window.matchMedia = originalMatchMedia
    })
    window.matchMedia = vi.fn(
      (media) =>
        ({
          matches: desktop,
          media,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
        }) as unknown as MediaQueryList
    )
    await loadLatestOverMyEdit()
    await waitFor(() => {
      if (desktop) expect(documentText()).toHaveFocus()
      else expect(document.activeElement).toContainElement(documentText())
    })
  })

  it("saves the text as a new file when the file was deleted elsewhere", async () => {
    mocks.update.mockRejectedValueOnce(missingFile())
    mocks.create.mockRejectedValueOnce(new Error("offline"))
    renderPreview()
    await editDraft("My edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This file was deleted"
    )
    expect(screen.getByText("Not saved")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull()

    const saveAsNew = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Save as a new file" })
      )
    await saveAsNew()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "The new file could not be saved."
      )
    )
    expect(readFileDraft(scope)?.content).toBe("My edit")
    expect(mocks.viewArtifact).not.toHaveBeenCalled()

    let finish!: (value: unknown) => void
    mocks.create.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    await saveAsNew()
    await editDraft("My edit, continued")
    finish({ ...artifact, id: "artifact-new", revision: 1 })
    await waitFor(() =>
      expect(mocks.viewArtifact).toHaveBeenCalledWith("artifact-new", "agent-9")
    )
    expect(mocks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentId: "agent-9",
        kg: "",
        path: "docs/Project brief.md",
        title: "Project brief",
        artifactType: "markdown",
        content: "My edit",
        keepBoth: true,
      })
    )
    expect(readFileDraft(scope)).toBeNull()
    expect(
      readFileDraft({ ...scope, artifactId: "artifact-new" })
    ).toMatchObject({
      content: "My edit, continued",
      sourceContent: "My edit",
      baseRevision: 1,
    })
  })

  it("leaves a deleted file by saving the text as a new one", async () => {
    mocks.update.mockRejectedValueOnce(missingFile())
    mocks.create.mockResolvedValueOnce({ ...artifact, id: "artifact-new" })
    const onBack = renderPreview()
    await editDraft("My edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("alert")
    await back()
    const dialog = screen.getByRole("dialog")
    expect(
      within(dialog).queryByRole("button", { name: "Save and leave" })
    ).toBeNull()
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Save as a new file" })
    )
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(readFileDraft(scope)).toBeNull()
  })

  it("says the file is gone when it was deleted during a conflict", async () => {
    mocks.update.mockRejectedValueOnce(new DittoHTTPError(409, "Conflict"))
    mocks.refetch.mockResolvedValueOnce({
      data: mocks.read.data,
      error: missingFile(),
      isSuccess: false,
    })
    renderPreview()
    await editDraft("My edit")
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep my edits" })
    )
    expect(
      await screen.findByRole("button", { name: "Save as a new file" })
    ).toBeVisible()
    expect(screen.queryByText("Save conflict")).toBeNull()
    expect(documentText()).toHaveTextContent("My edit")
  })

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
      flush()
      await vi.advanceTimersByTimeAsync(0)
      expect(saveSettled).toBe(false)
      expectReading()
      acknowledge(acknowledgedArtifact)
      await vi.advanceTimersByTimeAsync(0)
      expect(readFileDraft(scope)).toBeNull()
      expectReading()
      setRead({
        ...read(),
        data: {
          artifact: { ...acknowledgedArtifact },
          content: "Edited brief",
          revision: 4,
        },
      })
      flush()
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
        <FilePreview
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

      if (transition === "account") setUser({ uid: "user-2" })
      flush()
      setTargetArtifact(nextArtifact)
      flush()
      setRead({
        ...read(),
        data: {
          artifact: nextArtifact,
          content: "# New context",
          revision: 3,
        },
      })
      flush()

      flush()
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
    expect(readFileDraft(scope)?.content).toBe("Latest edit")
    resolve({ ...artifact, revision: 4 })
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText("Saved")).toBeVisible()
    expect(readFileDraft(scope)).toBeNull()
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
    flush()
    expect(screen.queryByText("Save conflict")).not.toBeInTheDocument()
    resolve({ ...artifact, revision: 4 })
    await vi.advanceTimersByTimeAsync(0)
    expect(editor).toHaveValue("Newer edit")
    expect(readFileDraft(scope)).toMatchObject({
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
    expect(readFileDraft(scope)?.content).toBe("Later offline edit")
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

  it.each([
    ["repeats", "never left", new TypeError("Failed to fetch"), 2],
    ["does not repeat", "was refused", new DittoHTTPError(500, "Broken"), 1],
  ])(
    "%s a save that %s once the connection is back",
    async (_name, _why, failure, calls) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      const connection = vi.spyOn(navigator, "onLine", "get")
      try {
        renderPreview()
        const editor = await openSource()
        connection.mockReturnValue(false)
        window.dispatchEvent(new Event("offline"))
        flush()
        mocks.update.mockRejectedValueOnce(failure)
        await fireEvent.input(editor, { target: { value: "Offline edit" } })
        await advanceAutosave()
        expect(screen.getByText("Save failed")).toBeVisible()
        await fireEvent.input(editor, { target: { value: "Later edit" } })
        connection.mockReturnValue(true)
        window.dispatchEvent(new Event("online"))
        flush()
        await vi.advanceTimersByTimeAsync(10000)
        expect(mocks.update).toHaveBeenCalledTimes(calls)
        if (calls === 1) return
        expect(mocks.update).toHaveBeenLastCalledWith(
          expect.objectContaining({ content: "Later edit", baseRevision: 3 })
        )
        expect(screen.getByText("Saved")).toBeVisible()
      } finally {
        connection.mockRestore()
      }
    }
  )

  // The first save fails without a connection; the next ones are answered by the test.
  const failedOffline = async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const connection = vi.spyOn(navigator, "onLine", "get")
    onTestFinished(() => connection.mockRestore())
    renderPreview()
    const editor = await openSource()
    connection.mockReturnValue(false)
    window.dispatchEvent(new Event("offline"))
    flush()
    mocks.update.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await fireEvent.input(editor, { target: { value: "Offline edit" } })
    await advanceAutosave()
    expect(screen.getByText("Save failed")).toBeVisible()
    const answers: Array<PromiseWithResolvers<unknown>> = []
    mocks.update.mockImplementation(() => {
      const answer = Promise.withResolvers<unknown>()
      answers.push(answer)
      return answer.promise
    })
    const settle = () => vi.advanceTimersByTimeAsync(0)
    return {
      editor,
      answers,
      settle,
      retry: screen.getByRole("button", { name: "Retry save" }),
      online: async () => {
        connection.mockReturnValue(true)
        window.dispatchEvent(new Event("online"))
        flush()
        await settle()
      },
    }
  }

  it("sends one save when the connection is back while Retry runs", async () => {
    const { answers, online, retry, settle } = await failedOffline()
    await fireEvent.click(retry)
    await settle()
    expect(screen.getByText("Saving…")).toBeVisible()
    await online()
    answers[0].resolve({ ...artifact, revision: 4 })
    await settle()
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Saved")).toBeVisible()
    expect(screen.queryByText("Save conflict")).toBeNull()
  })

  it("saves again when a save still fails after the connection is back", async () => {
    const { answers, online, retry, settle } = await failedOffline()
    await fireEvent.click(retry)
    await settle()
    await online()
    answers[0].reject(new TypeError("Failed to fetch"))
    await settle()
    expect(answers).toHaveLength(2)
    answers[1].resolve({ ...artifact, revision: 4 })
    await settle()
    expect(screen.getByText("Saved")).toBeVisible()
  })

  it("sends one save when Retry is pressed twice", async () => {
    const { answers, retry, settle } = await failedOffline()
    retry.click()
    retry.click()
    await settle()
    answers[0].resolve({ ...artifact, revision: 4 })
    await settle()
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Saved")).toBeVisible()
  })

  it.each(["autosave", "Cmd+S"])(
    "saves what is typed while a save runs, by %s, on the new revision",
    async (how) => {
      const { answers, editor, online, settle } = await failedOffline()
      await online()
      expect(screen.getByText("Saving…")).toBeVisible()
      await fireEvent.input(editor, { target: { value: "Typed meanwhile" } })
      if (how === "Cmd+S")
        await fireEvent.keyDown(editor, { key: "s", metaKey: true })
      await settle()
      expect(answers).toHaveLength(1)
      answers[0].resolve({ ...artifact, revision: 4 })
      await settle()
      if (how === "autosave") await advanceAutosave()
      expect(answers).toHaveLength(2)
      expect(mocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ content: "Typed meanwhile", baseRevision: 4 })
      )
      answers[1].resolve({ ...artifact, revision: 5 })
      await settle()
      await vi.advanceTimersByTimeAsync(10000)
      expect(answers).toHaveLength(2)
      expect(editor).toHaveValue("Typed meanwhile")
      expect(screen.getByText("Saved")).toBeVisible()
    }
  )

  it("still shows somebody else's change after the connection is back", async () => {
    const { answers, editor, online, settle } = await failedOffline()
    await online()
    answers[0].reject(new DittoHTTPError(409, "Conflict"))
    await settle()
    await fireEvent.keyDown(editor, { key: "s", metaKey: true })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.update).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Save conflict")).toBeVisible()
    expect(readFileDraft(scope)?.content).toBe("Offline edit")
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
    expect(readFileDraft(scope)).toMatchObject({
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
    render(() => <FilePreview target={target()} onBack={vi.fn()} />)
    const editor = await openSource()
    await fireEvent.input(editor, {
      target: { value: "First document draft" },
    })
    const next = { ...artifact, id: "artifact-2", title: "Second document" }
    setTarget({ artifactId: next.id, agentId: next.agentId, artifact: next })
    flush()
    setRead({
      ...read(),
      data: { artifact: next, content: "Second content", revision: 8 },
    })
    flush()
    await advanceAutosave()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(readFileDraft(scope)?.content).toBe("First document draft")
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
    writeFileDraft(scope, {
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
    expect(readFileDraft(scope)?.content).toBe("Recoverable work")
  })

  it("opens, copies and revokes an unlisted link without publishing the file", async () => {
    const url = "https://share.example.test/s/approved-copy"
    mocks.share.data = {
      artifactId: artifact.id,
      agentId: artifact.agentId,
      shareId: "approved-copy",
      published: true,
      visibility: "unlisted",
      publicUrl: url,
    }
    const clipboard = await import("@/lib/clipboard")
    const copy = vi
      .spyOn(clipboard, "copyTextToClipboard")
      .mockResolvedValue(true)
    try {
      renderPreview()
      await fireEvent.click(screen.getByRole("button", { name: "Share" }))
      const unlisted = screen.getByRole("button", { name: /^Unlisted/ })
      expect(unlisted).toHaveTextContent(
        "Anyone with the link can view the approved copy"
      )
      expect(unlisted).toBeDisabled()
      const options = within(unlisted.parentElement!)
      expect(options.getByRole("button", { pressed: true })).toBe(unlisted)
      expect(
        screen.getByText("Choose Private to turn off the link.")
      ).toBeVisible()
      expect(screen.getByRole("button", { name: /^Public/ })).toHaveAttribute(
        "aria-pressed",
        "false"
      )
      expect(
        screen.getByText("List this file on your public profile")
      ).toBeVisible()
      expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute(
        "href",
        url
      )
      await fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
      expect(copy).toHaveBeenCalledWith(url)
      await fireEvent.click(screen.getByRole("button", { name: /^Private/ }))
      expect(mocks.unpublishShare).toHaveBeenCalledWith({
        agentId: artifact.agentId,
        artifactId: artifact.id,
      })
      expect(mocks.publishShare).not.toHaveBeenCalled()
    } finally {
      copy.mockRestore()
    }
  })

  it("opens Share in a compact anchored popover without a full-column sheet or backdrop", async () => {
    renderPreview()
    const shareButton = screen.getByRole("button", { name: "Share" })
    await fireEvent.click(shareButton)

    const popover = document.querySelector(".share-popover")
    expect(popover).not.toBeNull()
    expect(document.querySelector(".share-sheet")).toBeNull()
    expect(document.querySelector(".top-drawer-backdrop")).toBeNull()
    expect(shareButton).toHaveAttribute("aria-expanded", "true")

    await fireEvent.click(screen.getByRole("button", { name: /^Public/ }))
    expect(mocks.publishShare).toHaveBeenCalledWith({
      agentId: artifact.agentId,
      artifactId: artifact.id,
      visibility: "public",
    })
  })

  it("prompts inline to claim a Ditto handle and retries sharing when personal user has no handle", async () => {
    mocks.userProfile = { data: { handle: "", username: "" } }
    renderPreview()

    await fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await fireEvent.click(screen.getByRole("button", { name: /^Public/ }))

    expect(mocks.publishShare).not.toHaveBeenCalled()
    expect(screen.getByText("Claim your Ditto handle")).toBeVisible()

    const handleInput = screen.getByRole("textbox", { name: "Ditto handle" })
    await fireEvent.input(handleInput, { target: { value: "newuser" } })
    await fireEvent.click(
      screen.getByRole("button", { name: "Claim and share" })
    )

    await waitFor(() => {
      expect(mocks.setHandle).toHaveBeenCalledWith("newuser")
      expect(mocks.publishShare).toHaveBeenCalledWith({
        agentId: artifact.agentId,
        artifactId: artifact.id,
        visibility: "public",
      })
    })
  })

  it("recovers into the inline handle prompt when the backend returns handle_required (403)", async () => {
    const { DittoBackendError } = await import("@/types/errors")
    mocks.publishShare.mockRejectedValueOnce(
      new DittoBackendError({
        status: 403,
        message: "username required for public sharing",
        code: "handle_required",
        action: "update_settings",
      })
    )
    renderPreview()

    await fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await fireEvent.click(screen.getByRole("button", { name: /^Friends/ }))

    await waitFor(() => {
      expect(screen.getByText("Claim your Ditto handle")).toBeVisible()
    })

    await fireEvent.click(screen.getByRole("button", { name: "Back" }))
    for (const option of document.querySelectorAll<HTMLButtonElement>(
      ".share-options button"
    )) {
      expect(option).not.toBeDisabled()
    }
  })

  it("shows an inline error and keeps access options interactive when sharing fails", async () => {
    const { DittoBackendError } = await import("@/types/errors")
    mocks.publishShare.mockRejectedValueOnce(
      new DittoBackendError({
        status: 500,
        message: "failed to publish artifact share",
      })
    )
    renderPreview()

    await fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await fireEvent.click(screen.getByRole("button", { name: /^Public/ }))

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeVisible()
    })
    for (const option of document.querySelectorAll<HTMLButtonElement>(
      ".share-options button"
    )) {
      expect(option).not.toBeDisabled()
    }
  })

  it("shows the real error instead of the handle prompt on unrelated 403 while profile is pending", async () => {
    const { DittoBackendError } = await import("@/types/errors")
    mocks.userProfile = { data: undefined }
    mocks.publishShare.mockRejectedValueOnce(
      new DittoBackendError({
        status: 403,
        message: "share owner is unavailable",
      })
    )
    renderPreview()

    await fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await fireEvent.click(screen.getByRole("button", { name: /^Public/ }))

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeVisible()
    })
    expect(screen.queryByText("Claim your Ditto handle")).toBeNull()
  })

  it("resets specific-friend sharing when the preview switches to another artifact", async () => {
    const secondArtifact = {
      ...artifact,
      id: "artifact-2",
      path: "notes/other.md",
      title: "Other note",
      revision: 1,
    } as AgentArtifact
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(read)
    const [currentTarget, setCurrentTarget] = createSignal({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
    })
    const [shareState, setShareState] = createSignal<unknown>({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      shareId: "share-a",
      published: true,
      visibility: "shared",
      publicUrl: "https://share.example.test/s/share-a",
    })
    const shareDescriptor = Object.getOwnPropertyDescriptor(mocks.share, "data")
    Object.defineProperty(mocks.share, "data", {
      configurable: true,
      get: () => shareState(),
    })

    try {
      render(() => (
        <FilePreview target={currentTarget()} onBack={vi.fn()} focusDocument />
      ))

      await fireEvent.click(screen.getByRole("button", { name: "Share" }))
      await fireEvent.click(
        screen.getByRole("button", { name: /^Specific people/ })
      )
      expect(
        screen.getByText("Only the friends you select can open this file.")
      ).toBeVisible()

      setRead({
        data: { artifact: secondArtifact, content: "# Other", revision: 1 },
        isPending: false,
        isLoading: false,
        isError: false,
      })
      setShareState({
        artifactId: secondArtifact.id,
        agentId: secondArtifact.agentId,
        shareId: "",
        published: false,
        visibility: "",
        publicUrl: "",
      })
      setCurrentTarget({
        artifactId: secondArtifact.id,
        agentId: secondArtifact.agentId,
        artifact: secondArtifact,
      })
      flush()

      await waitFor(() => {
        expect(
          screen.queryByText("Only the friends you select can open this file.")
        ).toBeNull()
      })
      expect(screen.getByRole("button", { name: /^Private/ })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    } finally {
      if (shareDescriptor) {
        Object.defineProperty(mocks.share, "data", shareDescriptor)
      }
    }
  })

  it("ignores stale share mutation completions and rejections after switching artifacts", async () => {
    const { DittoBackendError } = await import("@/types/errors")
    const secondArtifact = {
      ...artifact,
      id: "artifact-2",
      path: "notes/other.md",
      title: "Other note",
      revision: 1,
    } as AgentArtifact

    let resolvePublish: ((value: unknown) => void) | undefined
    let rejectPublish: ((reason?: unknown) => void) | undefined

    for (const outcome of ["resolve", "reject"] as const) {
      const [read, setRead] = createSignal(mocks.read)
      mocks.readAccessor.mockImplementation(read)
      mocks.publishShare.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            resolvePublish = resolve
            rejectPublish = reject
          })
      )
      const [currentTarget, setCurrentTarget] = createSignal({
        artifactId: artifact.id,
        agentId: artifact.agentId,
        artifact,
      })

      render(() => (
        <FilePreview target={currentTarget()} onBack={vi.fn()} focusDocument />
      ))

      await fireEvent.click(screen.getByRole("button", { name: "Share" }))
      await fireEvent.click(
        screen.getByRole("button", { name: /^Specific people/ })
      )

      setRead({
        data: { artifact: secondArtifact, content: "# Other", revision: 1 },
        isPending: false,
        isLoading: false,
        isError: false,
      })
      setCurrentTarget({
        artifactId: secondArtifact.id,
        agentId: secondArtifact.agentId,
        artifact: secondArtifact,
      })
      flush()

      if (outcome === "resolve") {
        resolvePublish?.({
          artifactId: artifact.id,
          agentId: artifact.agentId,
          shareId: "share-a",
          published: true,
          visibility: "shared",
          publicUrl: "https://share.example.test/s/share-a",
        })
      } else {
        rejectPublish?.(
          new DittoBackendError({
            status: 403,
            message: "username required for public sharing",
            code: "handle_required",
            action: "update_settings",
          })
        )
      }
      await Promise.resolve()
      await Promise.resolve()

      expect(screen.queryByRole("alert")).toBeNull()
      expect(screen.queryByText("Claim your Ditto handle")).toBeNull()
      expect(
        screen.queryByText("Only the friends you select can open this file.")
      ).toBeNull()
      for (const option of document.querySelectorAll<HTMLButtonElement>(
        ".share-options button"
      )) {
        expect(option).not.toBeDisabled()
      }

      cleanup()
    }
  })

  it("hides Friends visibility on company graphs", async () => {
    mocks.activeGraphAccessor.mockReturnValue({
      ready: true,
      kgID: "app_co_user-1",
      companyID: "company-1",
      companySlug: "acme",
    })
    renderPreview()

    await fireEvent.click(screen.getByRole("button", { name: "Share" }))
    expect(screen.queryByRole("button", { name: /^Friends/ })).toBeNull()
    expect(screen.getByRole("button", { name: /^Private/ })).toBeVisible()
    expect(
      screen.getByRole("button", { name: /^Specific people/ })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: /^Public/ })).toBeVisible()
  })

  it("exposes desktop fullscreen toggle, Open in Library, and layered Escape for embedded chat previews", async () => {
    const originalMatchMedia = window.matchMedia
    onTestFinished(() => {
      window.matchMedia = originalMatchMedia
    })
    window.matchMedia = vi.fn((query) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    const onBack = vi.fn()
    const onFullscreenChange = vi.fn()
    const onOpenInLibrary = vi.fn()

    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={onBack}
        backLabel="Close file preview"
        dismissStyle="close"
        onFullscreenChange={onFullscreenChange}
        onOpenInLibrary={onOpenInLibrary}
      />
    ))

    const toggle = screen.getByRole("button", { name: "View full screen" })
    expect(toggle).not.toHaveClass("preview-document-secondary")
    expect(toggle).toHaveAttribute("aria-pressed", "false")

    await fireEvent.click(toggle)
    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true)
    expect(
      screen.getByRole("button", { name: "Exit full screen" })
    ).not.toHaveClass("preview-document-secondary")

    // Opening More menu inside fullscreen: Escape closes ONLY the menu.
    await fireEvent.click(
      screen.getByRole("button", { name: /^More file actions/ })
    )
    expect(
      screen.getByRole("menuitem", { name: "Exit full screen" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Open in Library" })
    ).toBeInTheDocument()
    await fireEvent.keyDown(
      screen.getByRole("menu", { name: "File actions" }),
      { key: "Escape" }
    )
    expect(screen.queryByRole("menu", { name: "File actions" })).toBeNull()
    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()

    // Escape now exits fullscreen without closing the preview.
    await fireEvent.keyDown(window, { key: "Escape" })
    expect(document.querySelector(".file-preview.is-fullscreen")).toBeNull()
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false)
    expect(onBack).not.toHaveBeenCalled()

    // Open in Library fires the handoff callback.
    await fireEvent.click(
      screen.getByRole("button", { name: /^More file actions/ })
    )
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "Open in Library" })
    )
    expect(onOpenInLibrary).toHaveBeenCalledOnce()
  })

  it("preserves fullscreen mode across artifact metadata updates such as rename", async () => {
    const originalMatchMedia = window.matchMedia
    onTestFinished(() => {
      window.matchMedia = originalMatchMedia
    })
    window.matchMedia = vi.fn((query) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    const [read, setRead] = createSignal(mocks.read)
    mocks.readAccessor.mockImplementation(() => read())
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "View full screen" })
    )
    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()

    setRead({
      ...mocks.read,
      data: {
        ...mocks.read.data!,
        artifact: {
          ...artifact,
          title: "Renamed brief",
          path: "docs/Renamed brief.md",
          revision: 4,
        },
        revision: 4,
      },
    })
    flush()

    expect(document.querySelector(".file-preview.is-fullscreen")).not.toBeNull()
  })

  it("restores focus inside the preview after dismissing Delete confirmation", async () => {
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    const more = screen.getByRole("button", { name: /^More file actions/ })
    await fireEvent.click(more)
    await fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
    await fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(document.activeElement).toBe(more))
  })

  it("shows a failed delete inside the open confirmation and clears it on reopen", async () => {
    mocks.remove.mockRejectedValueOnce(new Error("offline"))
    const onBack = vi.fn()
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={onBack}
        backLabel="Close file preview"
      />
    ))

    const openDelete = async () => {
      await fireEvent.click(
        screen.getByRole("button", { name: /^More file actions/ })
      )
      await fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      return screen.findByRole("dialog", { name: "Delete this file?" })
    }

    const dialog = await openDelete()
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete" })
    )
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "Failed to delete file"
    )
    expect(onBack).not.toHaveBeenCalled()

    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" })
    )
    const reopened = await openDelete()
    expect(within(reopened).queryByRole("alert")).toBeNull()
  })

  it("moves focus into Share popover and consumes Escape even when focus leaves the popover", async () => {
    const outerEscape = vi.fn()
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") outerEscape(event)
    }
    document.addEventListener("keydown", onDocumentKeyDown)
    try {
      render(() => (
        <FilePreview
          target={{
            artifactId: artifact.id,
            agentId: artifact.agentId,
            artifact,
          }}
          onBack={vi.fn()}
          backLabel="Close file preview"
        />
      ))

      const more = screen.getByRole("button", { name: /^More file actions/ })
      await fireEvent.click(more)
      await fireEvent.click(screen.getByRole("menuitem", { name: "Share" }))

      const popover = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(".share-popover")
        expect(el).not.toBeNull()
        return el!
      })
      await waitFor(() =>
        expect(popover.contains(document.activeElement)).toBe(true)
      )

      // Tabbing past the last control inside Share cycles cleanly inside the popover.
      const buttons = Array.from(
        popover.querySelectorAll<HTMLElement>("button:not(:disabled)")
      )
      expect(buttons.length).toBeGreaterThan(1)
      buttons[buttons.length - 1]!.focus()
      await fireEvent.keyDown(buttons[buttons.length - 1]!, { key: "Tab" })
      expect(document.activeElement).toBe(buttons[0])
      expect(document.querySelector(".share-popover")).not.toBeNull()

      // Move focus outside the Share popover (e.g., back to header button), then press Escape.
      more.focus()
      await fireEvent.keyDown(more, { key: "Escape" })
      await waitFor(() =>
        expect(document.querySelector(".share-popover")).toBeNull()
      )
      expect(outerEscape).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener("keydown", onDocumentKeyDown)
    }
  })

  it("restores focus to the title button after committing a rename with Enter", async () => {
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: /^More file actions/ })
    )
    await fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
    const input = await screen.findByRole("textbox", { name: "File name" })
    await fireEvent.input(input, { target: { value: "docs/renamed.md" } })
    await fireEvent.keyDown(input, { key: "Enter" })

    await waitFor(() => {
      const titleBtn = document.querySelector<HTMLElement>(".preview-title")
      expect(titleBtn).not.toBeNull()
      expect(document.activeElement).toBe(titleBtn)
    })
  })

  it("selects only the filename stem and preserves folder and extension for plain renames", async () => {
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: /^More file actions/ })
    )
    await fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
    const input = (await screen.findByRole("textbox", {
      name: "File name",
    })) as HTMLInputElement
    expect(input.value).toBe("Project brief")
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe("Project brief".length)

    await fireEvent.input(input, { target: { value: "Memo QA title" } })
    await fireEvent.keyDown(input, { key: "Enter" })

    expect(mocks.rename).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "docs/Memo QA title.md",
        title: "Memo QA title",
      })
    )
  })

  it("preserves extension for dotted rename stems, honors explicit extensions, and rejects empty names", async () => {
    render(() => (
      <FilePreview
        target={{
          artifactId: artifact.id,
          agentId: artifact.agentId,
          artifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    const renameWith = async (value: string) => {
      await fireEvent.click(
        screen.getByRole("button", { name: /^More file actions/ })
      )
      await fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
      const input = (await screen.findByRole("textbox", {
        name: "File name",
      })) as HTMLInputElement
      await fireEvent.input(input, { target: { value } })
      await fireEvent.keyDown(input, { key: "Enter" })
    }

    await renameWith("  ")
    expect(mocks.rename).not.toHaveBeenCalled()

    await renameWith("v1.2 notes")
    expect(mocks.rename).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: "docs/v1.2 notes.md",
        title: "v1.2 notes",
      })
    )

    await renameWith("v1.2")
    expect(mocks.rename).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: "docs/v1.2.md",
        title: "v1.2",
      })
    )

    await renameWith("v1.2.txt")
    expect(mocks.rename).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: "docs/v1.2.txt",
        title: "v1.2.txt",
      })
    )
  })

  it("remounts PdfPreview when switching between URL-less PDF artifacts", async () => {
    mocks.pdfMounts = 0
    mocks.lastPdfProps = null
    const firstPdf = {
      ...artifact,
      id: "pdf-1",
      title: "First report.pdf",
      path: "reports/first.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      editable: false,
      content: "",
    } as AgentArtifact
    const secondPdf = {
      ...firstPdf,
      id: "pdf-2",
      title: "Second report.pdf",
      path: "reports/second.pdf",
    } as AgentArtifact

    const [current, setCurrent] = createSignal(firstPdf)
    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: current(), content: "" },
      isPending: false,
      isLoading: false,
      isError: false,
    }))

    render(() => (
      <FilePreview
        target={{
          artifactId: current().id,
          agentId: current().agentId,
          artifact: current(),
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    const firstEl = await screen.findByTestId("pdf-preview-mock")
    expect(firstEl.getAttribute("data-mount")).toBe("1")
    expect(firstEl.getAttribute("data-filename")).toBe("First report.pdf")

    setCurrent(secondPdf)
    flush()

    await waitFor(() => {
      const nextEl = screen.getByTestId("pdf-preview-mock")
      expect(nextEl.getAttribute("data-mount")).toBe("2")
      expect(nextEl.getAttribute("data-filename")).toBe("Second report.pdf")
    })
  })

  it("keeps durable fileURL for non-PDF video previews while preferring signed URL for PDFs", async () => {
    mocks.pdfMounts = 0
    mocks.lastPdfProps = null
    const durableVideoURL = "https://s3.hippius.com/ditto/u1/clips/demo.mp4"
    const signedVideoURL = `${durableVideoURL}?X-Amz-Signature=signed`
    const videoArtifact = {
      ...artifact,
      id: "video-1",
      title: "Demo clip",
      path: "clips/demo.mp4",
      originalFilename: "demo.mp4",
      artifactType: "attachment",
      fileType: "mp4",
      contentType: "video/mp4",
      fileURL: durableVideoURL,
      downloadURL: signedVideoURL,
      editable: false,
      content: "",
    } as AgentArtifact

    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: videoArtifact, content: "" },
      isPending: false,
      isLoading: false,
      isError: false,
    }))

    render(() => (
      <FilePreview
        target={{
          artifactId: videoArtifact.id,
          agentId: videoArtifact.agentId,
          artifact: videoArtifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    const video = await screen.findByLabelText("Demo clip")
    expect(video.getAttribute("src")).toBe(durableVideoURL)

    cleanup()

    const durablePdfURL = "https://s3.hippius.com/ditto/u1/reports/brief.pdf"
    const signedPdfURL = `${durablePdfURL}?X-Amz-Signature=signed`
    const pdfArtifact = {
      ...artifact,
      id: "pdf-signed-1",
      title: "Signed brief.pdf",
      path: "reports/brief.pdf",
      originalFilename: "brief.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      fileURL: durablePdfURL,
      downloadURL: signedPdfURL,
      editable: false,
      content: "",
    } as AgentArtifact

    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: pdfArtifact, content: "" },
      isPending: false,
      isLoading: false,
      isError: false,
    }))

    render(() => (
      <FilePreview
        target={{
          artifactId: pdfArtifact.id,
          agentId: pdfArtifact.agentId,
          artifact: pdfArtifact,
        }}
        onBack={vi.fn()}
        backLabel="Close file preview"
      />
    ))

    const pdfEl = await screen.findByTestId("pdf-preview-mock")
    expect(pdfEl.getAttribute("data-url")).toBe(signedPdfURL)
  })

  it.each(["escape", "close-button"] as const)(
    "closes a focused Library PDF preview via %s and restores focus to the triggering file row (DITTO-3835)",
    async (method) => {
      const pdfArtifact = {
        ...artifact,
        id: "pdf-focus-1",
        title: "qa1621.pdf",
        path: "qa1621.pdf",
        originalFilename: "qa1621.pdf",
        artifactType: "attachment",
        fileType: "pdf",
        contentType: "application/pdf",
        fileURL: "https://example.com/qa1621.pdf",
        downloadURL: "https://example.com/qa1621.pdf",
        editable: false,
        content: "",
      } as AgentArtifact

      mocks.readAccessor.mockImplementation(() => ({
        data: { artifact: pdfArtifact, content: "" },
        isPending: false,
        isLoading: false,
        isError: false,
      }))

      const [previewOpen, setPreviewOpen] = createSignal(false)
      const layoutKey = `ditto:${JSON.stringify([pdfArtifact.agentId, pdfArtifact.id])}`
      render(() => (
        <section class="files-surface">
          <ul>
            <li data-layout-key={layoutKey}>
              <button
                type="button"
                class="library-row-main"
                onClick={() => setPreviewOpen(true)}
              >
                Open qa1621.pdf
              </button>
            </li>
          </ul>
          <Show when={previewOpen()}>
            <FilePreview
              focusDocument
              target={{
                artifactId: pdfArtifact.id,
                agentId: pdfArtifact.agentId,
                artifact: pdfArtifact,
              }}
              onBack={() => setPreviewOpen(false)}
              backLabel="Close file preview"
            />
          </Show>
        </section>
      ))

      const trigger = screen.getByRole("button", { name: "Open qa1621.pdf" })
      Object.defineProperty(trigger, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          width: 240,
          height: 44,
          top: 10,
          left: 10,
          right: 250,
          bottom: 54,
          x: 10,
          y: 10,
          toJSON: () => ({}),
        }),
      })
      trigger.focus()
      expect(trigger).toHaveFocus()

      fireEvent.click(trigger)
      flush()
      await screen.findByTestId("pdf-preview-mock")

      if (method === "escape") {
        fireEvent.keyDown(window, { key: "Escape" })
      } else {
        fireEvent.click(
          screen.getByRole("button", { name: "Close file preview" })
        )
      }
      flush()
      await Promise.resolve()

      expect(screen.queryByTestId("pdf-preview-mock")).toBeNull()
      expect(document.activeElement).toBe(trigger)
    }
  )

  it("falls back to the serialized fileIdentity layout-key row when focus was not on a row on open (DITTO-3835)", async () => {
    const pdfArtifact = {
      ...artifact,
      id: "pdf-focus-2",
      title: "direct-route.pdf",
      path: "direct-route.pdf",
      originalFilename: "direct-route.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      fileURL: "https://example.com/direct-route.pdf",
      downloadURL: "https://example.com/direct-route.pdf",
      editable: false,
      content: "",
    } as AgentArtifact

    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: pdfArtifact, content: "" },
      isPending: false,
      isLoading: false,
      isError: false,
    }))

    const [previewOpen, setPreviewOpen] = createSignal(true)
    const layoutKey = `ditto:${JSON.stringify([pdfArtifact.agentId, pdfArtifact.id])}`
    render(() => (
      <section class="files-surface">
        <button type="button">Filter files</button>
        <ul>
          <li data-layout-key={layoutKey}>
            <button type="button" class="library-row-main">
              Open direct-route.pdf
            </button>
          </li>
        </ul>
        <Show when={previewOpen()}>
          <FilePreview
            focusDocument
            target={{
              artifactId: pdfArtifact.id,
              agentId: pdfArtifact.agentId,
              artifact: pdfArtifact,
            }}
            onBack={() => setPreviewOpen(false)}
            backLabel="Close file preview"
          />
        </Show>
      </section>
    ))

    const filterBtn = screen.getByRole("button", { name: "Filter files" })
    const rowBtn = screen.getByRole("button", { name: "Open direct-route.pdf" })
    for (const el of [filterBtn, rowBtn]) {
      Object.defineProperty(el, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          width: 240,
          height: 44,
          top: 10,
          left: 10,
          right: 250,
          bottom: 54,
          x: 10,
          y: 10,
          toJSON: () => ({}),
        }),
      })
    }

    await screen.findByTestId("pdf-preview-mock")
    fireEvent.keyDown(window, { key: "Escape" })
    flush()
    await Promise.resolve()

    expect(screen.queryByTestId("pdf-preview-mock")).toBeNull()
    expect(document.activeElement).toBe(rowBtn)
  })

  it.each([
    { kind: "pdf", method: "escape" },
    { kind: "pdf", method: "close-button" },
    { kind: "markdown", method: "escape" },
    { kind: "markdown", method: "close-button" },
  ] as const)(
    "restores focus to the triggering Library row when closing a $kind preview via $method from a narrowed <Show> target with wide-screen hidden workspace (DITTO-3835)",
    async ({ kind, method }) => {
      const targetArtifact: AgentArtifact =
        kind === "pdf"
          ? ({
              ...artifact,
              id: "pdf-narrowed-1",
              agentId: "main",
              title: "qa1621.pdf",
              path: "qa1621.pdf",
              originalFilename: "qa1621.pdf",
              artifactType: "attachment",
              fileType: "pdf",
              contentType: "application/pdf",
              fileURL: "https://example.com/qa1621.pdf",
              downloadURL: "https://example.com/qa1621.pdf",
              editable: false,
              content: "",
            } as AgentArtifact)
          : ({
              ...artifact,
              id: "md-narrowed-1",
              agentId: "main",
              title: "note1220.md",
              path: "note1220.md",
              originalFilename: "note1220.md",
              artifactType: "document",
              fileType: "md",
              contentType: "text/markdown",
              editable: true,
              content: "# Note 1220\n\nBody copy.",
            } as AgentArtifact)

      mocks.readAccessor.mockImplementation(() => ({
        data: {
          artifact: targetArtifact,
          content: targetArtifact.content ?? "",
          revision: 1,
        },
        isPending: false,
        isLoading: false,
        isError: false,
      }))

      const [previewTarget, setPreviewTarget] =
        createSignal<FilePreviewTarget | null>(null)
      const [previewMounted, setPreviewMounted] = createSignal(false)
      const layoutKey = `ditto:${JSON.stringify([targetArtifact.agentId, targetArtifact.id])}`
      const openPreview = () => {
        rememberFilePreviewReturnFocusOrigin({ requireFilesSurface: true })
        setPreviewTarget({
          artifactId: targetArtifact.id,
          agentId: targetArtifact.agentId,
          artifact: targetArtifact,
        })
      }
      const closePreview = () => {
        setPreviewMounted(false)
        setPreviewTarget(null)
      }

      render(() => (
        <section class="files-surface">
          <div
            class="files-workspace"
            style={{ display: previewTarget() ? "none" : "flex" }}
          >
            <ul>
              <li data-layout-key={layoutKey}>
                <button
                  type="button"
                  class="library-row-main"
                  onClick={openPreview}
                >
                  Open {targetArtifact.title}
                </button>
              </li>
            </ul>
          </div>
          <Show when={previewMounted() && previewTarget()}>
            {(target) => (
              <aside class="files-document-pane" aria-label="Selected file">
                <FilePreview
                  focusDocument
                  target={target()}
                  onBack={closePreview}
                  backLabel="Close file preview"
                  backText="Suggested"
                />
              </aside>
            )}
          </Show>
        </section>
      ))

      const trigger = screen.getByRole("button", {
        name: `Open ${targetArtifact.title}`,
      })
      trigger.focus()
      expect(trigger).toHaveFocus()

      // Simulate wide-screen CSS hiding `.files-workspace` (`display: none`)
      // and a lazy-loaded FilePreview chunk mounting after Chrome already
      // dropped focus to `document.body`.
      fireEvent.click(trigger)
      flush()
      trigger.blur()
      expect(document.activeElement).toBe(document.body)

      setPreviewMounted(true)
      flush()
      if (kind === "pdf") {
        await screen.findByTestId("pdf-preview-mock")
      } else {
        await screen.findByRole("button", { name: "Close file preview" })
      }

      if (method === "escape") {
        fireEvent.keyDown(window, { key: "Escape" })
      } else {
        const closeBtn = screen.getByRole("button", {
          name: "Close file preview",
        })
        closeBtn.focus()
        fireEvent.click(closeBtn)
      }
      flush()
      await Promise.resolve()

      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: "Close file preview" })
        ).toBeNull()
        expect(document.activeElement).toBe(trigger)
      })
    }
  )

  it("does not steal focus when closing a preview via an external navigation button (DITTO-3835)", async () => {
    const mdArtifact = {
      ...artifact,
      id: "md-external-1",
      agentId: "main",
      title: "note1220.md",
      path: "note1220.md",
      originalFilename: "note1220.md",
      artifactType: "document",
      fileType: "md",
      contentType: "text/markdown",
      editable: true,
      content: "# Note 1220",
    } as AgentArtifact

    mocks.readAccessor.mockImplementation(() => ({
      data: { artifact: mdArtifact, content: mdArtifact.content, revision: 1 },
      isPending: false,
      isLoading: false,
      isError: false,
    }))

    const [previewTarget, setPreviewTarget] =
      createSignal<FilePreviewTarget | null>(null)
    const layoutKey = `ditto:${JSON.stringify([mdArtifact.agentId, mdArtifact.id])}`

    render(() => (
      <div>
        <nav>
          <button
            type="button"
            onClick={() => {
              setPreviewTarget(null)
            }}
          >
            Go to Chat
          </button>
        </nav>
        <section class="files-surface">
          <ul>
            <li data-layout-key={layoutKey}>
              <button
                type="button"
                class="library-row-main"
                onClick={() => {
                  rememberFilePreviewReturnFocusOrigin({
                    requireFilesSurface: true,
                  })
                  setPreviewTarget({
                    artifactId: mdArtifact.id,
                    agentId: mdArtifact.agentId,
                    artifact: mdArtifact,
                  })
                }}
              >
                Open note1220.md
              </button>
            </li>
          </ul>
          <Show when={previewTarget()}>
            {(target) => (
              <aside class="files-document-pane" aria-label="Selected file">
                <FilePreview
                  focusDocument
                  target={target()}
                  onBack={() => setPreviewTarget(null)}
                  backLabel="Close file preview"
                />
              </aside>
            )}
          </Show>
        </section>
      </div>
    ))

    const rowBtn = screen.getByRole("button", { name: "Open note1220.md" })
    const navBtn = screen.getByRole("button", { name: "Go to Chat" })
    rowBtn.focus()
    fireEvent.click(rowBtn)
    flush()
    await screen.findByRole("button", { name: "Close file preview" })

    navBtn.focus()
    fireEvent.click(navBtn)
    flush()
    await Promise.resolve()

    expect(
      screen.queryByRole("button", { name: "Close file preview" })
    ).toBeNull()
    expect(document.activeElement).toBe(navBtn)
  })
})
