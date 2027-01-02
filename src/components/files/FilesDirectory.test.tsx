import { Buffer } from "node:buffer"
import { readFileSync } from "node:fs"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createMemo, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type LibraryItem, LibraryItemSchema } from "@/api/library"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  getNotification,
  runNotificationAction,
} from "@/components/notifications/notificationList"
import {
  readRecentFiles,
  RECENT_FILES_LIMIT,
  recordRecentFile,
} from "@/lib/recentFiles"
import { toast } from "@/lib/toast"
import { DittoBackendError } from "@/types/errors"
import { DittoHTTPError } from "@/types/errors"
import { FilesDirectoryProvider, useFilesDirectory } from "./FilesDirectory"
import {
  filePreviewRequest,
  persistFileSelection,
  readFileSelection,
  requestFilePreview,
  resetFilePreviewRequests,
} from "@/lib/filePreview"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import {
  clearRequestedFilesNavigation,
  filesRouteState,
  requestFiles,
  setFilesRouteState,
} from "@/hooks/useHomeScreen"
import FileDirectoryList, { artifactIcon } from "./FileDirectoryList"
import { FilesSidebarDirectory } from "./FilesSurface"
import Library from "./Library"
import { artifactLibraryType } from "./libraryModel"
import type { ProjectSummary } from "./filesState"

const artifact = {
  id: "artifact-1",
  agentId: "agent-9",
  title: "Project brief",
  path: "Project brief.md",
  artifactType: "document",
  fileType: "md",
  contentType: "text/markdown",
  userId: "user-1",
  sourcePairID: "pair-1",
  sizeBytes: 20,
  createdAt: "2026-07-26T12:00:00Z",
  updatedAt: "2026-07-26T12:00:00Z",
} as AgentArtifact

const otherArtifact = {
  ...artifact,
  id: "artifact-2",
  agentId: "main",
  title: "Meeting notes",
  path: "Meeting notes.md",
  artifactType: "attachment",
  originalFilename: "Meeting notes.md",
  sourcePairID: "",
  sizeBytes: 50,
  createdAt: "2026-07-25T12:00:00Z",
  updatedAt: "2026-07-25T12:00:00Z",
} as AgentArtifact

const sharedArtifact = {
  ...artifact,
  id: "artifact-3",
  userId: "user-2",
  agentId: "main",
  title: "Shared roadmap",
  path: "Shared roadmap.md",
  sourcePairID: "pair-3",
  sizeBytes: 100,
  createdAt: "2026-07-24T12:00:00Z",
  updatedAt: "2026-07-24T12:00:00Z",
} as AgentArtifact

const mocks = vi.hoisted(() => ({
  sessionsEmpty: false,
  agentMetadata: [] as { id: string; mainThreadId: string; name: string }[],
  fileError: vi.fn(),
  createArtifact: vi.fn(),
  openFiles: vi.fn(),
  openImage: vi.fn(),
  storageStatus: {
    configured: false,
    enabled: false,
    credentialState: "ready",
  } as Record<string, unknown>,
  useArtifacts: vi.fn(),
  useProjects: vi.fn(),
  projectsError: false,
  artifactsError: false,
  libraryError: false,
  driveItems: [] as LibraryItem[],
  /** Drive is a source, even with no items in it. */
  driveConnected: false,
  hideDriveItem: vi.fn(),
  docxEnabled: true,
  appDomainsEnabled: true,
  encodeDocx: vi.fn(async (_file: File, _signal?: AbortSignal) => "UEsDBBQ="),
  refetchLibrary: vi.fn(),
  refetchArtifacts: vi.fn(),
  refetchProjects: vi.fn(),
  redeployApp: vi.fn(),
  copyPublishedLink: vi.fn(async () => false),
  openApp: vi.fn(),
  copyLink: vi.fn(),
  projectRows: [] as ProjectSummary[],
  loadProject: vi.fn(),
  scope: (): {
    uid: string | undefined
    kgID: string | undefined
    surface: string
  } => ({ uid: "user-1", kgID: "", surface: "files" }),
  /**
   * A keyset feed the test drives page by page, because that IS the bug: the
   * agent and source filters are applied to loaded rows, so a filter that only
   * ever sees page one answers for page one.
   */
  feed: {
    loaded: [] as Array<{ items: unknown[] }>,
    remaining: [] as Array<{ items: unknown[] }>,
    fetches: 0,
    failAt: 0,
    reading: false,
    // Set by the test file once Solid is imported; the mock factory cannot
    // import it itself.
    revision: (() => 0) as () => number,
    bump: (() => {}) as () => void,
  },
  /** The SERVER's agent roster, as useThreads exposes it. */
  sidebarAgents: [] as unknown[],
  /** A Promise stands for names that are still being read. */
  ownerAgents: [] as unknown[] | Promise<unknown[]>,
  chatAgents: [] as unknown[],
}))

// Drive items come from their own query. By default, model a backend
// without the Library API unless the test supplies Drive items.
vi.mock("@/hooks/useLibraryItems", () => ({
  useLibraryItems: () => ({
    items: () => {
      mocks.feed.revision()
      return mocks.driveItems
    },
    sources: () => [],
    available: () => mocks.driveConnected || mocks.driveItems.length > 0,
    isError: () => {
      mocks.feed.revision()
      return mocks.libraryError
    },
    refetch: mocks.refetchLibrary,
    driveSource: () =>
      mocks.driveConnected || mocks.driveItems.length
        ? { enabled: true, itemCount: mocks.driveItems.length }
        : undefined,
    setFavorite: async () => {},
    setHidden: mocks.hideDriveItem,
    setSourceEnabled: async () => {},
  }),
}))

// Without a provider, Plural leaves "{n}" in the text; fill it in so tests can
// read the announced count.
vi.mock("@/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n")>()),
  Plural: (props: { n: number; one: string; other: string }) => (
    <>
      {(props.n === 1 ? props.one : props.other).replace(
        "{n}",
        String(props.n)
      )}
    </>
  ),
}))

// The Library Folders tab reads the graph list for its Memories card.
vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    workspaces: () => [],
    isPending: () => false,
  }),
  workspaceLabel: () => "Personal Space",
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: mocks.openImage }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    get data() {
      return { agents: mocks.chatAgents }
    },
    isSuccess: true,
  }),
  useArtifactOwnerAgents: () => {
    // Like the real query, `data` waits for the read that is in flight.
    const data = createMemo(() => {
      mocks.feed.revision()
      return mocks.ownerAgents
    })
    return {
      get data() {
        return data()
      },
      isSuccess: true,
    }
  },
}))

vi.mock("./filesState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./filesState")>()),
  loadProjectEntrypoint: mocks.loadProject,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarAgents: () => {
      mocks.feed.revision()
      return [...mocks.sidebarAgents, ...mocks.agentMetadata]
    },
    sessions: () =>
      mocks.sessionsEmpty
        ? []
        : [
            {
              id: "agent-9",
              type: "chat",
              title: "Research Agent",
              status: "active",
              createdAt: "2026-07-26T12:00:00Z",
              updatedAt: "2026-07-26T12:00:00Z",
            },
          ],
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openFiles: mocks.openFiles }),
}))

vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  mainSurface: () => mocks.scope().surface,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.scope().uid }) }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
  useFeature: (key: string) => () =>
    key === "app_custom_domains" ? mocks.appDomainsEnabled : mocks.docxEnabled,
}))

vi.mock("@/api/agentJobs", async (original) => ({
  ...(await original<typeof import("@/api/agentJobs")>()),
  redeployAgentApp: mocks.redeployApp,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}))

vi.mock("@/lib/deployedAppUrl", async (original) => ({
  ...(await original<typeof import("@/lib/deployedAppUrl")>()),
  copyPublishedAppLink: mocks.copyPublishedLink,
  openDeployedAppInNewTab: mocks.openApp,
  copyDeployedAppLink: mocks.copyLink,
}))

vi.mock("@/lib/errors/errorInbox", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/errors/errorInbox")>()
  mocks.fileError.mockImplementation(original.fileErrorNotification)
  return { ...original, fileErrorNotification: mocks.fileError }
})
vi.mock("@/lib/docxImport", () => ({
  encodeValidatedDocxFileInWorker: (...args: [File, AbortSignal?]) =>
    mocks.encodeDocx(...args),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.scope().kgID,
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: mocks.scope().kgID ?? "",
    status: "main",
    label: "Main",
    canWrite: true,
    canAdminister: true,
    ready: mocks.scope().kgID !== undefined,
  }),
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    get data() {
      return mocks.storageStatus
    },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  // The Files surface now reads ONE cross-agent feed instead of fanning out a
  // request per agent, so these are the cross-agent hooks.
  useBookmarkedMessages: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    data: { pages: [] },
  }),
  useDeleteAgentArtifact: () => ({ mutate: vi.fn() }),
  useRecentArtifactsInfinite: (...args: unknown[]) => {
    mocks.useArtifacts(...args)
    return {
      get data() {
        mocks.feed.revision()
        return { pages: mocks.feed.loaded }
      },
      get hasNextPage() {
        mocks.feed.revision()
        return mocks.feed.remaining.length > 0
      },
      get isFetchingNextPage() {
        mocks.feed.revision()
        return false
      },
      get isFetching() {
        mocks.feed.revision()
        return mocks.feed.reading
      },
      get isStale() {
        mocks.feed.revision()
        return mocks.feed.reading
      },
      fetchNextPage: () => {
        if (!mocks.feed.remaining.length) return
        mocks.feed.fetches += 1
        if (mocks.feed.fetches === mocks.feed.failAt) {
          mocks.artifactsError = true
          mocks.feed.bump()
          return
        }
        const next = mocks.feed.remaining.shift()!
        mocks.feed.loaded = [...mocks.feed.loaded, next]
        mocks.feed.bump()
      },
      refetch: mocks.refetchArtifacts,
      get isError() {
        mocks.feed.revision()
        return mocks.artifactsError
      },
      isLoading: false,
      isPending: false,
      isSuccess: true,
    }
  },
  useRecentProjects: (...args: unknown[]) => {
    mocks.useProjects(...args)
    return {
      data: mocks.projectRows,
      refetch: mocks.refetchProjects,
      isError: mocks.projectsError,
      isLoading: false,
      isPending: false,
      isSuccess: true,
    }
  },
  useCreateAgentArtifact: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.createArtifact,
  }),
  useUploadSpaceAudioArtifact: () => ({
    isPending: false,
    isSuccess: true,
    mutate: vi.fn(),
  }),
}))

// The mock factory is hoisted above every import, so Solid is handed to it
// here instead. Bumping this signal is what makes a fetched page reactive.
const [feedRevision, setFeedRevision] = createSignal(0)
mocks.feed.revision = feedRevision
mocks.feed.bump = () => setFeedRevision((value) => value + 1)

const telegramAgent = {
  id: "external:telegram-1",
  kind: "connector",
  name: "Telegram",
  status: "active",
  metadata: { provider: "telegram" },
}
const telegramSibling = { ...telegramAgent, id: "external:telegram-2" }
const financialAdviceAgent = {
  id: "agent-financial-advice",
  kind: "chat",
  name: "Financial Advice",
  status: "active",
  metadata: {},
}

/** A Telegram file old enough to sit on page TWO of the feed. */
const telegramArtifact = {
  ...artifact,
  id: "artifact-telegram",
  agentId: "external:telegram-2",
  title: "Launch brief from Telegram",
  path: "telegram/launch-brief.md",
  createdAt: "2026-01-02T12:00:00Z",
  updatedAt: "2026-01-02T12:00:00Z",
} as AgentArtifact

const legacyTaxApp = {
  ...artifact,
  id: "artifact-tax-app",
  agentId: "agent-financial-advice",
  title: "freelancer-tax-calc.html",
  path: "apps/freelancer-tax-calc.html",
  artifactType: "html",
  fileType: "html",
  contentType: "text/html",
  metadata: {},
} as AgentArtifact

function DirectoryHarness() {
  const directory = useFilesDirectory()
  return (
    <div>
      <span data-testid="view">{directory.view()}</span>
      <span data-testid="category">{directory.category()}</span>
      <span data-testid="query">{directory.query()}</span>
      <span data-testid="preview-target">
        {directory.previewTarget()
          ? `${directory.previewTarget()?.artifactId}/${directory.previewTarget()?.agentId}`
          : "none"}
      </span>
      <span data-testid="preview-placement">
        {directory.previewTarget()?.inChatDetails ? "chat details" : "library"}
      </span>
      <span data-testid="storage-detail">{directory.storageDetail()}</span>
      <span data-testid="storage-status">{directory.storageStatus()}</span>
      <span data-testid="agent-filter-label">
        {directory.agentFilterLabel()}
      </span>
      <span data-testid="agent-options">
        {directory
          .agentOptions()
          .map((option) => option.label)
          .join(",")}
      </span>
      <span data-testid="telegram-folder-label">
        {/* Optional so this harness still renders against a build without it,
            and the red below is a wrong ANSWER rather than a TypeError. */}
        {directory.agentDisplayName?.("external:telegram-2") ?? ""}
      </span>
      <span data-testid="matches">
        {directory
          .artifacts()
          .map((item) => item.title)
          .join(",")}
      </span>
      <button type="button" onClick={() => directory.openArtifact(artifact)}>
        Open artifact
      </button>
      <button
        type="button"
        onClick={() => directory.openArtifact(otherArtifact)}
      >
        Open second artifact
      </button>
      <button
        type="button"
        onClick={() => directory.openArtifactById("artifact-42", "agent-7")}
      >
        Open by id
      </button>
      <button
        type="button"
        onClick={() => directory.openArtifactById("artifact-43", null)}
      >
        Open by id without agent
      </button>
      <button type="button" onClick={directory.showList}>
        Show list
      </button>
      <button type="button" onClick={() => directory.selectCategory("recents")}>
        Show recents
      </button>
      <button
        type="button"
        onClick={() => directory.selectCategory("projects")}
      >
        Show projects
      </button>
      <button type="button" onClick={() => directory.setQuery("meeting")}>
        Filter
      </button>
      <button type="button" onClick={() => directory.selectAgentFilter(null)}>
        All agents
      </button>
      <button type="button" onClick={() => directory.selectAgentFilter("main")}>
        Main Agent
      </button>
      <button
        type="button"
        onClick={() => directory.selectAgentFilter("agent-9")}
      >
        Research Agent
      </button>
      <button
        type="button"
        onClick={() => directory.selectAgentFilter("connector:telegram")}
      >
        Telegram
      </button>
      <button
        type="button"
        onClick={() => directory.selectSourceFilter("generated")}
      >
        Generated
      </button>
      <button
        type="button"
        onClick={() => directory.selectSourceFilter("shared-with-ditto")}
      >
        Shared with Ditto
      </button>
      <button
        type="button"
        onClick={() => directory.selectSourceFilter("shared-with-me")}
      >
        Shared with me
      </button>
      <button type="button" onClick={() => directory.selectSort("name")}>
        Sort A–Z
      </button>
      <button type="button" onClick={() => directory.selectSort("date")}>
        Sort Date
      </button>
      <button type="button" onClick={() => directory.selectSort("size")}>
        Sort Size
      </button>
    </div>
  )
}

describe("FilesDirectory", () => {
  it.each([
    ["declared", "synthetic.mp4", "video/mp4"],
    ["empty", "synthetic.mp4", ""],
    ["generic", "synthetic.bin", "application/octet-stream"],
  ])(
    "keeps video with %s browser MIME visible using the created artifact",
    async (_label, name, browserType) => {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Probe = () => {
        directory = useFilesDirectory()
        return <div />
      }
      render(() => (
        <FilesDirectoryProvider>
          <Probe />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory("docs")
      const bytes = new Uint8Array(
        readFileSync("src/components/files/testdata/video.mp4")
      )
      expect(bytes).toHaveLength(2254)
      mocks.createArtifact.mockResolvedValueOnce({
        ...artifact,
        artifactType: "attachment",
        path: name,
        title: name,
        originalFilename: name,
        fileType: "mp4",
        contentType: "video/mp4",
        sizeBytes: bytes.length,
      })
      const file = new File([bytes], name, { type: browserType })
      Object.defineProperty(file, "arrayBuffer", {
        value: async () => bytes.buffer,
      })
      await fireEvent.change(
        screen.getByLabelText("Upload files from device"),
        {
          target: { files: [file] },
        }
      )
      await waitFor(() => expect(directory.category()).toBe("all"))
      expect(mocks.createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: "main",
          path: name,
          originalFilename: name,
          artifactType: "attachment",
          fileType: name.split(".").pop(),
          contentType: browserType || "application/octet-stream",
          contentBase64: Buffer.from(bytes).toString("base64"),
        })
      )
    }
  )

  it.each([
    ["notes.txt", "text/plain"],
    ["readme.md", "text/markdown"],
    ["photo.png", "image/png"],
  ])("confirms an upload of %s by its own name", async (name, type) => {
    mocks.createArtifact.mockResolvedValueOnce({ ...artifact, title: name })
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [new File(["example"], name, { type })] },
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(`Uploaded ${name}`)
    )
  })

  it("keeps both files when a name is taken and confirms the name it was saved under", async () => {
    mocks.createArtifact.mockResolvedValueOnce({
      ...artifact,
      title: "notes (2).txt",
    })
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: {
        files: [new File(["two"], "notes.txt", { type: "text/plain" })],
      },
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(
        "Uploaded notes (2).txt"
      )
    )
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ keepBoth: true, suppressErrorToast: true })
    )
  })

  it("reports a failed upload once, by file name and without server text", async () => {
    mocks.createArtifact.mockRejectedValueOnce(
      new DittoBackendError({
        status: 409,
        message: "artifact revision conflict",
        code: "artifact_path_taken",
      })
    )
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: {
        files: [new File(["two"], "notes.txt", { type: "text/plain" })],
      },
    })
    await waitFor(() =>
      expect(mocks.fileError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: "Couldn't upload notes.txt",
          message:
            "A file with this name already exists. Choose another name and try again.",
        }),
        expect.anything()
      )
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("says when a file type isn't supported instead of asking to try again", async () => {
    mocks.createArtifact.mockRejectedValueOnce(
      new DittoBackendError({
        status: 400,
        message: "This file type isn't supported.",
        code: "artifact_type_unsupported",
      })
    )
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: {
        files: [new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" })],
      },
    })
    await waitFor(() =>
      expect(mocks.fileError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: "Couldn't upload logo.svg",
          message:
            "This file type isn't supported. Choose a different type, such as PNG, PDF or TXT.",
          retryable: false,
          reportable: false,
        }),
        expect.anything()
      )
    )
  })

  it("refuses a binary file with a text ending before sending it", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [new File(["a\0b"], "trace.log")] },
    })
    await waitFor(() =>
      expect(mocks.fileError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: "Couldn't upload trace.log",
          message:
            "This file type isn't supported. Choose a different type, such as PNG, PDF or TXT.",
          retryable: false,
        }),
        expect.anything()
      )
    )
    expect(mocks.createArtifact).not.toHaveBeenCalled()
  })

  it("confirms several uploads once and counts only the files that uploaded", async () => {
    mocks.createArtifact
      .mockResolvedValueOnce(artifact)
      .mockRejectedValueOnce(new Error("Upload failed"))
      .mockResolvedValueOnce(artifact)
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: {
        files: ["a.txt", "b.txt", "c.txt"].map(
          (name) => new File(["example"], name, { type: "text/plain" })
        ),
      },
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Uploaded 2 files")
    )
    expect(mocks.fileError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Couldn't upload b.txt" }),
      expect.anything()
    )
  })

  it.each([
    ["notes.txt", "text/plain", "markdown", "notes.txt.md"],
    ["data.json", "application/json", "markdown", "data.json.md"],
    ["conf.yaml", "", "markdown", "conf.yaml.md"],
    ["conf.YML", "application/x-yaml", "markdown", "conf.YML.md"],
    ["Cargo.toml", "", "markdown", "Cargo.toml.md"],
    ["server.log", "application/octet-stream", "markdown", "server.log.md"],
    ["main.go", "", "markdown", "main.go.md"],
    ["index.ts", "video/mp2t", "markdown", "index.ts.md"],
    ["page.htm", "text/html", "html", "page.htm.html"],
    ["unknown-mime.htm", "", "html", "unknown-mime.htm.html"],
  ])(
    "imports %s with a valid editable-document suffix",
    async (name, mime, artifactType, path) => {
      mocks.createArtifact.mockResolvedValueOnce({ ...artifact, artifactType })
      render(() => (
        <FilesDirectoryProvider>
          <div />
        </FilesDirectoryProvider>
      ))
      await fireEvent.change(
        screen.getByLabelText("Upload files from device"),
        {
          target: { files: [new File(["example"], name, { type: mime })] },
        }
      )
      await waitFor(() =>
        expect(mocks.createArtifact).toHaveBeenCalledWith(
          expect.objectContaining({
            title: name,
            artifactType,
            path,
            content: "example",
            originalFilename: name,
          })
        )
      )
    }
  )

  it.each([
    ["crypto missing", undefined],
    ["randomUUID missing", {}],
  ])("creates distinct documents with %s", async (_label, cryptoValue) => {
    mocks.createArtifact.mockResolvedValue({
      ...artifact,
      artifactType: "markdown",
    })
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    vi.stubGlobal("crypto", cryptoValue)
    vi.spyOn(Date, "now").mockReturnValue(1234567890)
    vi.spyOn(Math, "random").mockReturnValue(0.5)
    try {
      await directory.createDocument()
      await directory.createDocument()
      const paths = mocks.createArtifact.mock.calls.map(([input]) => input.path)
      expect(paths).toHaveLength(2)
      expect(paths[0]).not.toBe(paths[1])
      expect(paths.every((path) => path.endsWith(".md"))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("gives each new document a distinct path without requiring a rename", async () => {
    mocks.createArtifact.mockResolvedValue({
      ...artifact,
      artifactType: "markdown",
    })
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    await directory.createDocument()
    await directory.createDocument()
    const paths = mocks.createArtifact.mock.calls.map(([input]) => input.path)
    expect(paths).toHaveLength(2)
    expect(paths[0]).not.toBe(paths[1])
    expect(paths.every((path) => path.endsWith(".md"))).toBe(true)
  })

  it("creates new documents using the backend markdown artifact type", async () => {
    mocks.createArtifact.mockResolvedValueOnce({
      ...artifact,
      artifactType: "markdown",
    })
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    await directory.createDocument()
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "main",
        kg: "",
        artifactType: "markdown",
        fileType: "md",
        contentType: "text/markdown",
        content: "",
      })
    )
  })

  it("uploads CSV with the backend CSV artifact type", async () => {
    mocks.createArtifact.mockResolvedValueOnce({
      ...artifact,
      artifactType: "csv",
    })
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    const file = new File(["name,value\na,1"], "qa.csv", { type: "text/csv" })
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [file] },
    })
    await waitFor(() =>
      expect(mocks.createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          artifactType: "csv",
          path: "qa.csv",
          contentType: "text/csv",
          content: "name,value\na,1",
        })
      )
    )
  })

  it("uploads a .tsv file as text when the browser gives it no type", async () => {
    mocks.createArtifact.mockResolvedValueOnce(artifact)
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    const file = new File(["name\tvalue\na\t1"], "qa.tsv")
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [file] },
    })
    await waitFor(() =>
      expect(mocks.createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          artifactType: "markdown",
          path: "qa.tsv.md",
          content: "name\tvalue\na\t1",
        })
      )
    )
  })

  it("stops all-source filter paging on Drive failure and resumes after retry", async () => {
    mocks.libraryError = true
    mocks.feed.loaded = [{ items: [] }]
    mocks.feed.remaining = [{ items: [otherArtifact] }]
    mocks.feed.bump()
    setFilesRouteState({
      category: "all",
      artifactId: null,
      ownerAgentId: null,
    })
    flush()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.setQuery("Meeting")
    flush()
    directory.toggleTypeFilter("document")
    flush()
    await Promise.resolve()
    expect(directory.categoryError()).toBe(true)
    expect(directory.filterDraining()).toBe(false)
    expect(mocks.feed.fetches).toBe(0)
    expect(directory.hasMoreFiles()).toBe(false)
    await waitFor(() => expect(directory.hasMoreFiles()).toBe(true))
    expect(mocks.feed.fetches).toBe(0)
    mocks.refetchLibrary.mockImplementationOnce(() => {
      mocks.libraryError = false
      mocks.feed.bump()
    })
    directory.retryListing()
    flush()
    expect(mocks.refetchLibrary).toHaveBeenCalledOnce()
    expect(mocks.refetchArtifacts).toHaveBeenCalledOnce()
    await waitFor(() => expect(mocks.feed.fetches).toBe(1))
    expect(directory.categoryError()).toBe(false)
    expect(directory.libraryEntries().map((entry) => entry.name)).toContain(
      "Meeting notes"
    )
  })

  it("keeps artifact-only filter paging available during an unrelated Drive failure", async () => {
    mocks.libraryError = true
    mocks.feed.loaded = [{ items: [] }]
    mocks.feed.remaining = [{ items: [otherArtifact] }]
    mocks.feed.bump()
    setFilesRouteState({
      category: "all",
      artifactId: null,
      ownerAgentId: null,
    })
    flush()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectSourceFilter("generated")
    flush()
    await waitFor(() => expect(mocks.feed.fetches).toBe(1))
    expect(directory.categoryError()).toBe(false)
  })

  it("retries the selected Drive listing and reports its failure", () => {
    mocks.libraryError = true
    setFilesRouteState({
      category: "all",
      artifactId: null,
      ownerAgentId: null,
    })
    flush()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectSourceFilter("google-drive")
    flush()
    expect(directory.categoryError()).toBe(true)
    directory.retryListing()
    flush()
    expect(mocks.refetchLibrary).toHaveBeenCalledOnce()
    expect(mocks.refetchArtifacts).toHaveBeenCalledOnce()
    directory.selectSourceFilter("generated")
    flush()
    expect(directory.categoryError()).toBe(false)
    directory.retryListing()
    flush()
    expect(mocks.refetchLibrary).toHaveBeenCalledOnce()
  })

  it("continues uploading selected files after a workbook read fails", async () => {
    // Pre-warm the lazy workbookEngine/exceljs chunk so cold transform under
    // parallel full-suite load does not outlast waitFor's default timeout.
    await import("../workbook/workbookEngine")
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    const invalid = new File(["not XLSX"], "broken.xlsx")
    Object.defineProperty(invalid, "arrayBuffer", {
      value: async () => new TextEncoder().encode("not XLSX").buffer,
    })
    const next = new File(["keep"], "notes.md", { type: "text/markdown" })
    Object.defineProperty(next, "text", { value: async () => "keep" })
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [invalid, next] },
    })
    await waitFor(() =>
      expect(mocks.createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "notes.md",
          artifactType: "markdown",
          content: "keep",
        })
      )
    )
  })
  it("normalizes plain-text uploads and continues with Markdown beside workbook support", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <div />
      </FilesDirectoryProvider>
    ))
    const plainText = new File(["skip"], "notes.txt", {
      type: "text/plain",
    })
    const supported = new File(["keep"], "notes.md", {
      type: "text/markdown",
    })
    Object.defineProperty(plainText, "text", { value: async () => "skip" })
    Object.defineProperty(supported, "text", { value: async () => "keep" })
    await fireEvent.change(screen.getByLabelText("Upload files from device"), {
      target: { files: [plainText, supported] },
    })
    await waitFor(() => expect(mocks.createArtifact).toHaveBeenCalledTimes(2))
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "notes.txt",
        path: "notes.txt.md",
        artifactType: "markdown",
        content: "skip",
      })
    )
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "notes.md",
        artifactType: "markdown",
        content: "keep",
      })
    )
  })
  it("creates ordinary documents using the backend Markdown artifact contract", async () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    mocks.createArtifact.mockResolvedValueOnce({ ...artifact, agentId: "main" })
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    await directory.createDocument()
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactType: "markdown",
        contentType: "text/markdown",
        fileType: "md",
        content: "",
      })
    )
  })
  it("gives each new document a unique storage path", async () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    mocks.createArtifact
      .mockClear()
      .mockResolvedValue({ ...artifact, agentId: "main" })
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    await directory.createDocument()
    await directory.createDocument()
    const paths = mocks.createArtifact.mock.calls.map(([input]) => input.path)
    expect(paths).toHaveLength(2)
    expect(new Set(paths).size).toBe(2)
    expect(
      paths.every(
        (path) => path.startsWith("Untitled document ") && path.endsWith(".md")
      )
    ).toBe(true)
  })
  it("creates documents and workbooks when randomUUID is unavailable", async () => {
    const originalCrypto = globalThis.crypto
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.fill(7)
        return bytes
      },
    })
    try {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <div />
      }
      mocks.createArtifact
        .mockReset()
        .mockResolvedValue({ ...artifact, agentId: "main" })
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      await directory.createDocument()
      await directory.createDocument("spreadsheet")
      expect(mocks.createArtifact).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          path: expect.stringMatching(/^Untitled document [a-f0-9]+\.md$/),
        })
      )
      expect(mocks.createArtifact).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          path: expect.stringMatching(/^workbooks\/[a-f0-9]+\.md$/),
          metadata: expect.objectContaining({ workbookFormat: "xlsx" }),
        })
      )
    } finally {
      vi.stubGlobal("crypto", originalCrypto)
    }
  })
  it.each([
    ["Main Agent", "Ditto"],
    ["Main Ditto", "Ditto"],
    ["Charles", "Charles"],
  ])(
    "names the main agent in image information like the sidebar (%s)",
    (serverName, shown) => {
      mocks.chatAgents = [
        { ...financialAdviceAgent, id: "main", name: serverName },
      ]
      const image = {
        ...artifact,
        id: "photo-main",
        agentId: "main",
        contentType: "image/png",
        fileType: "png",
        previewURL: "https://storage.example.com/a.png",
        downloadURL: "https://storage.example.com/a.png",
      }
      mocks.feed.loaded = [{ items: [image] }]
      mocks.feed.bump()
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <div />
      }
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.openArtifact(image)
      flush()
      const [, metadata] = mocks.openImage.mock.calls.at(-1)!
      expect(metadata.artifact.agentName).toBe(shown)
    }
  )

  it("names viewer images by their current title, not the uploaded filename", () => {
    // A rename changes the title and path and leaves `originalFilename`
    // (QA-136).
    const image = (id: string, title: string, originalFilename: string) => ({
      ...artifact,
      id,
      title,
      path: `uploads/${title}`,
      originalFilename,
      fileType: "png",
      contentType: "image/png",
      previewURL: `https://storage.example.com/${id}.png`,
      downloadURL: `https://storage.example.com/${id}.png`,
    })
    const renamed = image("photo-a", "New name.png", "Old name.png")
    const neighbour = image("photo-b", "Other new.png", "Other old.png")
    const screenshot = image(
      "photo-c",
      "Computer screenshot – Google Flights",
      "Computer screenshot – Google Flights.png"
    )
    mocks.feed.loaded = [{ items: [renamed, neighbour, screenshot] }]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectCategory("images")
    flush()
    directory.openArtifact(renamed)
    flush()
    const [, metadata] = mocks.openImage.mock.calls.at(-1)!
    expect(metadata.filename).toBe("New name.png")
    expect(
      metadata.gallery.map((item: { filename: string }) => item.filename).sort()
    ).toEqual([
      "Computer screenshot – Google Flights",
      "New name.png",
      "Other new.png",
    ])
  })

  it("opens images directly with the visible ordered collection and keeps the library mounted", () => {
    const image = {
      ...artifact,
      id: "photo-a",
      title: "Beach",
      path: "photos/beach.jpg",
      originalFilename: "beach.jpg",
      fileType: "jpg",
      contentType: "image/jpeg",
      // The API's shape (withPresignedPreview): `fileURL` is the durable
      // object address with the signature stripped, which a private bucket
      // answers with 403; preview and download carry the signed read
      // (DITTO-2388).
      fileURL: "https://storage.example.com/beach.jpg",
      downloadURL: "https://storage.example.com/beach.jpg?X-Amz-Signature=a",
      previewURL: "https://storage.example.com/beach.jpg?X-Amz-Signature=a",
    }
    const next = {
      ...image,
      id: "photo-b",
      title: "Mountain",
      originalFilename: "mountain.jpg",
    }
    const hidden = { ...image, id: "photo-hidden", agentId: "different-agent" }
    mocks.feed.loaded = [{ items: [next, image, hidden, artifact] }]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectCategory("images")
    flush()
    directory.selectAgentFilter("agent-9")
    flush()
    directory.selectSort("name")
    flush()
    directory.openArtifact(image)
    flush()
    expect(directory.view()).toBe("list")
    expect(directory.previewTarget()).toBeNull()
    expect(mocks.openImage).toHaveBeenCalledWith(
      "https://storage.example.com/beach.jpg?X-Amz-Signature=a",
      expect.objectContaining({
        filename: "Beach",
        artifact: expect.objectContaining({
          id: "photo-a",
          agentId: "agent-9",
          kg: "",
        }),
        gallery: [
          expect.objectContaining({
            url: "https://storage.example.com/beach.jpg?X-Amz-Signature=a",
            thumbnailURL:
              "https://storage.example.com/beach.jpg?X-Amz-Signature=a",
            artifact: expect.objectContaining({ id: "photo-a" }),
          }),
          expect.objectContaining({
            artifact: expect.objectContaining({ id: "photo-b" }),
          }),
        ],
      })
    )
    expect(directory.agentFilter()).toBe("agent-9")
    expect(directory.sort()).toBe("name")
  })

  it("keeps the detail loader for images without a safe display URL", () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.openArtifact({
      ...artifact,
      contentType: "image/png",
      fileType: "png",
      fileURL: "javascript:alert(1)",
    })
    flush()
    expect(mocks.openImage).not.toHaveBeenCalled()
    expect(directory.view()).toBe("editor")
    expect(directory.previewTarget()?.artifactId).toBe(artifact.id)
  })

  it("captures the image opener before Recents reorder and preserves its row", () => {
    const image = {
      ...artifact,
      contentType: "image/png",
      fileType: "png",
      fileURL: "https://example.com/photo.png",
    }
    mocks.feed.loaded = [{ items: [image, otherArtifact] }]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <FileDirectoryList variant="main" />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.noteOpenedArtifact(image)
    flush()
    directory.noteOpenedArtifact(otherArtifact)
    flush()
    directory.selectCategory("recents")
    flush()
    const row = screen.getByRole("button", { name: "Open Project brief" })
    row.focus()
    mocks.openImage.mockImplementationOnce(() => {
      expect(document.activeElement).toBe(row)
    })
    directory.openArtifact(image)
    flush()
    expect(screen.getByRole("button", { name: "Open Project brief" })).toBe(row)
  })

  it("keeps the Library Images card button mounted when opening an image so ImageViewer can restore focus (DITTO-2838)", () => {
    const image = {
      ...artifact,
      id: "img-grape-1",
      title: "QA1620 Grape Label",
      path: "QA1620 Grape Label.png",
      originalFilename: "QA1620 Grape Label.png",
      contentType: "image/png",
      fileType: "png",
      fileURL: "https://example.com/grape.png",
    }
    mocks.feed.loaded = [{ items: [image] }]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <Library onOpenMemories={vi.fn()} />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectCategory("images")
    flush()
    const cardButton = screen.getByRole("button", {
      name: "Open QA1620 Grape Label",
    })
    cardButton.focus()
    fireEvent.click(cardButton)
    flush()
    expect(cardButton.isConnected).toBe(true)
    expect(
      screen.getByRole("button", { name: "Open QA1620 Grape Label" })
    ).toBe(cardButton)
  })

  it("settles only the final search prefix and clears immediately", () => {
    vi.useFakeTimers()
    try {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return null
      }
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      const options = mocks.useArtifacts.mock.lastCall![0]
      for (const term of ["c", "ca", "calendar"]) {
        directory.setQuery(term)
        flush()
        expect(directory.query()).toBe(term)
        // The last settled list stays, so no prefix is fetched.
        expect(options.query()).toBe("")
        expect(options.enabled()).toBe(true)
        expect(directory.categoryPending()).toBe(true)
        vi.advanceTimersByTime(100)
      }
      vi.advanceTimersByTime(150)
      flush()
      expect(options.query()).toBe("calendar")
      directory.setQuery("")
      flush()
      expect(options.query()).toBe("")
    } finally {
      vi.useRealTimers()
    }
  })

  it("narrows the Library Folders tab by the search box and shows an empty state with no match (DITTO-3980)", () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <Library onOpenMemories={vi.fn()} />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectCategory("folders")
    flush()
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Audio folder" })
    ).toBeInTheDocument()

    directory.setQuery("aud")
    flush()
    expect(
      screen.getByRole("button", { name: "Open Audio folder" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Docs folder" })
    ).not.toBeInTheDocument()

    directory.setQuery("zzqqxx")
    flush()
    expect(screen.queryByRole("group", { name: "File folders" })).toBeNull()
    expect(
      screen.getByRole("heading", { name: "No matching folders" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    flush()
    expect(directory.query()).toBe("")
    expect(
      screen.getByRole("button", { name: "Open Docs folder" })
    ).toBeInTheDocument()
  })

  describe("Library search results and focus (DITTO-4346, DITTO-4347)", () => {
    const setup = () => {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <Library onOpenMemories={vi.fn()} />
      }
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory("all")
      flush()
      return directory
    }
    const field = () =>
      screen.getByRole("searchbox", { name: "Search library" })
    // A keyboard press reaches the button as a click with no pointer count.
    const pressKey = (element: HTMLElement) => {
      element.focus()
      fireEvent.click(element, { detail: 0 })
      flush()
    }

    it("prevents held Enter from reversing folder navigation", () => {
      const directory = setup()
      directory.selectCategory("folders")
      flush()
      const card = screen.getByRole("button", { name: "Open Docs folder" })
      pressKey(card)
      const back = screen.getByRole("button", { name: "Folders" })
      const check = (button: HTMLElement) => {
        expect
          .soft(fireEvent.keyDown(button, { key: "Enter", repeat: true }))
          .toBe(false)
        expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
        expect(fireEvent.keyDown(button, { key: " ", repeat: true })).toBe(true)
      }
      check(back)
      pressKey(back)
      check(screen.getByRole("button", { name: "Open Docs folder" }))
    })

    it("leaves modified and composing keys alone on Library tabs", async () => {
      const directory = setup()
      directory.selectCategory("folders")
      flush()
      const folders = screen.getByRole("tab", { name: "Folders" })
      folders.focus()
      for (const init of [
        { key: "Home", ctrlKey: true },
        { key: "ArrowLeft", shiftKey: true },
        { key: "ArrowRight", altKey: true },
        { key: "End", metaKey: true },
        { key: "ArrowLeft", isComposing: true },
        { key: "ArrowRight", keyCode: 229 },
      ]) {
        expect(fireEvent.keyDown(folders, init)).toBe(true)
        flush()
        expect(folders).toHaveFocus()
        expect(folders).toHaveAttribute("aria-selected", "true")
      }
      expect(fireEvent.keyDown(folders, { key: "ArrowLeft" })).toBe(false)
      flush()
      await waitFor(() =>
        expect(screen.getByRole("tab", { name: "Bookmarks" })).toHaveFocus()
      )
    })

    it("announces the settled match count and stays silent unfiltered", () => {
      vi.useFakeTimers()
      try {
        const directory = setup()
        const status = screen.getByTestId("library-result-count")
        expect(status).toHaveAttribute("role", "status")
        expect(status.closest("[aria-busy]")).toBeNull()
        expect(status).toBeEmptyDOMElement()

        const search = (term: string) => {
          directory.setQuery(term)
          flush()
          // Nothing is said for a prefix the server hasn't answered yet.
          expect(status).toBeEmptyDOMElement()
          vi.advanceTimersByTime(250)
          flush()
        }
        search("brief")
        expect(status).toHaveTextContent(/^1 result$/)
        search("m")
        expect(status).toHaveTextContent(/^3 results$/)
        search("zzq")
        expect(status).toHaveTextContent(/^No matching files$/)
        expect(screen.getByTestId("library-result-count")).toBe(status)

        directory.setQuery("")
        flush()
        expect(status).toBeEmptyDOMElement()
      } finally {
        vi.useRealTimers()
      }
    })

    it.each([false, true])(
      "restores dropped focus after opening the Drive folder (focus moved: %s)",
      async (moved) => {
        mocks.driveItems = [
          LibraryItemSchema.parse({
            id: "drive-1",
            provider: "google_drive",
            externalId: "example",
            name: "Drive report",
            fileType: "document",
            firstActivityAt: artifact.createdAt,
            lastActivityAt: artifact.updatedAt,
          }),
        ]
        const directory = setup()
        directory.selectCategory("folders")
        flush()
        pressKey(
          screen.getByRole("button", { name: "Open Google Drive folder" })
        )
        if (moved) field().focus()
        await new Promise(requestAnimationFrame)
        const all = screen.getByRole("tab", { name: "All", selected: true })
        expect(directory.sourceFilter()).toBe("google-drive")
        expect(moved ? field() : all).toHaveFocus()
      }
    )

    it.each(["folders", "docs", "recents", "all"] as const)(
      "ends the Drive folder's filter on leaving it for %s (DITTO-5159)",
      (next) => {
        mocks.driveConnected = true
        const directory = setup()
        directory.selectCategory("folders")
        flush()
        fireEvent.click(
          screen.getByRole("button", { name: "Open Google Drive folder" })
        )
        flush()
        expect(directory.sourceFilter()).toBe("google-drive")
        expect(
          screen.getByRole("heading", { name: "No Google Drive files yet" })
        ).toBeInTheDocument()

        directory.selectCategory(next)
        flush()
        expect(directory.sourceFilter()).toBe("all")
        expect(directory.filtersActive()).toBe(false)
      }
    )

    it("keeps a Drive filter that someone picked when the tab changes", () => {
      mocks.driveConnected = true
      const directory = setup()
      directory.selectSourceFilter("google-drive")
      directory.selectCategory("images")
      flush()
      expect(directory.sourceFilter()).toBe("google-drive")
    })

    it("does not count or page Ditto files in a Drive-only listing", () => {
      mocks.driveItems = [
        LibraryItemSchema.parse({
          id: "drive-1",
          provider: "google_drive",
          externalId: "example",
          name: "Drive report",
          fileType: "document",
          firstActivityAt: artifact.createdAt,
          lastActivityAt: artifact.updatedAt,
        }),
      ]
      mocks.feed.remaining = [{ items: [otherArtifact] }]
      mocks.feed.bump()
      const directory = setup()
      const older = () =>
        screen.queryByRole("button", { name: "Load more files" })
      directory.selectSourceFilter("google-drive")
      flush()
      expect
        .soft(screen.getByTestId("library-result-count"))
        .toHaveTextContent(/^1 result$/)
      expect.soft(older()).toBeNull()
      directory.loadMoreFiles()
      flush()
      expect.soft(mocks.feed.fetches).toBe(0)

      directory.selectSourceFilter("all")
      flush()
      expect(older()).toBeInTheDocument()
      fireEvent.click(older()!)
      flush()
      expect(mocks.feed.fetches).toBe(1)
      expect(older()).toBeNull()
    })

    it("keeps a just-opened file in Suggested when sorted by name (DITTO-5326)", () => {
      const old = Array.from({ length: 26 }, (_, index) => ({
        ...artifact,
        id: `old-${index}`,
        title: `Alpha ${index}`,
        updatedAt: "2026-02-28T12:00:00Z",
      }))
      const opened = { ...artifact, id: "opened", title: "Zulu" }
      mocks.feed.loaded = [{ items: [...old, opened] }]
      mocks.feed.bump()
      const directory = setup()
      directory.noteOpenedArtifact(opened)
      directory.selectSort("name")
      directory.selectCategory("recents")
      flush()
      const names = directory.libraryEntries().map((entry) => entry.name)
      expect(names).toHaveLength(24)
      expect(names[0]).toMatch(/^Alpha/)
      expect(names.at(-1)).toBe("Zulu")
    })

    it.each(["next", "previous", "last", "moved", "press"])(
      "keeps focus after hiding a Drive file (%s)",
      async (scenario) => {
        mocks.driveItems = ["First", "Second"].map((name) =>
          LibraryItemSchema.parse({
            id: name,
            provider: "google_drive",
            externalId: name,
            name,
            fileType: "document",
            firstActivityAt: artifact.createdAt,
            lastActivityAt: artifact.updatedAt,
          })
        )
        if (scenario === "last") mocks.driveItems.pop()
        const directory = setup()
        directory.selectSourceFilter("google-drive")
        flush()
        const actions = (name: string) =>
          screen.getByRole("button", { name: "File actions for " + name })
        const entries = directory.libraryEntries()
        const entry = scenario === "previous" ? entries[1] : entries[0]
        const trigger = actions(entry.name)
        trigger.focus()
        fireEvent.keyDown(trigger, { key: "Enter" })
        flush()
        const hide = await screen.findByRole("menuitem", {
          name: "Hide from Library",
        })
        hide.focus()
        fireEvent.keyDown(hide, { key: "Enter" })
        fireEvent.keyUp(hide, { key: "Enter" })
        flush()
        await waitFor(() =>
          expect(mocks.hideDriveItem).toHaveBeenCalledWith(
            expect.objectContaining({ name: entry.name }),
            true
          )
        )
        await waitFor(() => expect(trigger).toHaveFocus())
        if (scenario === "moved") field().focus()
        if (scenario === "press") fireEvent.pointerDown(document.body)
        mocks.driveItems = mocks.driveItems.filter(
          (item) => item.name !== entry.name
        )
        mocks.feed.bump()
        flush()
        expect(trigger.isConnected).toBe(false)
        await new Promise(requestAnimationFrame)
        if (scenario === "moved") expect(field()).toHaveFocus()
        else if (scenario === "press") expect(document.body).toHaveFocus()
        else if (scenario === "last")
          await waitFor(() =>
            expect(screen.getByRole("tab", { name: "All" })).toHaveFocus()
          )
        else
          await waitFor(() =>
            expect(actions(mocks.driveItems[0].name)).toHaveFocus()
          )
      }
    )

    it("says the count is a minimum while more matches can load", () => {
      vi.useFakeTimers()
      try {
        mocks.feed.remaining = [{ items: [] }]
        mocks.feed.bump()
        const directory = setup()
        directory.setQuery("brief")
        flush()
        vi.advanceTimersByTime(250)
        flush()
        expect(screen.getByTestId("library-result-count")).toHaveTextContent(
          /^1\+ results$/
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it("announces matching folders on the Folders tab", () => {
      const directory = setup()
      directory.selectCategory("folders")
      flush()
      const status = screen.getByTestId("library-folder-count")
      expect(status).toBeEmptyDOMElement()
      directory.setQuery("aud")
      flush()
      expect(status).toHaveTextContent(/^1 result$/)
      directory.setQuery("zzqqxx")
      flush()
      expect(status).toHaveTextContent(/^No matching folders$/)
      expect(screen.getByTestId("library-result-count")).toBeEmptyDOMElement()

      pressKey(screen.getByRole("button", { name: "Clear search" }))
      expect(field()).toHaveFocus()
    })

    it("says folders are loading, not missing, while the list is read again (DITTO-5399)", () => {
      const directory = setup()
      mocks.feed.reading = true
      directory.selectCategory("folders")
      directory.setQuery("zzqqxx")
      mocks.feed.bump()
      flush()
      const status = screen.getByTestId("library-folder-count")
      expect(screen.getByText("Loading folders…")).toBeInTheDocument()
      expect(screen.queryByText("No matching folders")).toBeNull()
      expect(status).toBeEmptyDOMElement()

      // A folder that already matches stays on show meanwhile.
      directory.setQuery("aud")
      flush()
      expect(
        screen.getByRole("button", { name: "Open Audio folder" })
      ).toBeInTheDocument()
      expect(screen.queryByText("Loading folders…")).toBeNull()

      directory.setQuery("zzqqxx")
      mocks.feed.reading = false
      mocks.feed.bump()
      flush()
      expect(screen.queryByText("Loading folders…")).toBeNull()
      expect(
        screen.getByRole("heading", { name: "No matching folders" })
      ).toBeInTheDocument()
      expect(status).toHaveTextContent(/^No matching folders$/)

      // A later refresh leaves the message and its button alone.
      const clear = screen.getByRole("button", { name: "Clear search" })
      clear.focus()
      mocks.feed.reading = true
      mocks.feed.bump()
      flush()
      expect(clear).toHaveFocus()
    })

    it("returns focus to the search field from the clear button", () => {
      const directory = setup()
      directory.setQuery("brief")
      flush()
      const clear = screen.getByRole("button", { name: "Clear library search" })
      clear.focus()
      fireEvent.click(clear, { detail: 1 })
      flush()
      expect(directory.query()).toBe("")
      expect(clear.isConnected).toBe(false)
      expect(field()).toHaveFocus()
    })

    it("returns focus to the search field from the empty state's Clear filters", () => {
      vi.useFakeTimers()
      try {
        const directory = setup()
        directory.setQuery("zzq")
        flush()
        vi.advanceTimersByTime(250)
        flush()
        const clear = screen.getByRole("button", { name: "Clear filters" })
        pressKey(clear)
        expect(directory.query()).toBe("")
        expect(clear.isConnected).toBe(false)
        expect(field()).toHaveFocus()
      } finally {
        vi.useRealTimers()
      }
    })

    it("keeps only the selected agent in the filter panel's Tab order", async () => {
      setup()
      pressKey(screen.getByRole("button", { name: /^Filter and sort files/ }))
      const section = within(
        await screen.findByRole("region", { name: "Agent" })
      )
      const radios = section.getAllByRole("radio")
      expect(radios.length).toBeGreaterThan(1)
      const stops = () => radios.filter((radio) => radio.tabIndex === 0)
      expect(stops()).toEqual([radios[0]])
      fireEvent.keyDown(radios[0], { key: "ArrowDown" })
      flush()
      await Promise.resolve()
      expect(stops()).toEqual([radios[1]])
      pressKey(section.getByRole("button", { name: "Clear Agent" }))
      await Promise.resolve()
      expect(stops()).toEqual([radios[0]])
      expect(radios[0]).toHaveFocus()
    })

    it.each([
      ["Source", "button", "Uploaded"],
      ["Agent", "radio", "All agents and chat apps"],
      ["File type", "button", "Images"],
    ])(
      "keeps focus in the %s section after clearing it",
      async (name, role, first) => {
        const directory = setup()
        directory.toggleTypeFilter("document")
        directory.selectSourceFilter("generated")
        directory.selectAgentFilter("agent-9")
        flush()
        pressKey(screen.getByRole("button", { name: /^Filter and sort files/ }))
        const section = within(await screen.findByRole("region", { name }))
        const target = section.getByRole(role, { name: first })
        const clear = screen.getByRole("button", { name: `Clear ${name}` })
        pressKey(clear)
        expect(clear.isConnected).toBe(false)
        await Promise.resolve()
        expect(target).toHaveFocus()
      }
    )

    it.each([
      ["File type", "Images"],
      ["Source", "Uploaded"],
    ])("keeps the %s filter selected on held Enter", async (name, option) => {
      setup()
      pressKey(screen.getByRole("button", { name: /^Filter and sort files/ }))
      const section = within(await screen.findByRole("region", { name }))
      const button = section.getByRole("button", { name: option })
      pressKey(button)
      expect(button).toHaveAttribute("aria-pressed", "true")
      if (fireEvent.keyDown(button, { key: "Enter", repeat: true }))
        pressKey(button)
      expect(button).toHaveAttribute("aria-pressed", "true")
      fireEvent.keyUp(button, { key: "Enter" })
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      pressKey(button)
      expect(button).toHaveAttribute("aria-pressed", "false")
    })

    it("moves focus from a removed filter chip to its neighbor, then to the search field", () => {
      const directory = setup()
      directory.toggleTypeFilter("document")
      flush()
      directory.selectSourceFilter("generated")
      flush()
      const chips = () =>
        screen.getAllByRole("button", { name: /^Remove filter / })
      const [first, second] = chips()
      pressKey(first)
      expect(chips()).toEqual([second])
      expect(second).toHaveFocus()
      expect(fireEvent.keyDown(second, { key: "Enter", repeat: true })).toBe(
        false
      )
      fireEvent.keyUp(second, { key: "Enter" })
      expect(fireEvent.keyDown(second, { key: "Enter" })).toBe(true)
      pressKey(second)
      expect(field()).toHaveFocus()
    })

    const star = (name: string) =>
      screen.getByRole("button", { name: `Favorite ${name}` })

    it("keeps the star's label fixed while its pressed state changes (DITTO-4348)", () => {
      const directory = setup()
      const [entry] = directory.libraryEntries()
      const button = star(entry.name)
      expect(button).toHaveAttribute("aria-pressed", "false")
      pressKey(button)
      expect(star(entry.name)).toBe(button)
      expect(button).toHaveAttribute("aria-pressed", "true")
      // The row stays on the All tab, so focus does too.
      expect(button).toHaveFocus()
      pressKey(button)
      expect(button).toHaveAttribute("aria-pressed", "false")
      expect(button).toHaveFocus()
    })

    it.each([
      ["star", 0],
      ["star", 1],
      ["menu", 0],
    ] as const)(
      "moves focus to a neighbor, then to the Favorites tab, when the %s removes a favorite (click count %i, DITTO-4348)",
      async (control, detail) => {
        const directory = setup()
        for (const entry of directory.libraryEntries()) {
          directory.toggleEntryFavorite(entry)
          flush()
        }
        directory.selectCategory("favorites")
        flush()
        const [first, second, third] = directory
          .libraryEntries()
          .map((entry) => entry.name)
        expect(third).toBeTruthy()
        expect(directory.libraryEntries()).toHaveLength(3)

        const remove = async (name: string) => {
          if (control === "star") {
            star(name).focus()
            fireEvent.click(star(name), { detail })
          } else {
            const trigger = screen.getByRole("button", {
              name: `File actions for ${name}`,
            })
            trigger.focus()
            fireEvent.keyDown(trigger, { key: "Enter" })
            flush()
            const item = await screen.findByRole("menuitem", {
              name: "Remove from favorites",
            })
            fireEvent.keyDown(item, { key: "Enter" })
          }
          flush()
          expect(
            directory.libraryEntries().map((entry) => entry.name)
          ).not.toContain(name)
        }

        await remove(second)
        await waitFor(() => expect(star(third)).toHaveFocus())
        if (control === "star" && detail === 0) {
          const next = star(third)
          const repeat = { key: "Enter", repeat: true }
          expect(fireEvent.keyDown(next, repeat)).toBe(false)
          fireEvent.keyUp(next, { key: "Enter" })
          expect(fireEvent.keyDown(next, { key: "Enter" })).toBe(true)
        }
        await remove(third)
        await waitFor(() => expect(star(first)).toHaveFocus())
        await remove(first)
        expect(screen.getByText("No favorites yet")).toBeInTheDocument()
        await waitFor(() =>
          expect(screen.getByRole("tab", { name: "Favorites" })).toHaveFocus()
        )
      }
    )

    it.each(["Docs", "Projects", "Audio"])(
      "keeps keyboard focus through %s folder navigation",
      async (name) => {
        const directory = setup()
        directory.selectCategory("folders")
        flush()
        const card = () =>
          screen.getByRole("button", { name: "Open " + name + " folder" })
        pressKey(card())
        const back = screen.getByRole("button", { name: "Folders" })
        await waitFor(() => expect(back).toHaveFocus())
        pressKey(back)
        await waitFor(() => expect(card()).toHaveFocus())
      }
    )

    it("returns to the Folders tab when search hides the original card", async () => {
      const directory = setup()
      directory.selectCategory("docs")
      directory.setQuery("Audio")
      flush()
      pressKey(screen.getByRole("button", { name: "Folders" }))
      await waitFor(() =>
        expect(screen.getByRole("tab", { name: "Folders" })).toHaveFocus()
      )
    })

    it("returns focus to the search field from a folder's Clear filters", () => {
      const directory = setup()
      directory.selectCategory("docs")
      flush()
      directory.selectSourceFilter("generated")
      flush()
      const toolbarClear = document.querySelector<HTMLElement>(
        ".file-toolbar-clear"
      )!
      pressKey(toolbarClear)
      expect(toolbarClear.isConnected).toBe(false)
      expect(field()).toHaveFocus()
    })
  })

  it("keeps each Library folder's visible detail as its accessible description (DITTO-4080)", () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <Library onOpenMemories={vi.fn()} />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectCategory("folders")
    flush()
    const group = screen.getByRole("group", { name: "File folders" })
    const buttons = within(group).getAllByRole("button")
    expect(buttons.length).toBeGreaterThan(0)
    for (const button of buttons) {
      const detail = button.querySelector("small")
      expect(detail?.textContent?.trim()).toBeTruthy()
      expect(button).toHaveAccessibleDescription(detail!.textContent!.trim())
    }
    expect(group.querySelector(".sr-only")).toBeNull()
  })

  it("opens a task's Projects directory instead of retaining an old file preview", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Open artifact" }))
    expect(screen.getByTestId("view")).toHaveTextContent("editor")
    requestFiles({ view: "projects", workspaceId: "agent-9" })
    flush()
    expect(screen.getByTestId("view")).toHaveTextContent("list")
    expect(screen.getByTestId("category")).toHaveTextContent("projects")
    expect(screen.getByTestId("preview-target")).toHaveTextContent("none")
    expect(screen.getByTestId("agent-filter-label")).toHaveTextContent(
      "Research Agent"
    )

    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    flush()
    expect(screen.getByTestId("agent-filter-label")).toHaveTextContent(
      "All agents"
    )
    expect(screen.getByTestId("view")).toHaveTextContent("list")
    clearRequestedFilesNavigation()
    flush()
  })
  it("maps visible document types into the Hugeicons file family", () => {
    expect(artifactIcon(artifact, "docs")).toBe("file-md")
    expect(
      artifactIcon(
        {
          ...artifact,
          path: "prototype.html",
          fileType: "html",
          contentType: "text/html; charset=utf-8",
        },
        "docs"
      )
    ).toBe("file-html")
    expect(
      artifactIcon(
        {
          ...artifact,
          path: "launch-plan.docx",
          fileType: "docx",
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
        "docs"
      )
    ).toBe("file-doc")
    expect(
      artifactIcon(
        {
          ...artifact,
          path: "launch-plan.pdf",
          fileType: "pdf",
          contentType: "application/pdf",
        },
        "docs"
      )
    ).toBe("file-pdf")
  })

  it("selects a semantic Hugeicons file glyph across common extensions", () => {
    const cases: Array<
      [path: string, fileType: string, contentType: string, expected: string]
    > = [
      ["budget.csv", "csv", "text/csv", "file-csv"],
      [
        "forecast.xlsx",
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "file-xls",
      ],
      [
        "pitch.pptx",
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "file-ppt",
      ],
      ["feed.xml", "xml", "application/xml", "file-xml"],
      ["theme.css", "css", "text/css", "file-css"],
      ["bundle.zip", "zip", "application/zip", "file-zip"],
      ["backup.rar", "rar", "application/vnd.rar", "file-rar"],
      ["photo.png", "png", "image/png", "file-image"],
      ["notes.wav", "wav", "audio/wav", "file-audio"],
      ["clip.mp4", "mp4", "video/mp4", "file-video"],
      ["data.json", "json", "application/json", "file-code"],
      ["readme.txt", "txt", "text/plain", "file-text"],
      ["binary.bin", "bin", "application/octet-stream", "file-unknown"],
    ]

    for (const [path, fileType, contentType, expected] of cases) {
      expect(
        artifactIcon({ ...artifact, path, fileType, contentType }, "docs")
      ).toBe(expected)
    }
  })

  it("shows a Library spreadsheet as a spreadsheet, not a document", () => {
    const workbook = {
      ...artifact,
      title: "Untitled.xlsx",
      path: "workbooks/3f1c.md",
      fileType: "markdown",
      contentType: "text/markdown",
    }
    expect(artifactIcon(workbook, "docs")).toBe("file-xls")
    expect(artifactLibraryType(workbook)).toBe("spreadsheet")
  })

  it("uses the underlying file type for markdown-wrapped code artifacts", () => {
    expect(
      artifactIcon(
        {
          ...artifact,
          path: "app/server.py.md",
          fileType: "markdown",
          contentType: "text/markdown",
        },
        "projects"
      )
    ).toBe("file-code")
  })

  beforeEach(() => {
    mocks.driveItems = []
    mocks.driveConnected = false
    mocks.createArtifact.mockReset()
    mocks.createArtifact.mockImplementation(async (input) => ({
      ...artifact,
      ...input,
    }))
    mocks.projectsError = false
    mocks.artifactsError = false
    mocks.libraryError = false
    mocks.appDomainsEnabled = true
    mocks.projectRows = []
    setFilesRouteState({
      category: "docs",
      artifactId: null,
      ownerAgentId: null,
    })
    flush()
    mocks.feed.loaded = [{ items: [artifact, otherArtifact, sharedArtifact] }]
    mocks.feed.remaining = []
    mocks.feed.fetches = 0
    mocks.feed.failAt = 0
    mocks.feed.reading = false
    mocks.sidebarAgents = []
    mocks.ownerAgents = []
    mocks.chatAgents = []
    mocks.feed.bump()
  })

  afterEach(() => {
    window.history.replaceState({}, "", "/")
    mocks.sessionsEmpty = false
    mocks.agentMetadata = []
    mocks.storageStatus = {
      configured: false,
      enabled: false,
      credentialState: "ready",
    }
    vi.clearAllMocks()
    vi.restoreAllMocks()
    mocks.loadProject.mockReset()
    mocks.scope = () => ({ uid: "user-1", kgID: "", surface: "files" })
    window.localStorage.clear()
    resetFilePreviewRequests()
    flush()
    setRightSidebarOpen(false)
    flush()
  })

  it.each([
    ["the whole list is loaded", true],
    ["more pages remain", false],
    ["a search narrows the list", false],
    ["a kind narrows the list", false],
  ] as const)(
    "judges deleted files in a full opened list only when %s",
    (state, known) => {
      const more = { items: [otherArtifact] }
      mocks.feed.loaded = [{ items: [artifact, otherArtifact] }]
      mocks.feed.remaining = state === "more pages remain" ? [more] : []
      mocks.feed.bump()
      recordRecentFile("user-1", "", otherArtifact, 1)
      for (let index = 2; index <= RECENT_FILES_LIMIT; index += 1)
        recordRecentFile(
          "user-1",
          "",
          { agentId: "main", id: `gone-${index}` },
          index
        )
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <div />
      }
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory(
        state === "a kind narrows the list" ? "docs" : "all"
      )
      if (state === "a search narrows the list") directory.setQuery("brief")
      flush()

      directory.openArtifact(artifact)
      flush()

      const opened = readRecentFiles("user-1", "").map(
        (entry) => entry.artifactId
      )
      expect(opened).toHaveLength(RECENT_FILES_LIMIT)
      expect(opened[0]).toBe(artifact.id)
      // The oldest entry is a file that still exists.
      expect(opened.includes(otherArtifact.id)).toBe(known)
      expect(opened.includes("gone-2")).toBe(!known)
    }
  )

  describe("project navigation ownership", () => {
    const project: ProjectSummary = {
      agentId: "agent-9",
      projectDir: "projects/first",
      name: "First project",
      description: "",
      projectType: "app",
      entrypoint: "index.html",
      repos: [],
      serviceURL: "",
      fileCount: 2,
      hasBackend: false,
      createdAt: "",
      updatedAt: "",
    }
    const deferred = () => {
      let resolve!: (value: AgentArtifact | null) => void
      let reject!: (reason: Error) => void
      const promise = new Promise<AgentArtifact | null>((yes, no) => {
        resolve = yes
        reject = no
      })
      return { promise, resolve, reject }
    }
    const mountDirectory = () => {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <div />
      }
      const rendered = render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory("projects")
      flush()
      return { directory, unmount: rendered.unmount }
    }

    it.each([undefined, "spreadsheet"] as const)(
      "makes one file from a double-click (%s) (DITTO-5398)",
      async (kind) => {
        const pending = deferred()
        mocks.createArtifact.mockReturnValueOnce(pending.promise)
        const { directory } = mountDirectory()
        const first = directory.createDocument(kind)
        await directory.createDocument(kind)
        expect(mocks.createArtifact).toHaveBeenCalledOnce()
        pending.resolve(artifact)
        await first
        flush()
        expect(directory.previewTarget()?.artifactId).toBe(artifact.id)

        mocks.createArtifact.mockResolvedValueOnce(otherArtifact)
        await directory.createDocument(kind)
        expect(mocks.createArtifact).toHaveBeenCalledTimes(2)
      }
    )

    it("can create again after a failure (DITTO-5398)", async () => {
      const pending = deferred()
      mocks.createArtifact.mockReturnValueOnce(pending.promise)
      const { directory } = mountDirectory()
      const first = directory.createDocument()
      pending.reject(new Error("offline"))
      await expect(first).rejects.toThrow("offline")
      mocks.createArtifact.mockResolvedValueOnce(artifact)
      await directory.createDocument()
      expect(mocks.createArtifact).toHaveBeenCalledTimes(2)
    })

    it.each(["preview", "list", "newer create", "none"] as const)(
      "respects subsequent navigation during document creation (%s)",
      async (destination) => {
        const pending = deferred()
        mocks.createArtifact.mockReturnValueOnce(pending.promise)
        const { directory } = mountDirectory()
        const creating = directory.createDocument()
        flush()
        if (destination === "preview")
          directory.openArtifactById("selected-file", "main")
        if (destination === "list") directory.showList()
        if (destination === "newer create") {
          mocks.createArtifact.mockResolvedValueOnce(otherArtifact)
          await directory.createDocument("spreadsheet")
        }
        flush()
        const navigations = mocks.openFiles.mock.calls.length
        pending.resolve(artifact)
        await creating
        flush()
        if (destination === "none") {
          expect(directory.previewTarget()).toMatchObject({
            artifactId: artifact.id,
            startTyping: true,
          })
          expect(mocks.openFiles).toHaveBeenCalledTimes(navigations + 1)
          return
        }
        if (destination === "list") expect(directory.previewTarget()).toBeNull()
        else
          expect(directory.previewTarget()?.artifactId).toBe(
            destination === "preview" ? "selected-file" : otherArtifact.id
          )
        expect(mocks.openFiles).toHaveBeenCalledTimes(navigations)
      }
    )

    it.each([
      "preview",
      "category",
      "away and back",
      "folder",
      "folder round trip",
      "document",
      "project",
      "none",
    ] as const)(
      "confirms uploads without overriding subsequent navigation (%s)",
      async (destination) => {
        const original = mocks.scope()
        const [scope, setScope] = createSignal(original)
        mocks.scope = scope
        const { directory } = mountDirectory()
        if (destination === "folder round trip") {
          directory.selectCategory("docs")
          directory.selectFolderFilter("")
        } else if (destination === "folder") directory.selectCategory("docs")
        else if (destination !== "project")
          directory.selectCategory("favorites")
        flush()
        const upload = deferred()
        mocks.createArtifact.mockReturnValueOnce(upload.promise)
        await fireEvent.change(
          screen.getByLabelText("Upload files from device"),
          {
            target: {
              files: [
                new File(["example"], "notes.txt", { type: "text/plain" }),
              ],
            },
          }
        )
        await waitFor(() => expect(mocks.createArtifact).toHaveBeenCalledOnce())

        const pending = deferred()
        let opening: Promise<void> | undefined
        if (destination === "preview")
          directory.openArtifactById("selected-file", "main")
        if (destination === "category") directory.selectCategory("recents")
        if (destination === "folder") directory.selectFolderFilter("")
        if (destination === "folder round trip") {
          directory.clearFilters()
          flush()
          expect(directory.folderFilter()).toBeNull()
          directory.selectFolderFilter("")
        }
        if (destination === "away and back") {
          setScope({ ...original, surface: "chat" })
          flush()
          setScope(original)
        }
        if (destination === "document") {
          mocks.createArtifact.mockReturnValueOnce(pending.promise)
          opening = directory.createDocument()
        }
        if (destination === "project") {
          mocks.loadProject.mockReturnValueOnce(pending.promise)
          opening = directory.openProject(project)
        }
        flush()
        upload.resolve({
          ...artifact,
          title: "notes.txt",
          contentType: "text/plain",
        })
        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledExactlyOnceWith(
            "Uploaded notes.txt"
          )
        )
        flush()
        if (opening) {
          pending.resolve(otherArtifact)
          await opening
          flush()
          expect(directory.previewTarget()?.artifactId).toBe(otherArtifact.id)
        } else if (destination === "preview") {
          expect(directory.previewTarget()?.artifactId).toBe("selected-file")
        } else if (
          destination === "folder" ||
          destination === "folder round trip"
        ) {
          expect(directory.folderFilter()).toBe("")
        } else {
          expect(directory.category()).toBe(
            destination === "category"
              ? "recents"
              : destination === "none"
                ? "all"
                : "favorites"
          )
        }
      }
    )

    it.each(["project", "document"])(
      "keeps a pending %s open request through folder changes",
      async (kind) => {
        const { directory } = mountDirectory()
        const pending = deferred()
        const load =
          kind === "project" ? mocks.loadProject : mocks.createArtifact
        load.mockReturnValueOnce(pending.promise)
        const opening =
          kind === "project"
            ? directory.openProject(project)
            : directory.createDocument()
        directory.selectFolderFilter("")
        flush()
        pending.resolve(artifact)
        await opening
        flush()
        expect(directory.previewTarget()?.artifactId).toBe(artifact.id)
      }
    )

    it("publishes the selected app and opens domains for that exact project", async () => {
      const liveProject = { ...project, serviceURL: "https://pilot.run.app" }
      mocks.projectRows = [liveProject]
      mocks.redeployApp.mockResolvedValueOnce({
        serviceUrl: liveProject.serviceURL,
      })
      mocks.loadProject.mockResolvedValueOnce(artifact)
      const { directory } = mountDirectory()

      await directory.openProject(project)
      expect(directory.previewProject()).toEqual(liveProject)
      await directory.publishProject(project)
      flush()
      expect(mocks.redeployApp).toHaveBeenCalledWith(
        "user-1",
        project.projectDir,
        ""
      )
      expect(mocks.refetchProjects).toHaveBeenCalledOnce()
      directory.openAppDomains(liveProject)
      flush()
      expect(directory.appDomainsProject()).toEqual({
        name: project.name,
        target: { userId: "user-1", kgID: "", projectDir: project.projectDir },
      })
      directory.closeAppDomains()
      flush()
      directory.openAppDomains(project)
      expect(directory.appDomainsProject()).toBeNull()
      mocks.appDomainsEnabled = false
      directory.openAppDomains(liveProject)
      flush()
      expect(directory.appDomainsProject()).toBeNull()
      await directory.publishProject({ ...project, projectType: "code" })
      expect(mocks.redeployApp).toHaveBeenCalledOnce()
    })

    it("keeps the project visible and gives a failed publish a safe reference", async () => {
      const ref = "publish-failure-test-ref"
      mocks.redeployApp.mockRejectedValueOnce(
        new DittoHTTPError(500, "failed to execute agent job", {
          referenceId: ref,
        })
      )
      mocks.projectRows = [project]
      const { directory } = mountDirectory()

      await directory.publishProject(project)
      flush()

      expect(directory.projects()).toEqual([project])
      expect(directory.isProjectPublishing(project)).toBe(false)
      const notice = getNotification(`err:ref:${ref}`)
      expect(notice?.title).toBe("Couldn't publish the app")
      expect(notice?.body).toContain("Try again")
      expect(notice?.body).not.toContain("failed to execute agent job")
      expect(notice?.error?.ref).toBe(ref)
      expect(notice?.feedback?.actions).toContainEqual(
        expect.objectContaining({ label: "Try again" })
      )

      mocks.scope = () => ({
        uid: "user-1",
        kgID: "other-space",
        surface: "files",
      })
      await runNotificationAction(`err:ref:${ref}`, "primary")
      flush()
      expect(mocks.redeployApp).toHaveBeenCalledOnce()
      expect(toast.error).toHaveBeenCalledWith(
        "Workspace changed. Switch back to Main and try again."
      )

      mocks.scope = () => ({ uid: "user-1", kgID: undefined, surface: "files" })
      await runNotificationAction(`err:ref:${ref}`, "primary")
      flush()
      expect(toast.error).toHaveBeenCalledWith(
        "Wait for the workspace to load, then try again."
      )

      mocks.scope = () => ({ uid: "user-2", kgID: "", surface: "files" })
      await runNotificationAction(`err:ref:${ref}`, "primary")
      flush()
      expect(toast.error).toHaveBeenCalledWith(
        "Account changed. Switch back and try again."
      )
      expect(mocks.redeployApp).toHaveBeenCalledOnce()
    })

    it("allows unrelated app actions and keeps the original publish locked across workspace changes", async () => {
      const other = {
        ...project,
        projectDir: "projects/second",
        serviceURL: "https://second.run.app",
      }
      const pending = Promise.withResolvers<{ serviceUrl: string }>()
      mocks.redeployApp.mockReturnValueOnce(pending.promise)
      const { directory } = mountDirectory()

      const first = directory.publishProject(project)
      await directory.publishProject(project)
      flush()
      expect(directory.isProjectPublishing(project)).toBe(true)
      expect(mocks.redeployApp).toHaveBeenCalledOnce()

      directory.openAppDomains(other)
      flush()
      expect(directory.appDomainsProject()?.target.projectDir).toBe(
        other.projectDir
      )
      const firstScope = mocks.scope
      mocks.scope = () => ({
        uid: "user-1",
        kgID: "other-space",
        surface: "files",
      })
      await directory.publishProject(project)
      expect(mocks.redeployApp).toHaveBeenLastCalledWith(
        "user-1",
        project.projectDir,
        "other-space"
      )
      mocks.scope = firstScope
      await directory.publishProject(project)
      expect(mocks.redeployApp).toHaveBeenCalledTimes(2)

      pending.resolve({ serviceUrl: "https://pilot.run.app" })
      await first
      flush()
      expect(directory.isProjectPublishing(project)).toBe(false)
    })

    it("says that a publish is running, then that it is live with its link", async () => {
      const url = "https://pilot.run.app"
      const pending = Promise.withResolvers<{ serviceUrl: string }>()
      mocks.redeployApp.mockReturnValueOnce(pending.promise)
      mocks.copyPublishedLink.mockResolvedValueOnce(true)
      vi.mocked(toast.loading).mockReturnValueOnce("publishing")
      const { directory } = mountDirectory()

      const publishing = directory.publishProject(project)
      expect(toast.loading).toHaveBeenCalledExactlyOnceWith(
        `Publishing ${project.name}`,
        expect.anything()
      )
      // The person moved to another workspace meanwhile: it still tells them.
      mocks.scope = () => ({
        uid: "user-1",
        kgID: "other-space",
        surface: "chat",
      })
      pending.resolve({ serviceUrl: url })
      await publishing
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))

      const [title, options] = vi.mocked(toast.success).mock.calls[1]
      expect(title).toBe(`${project.name} is live`)
      expect(options).toMatchObject({
        id: "publishing",
        retention: "history",
        description: "The link is on your clipboard.",
      })
      expect(mocks.copyPublishedLink).toHaveBeenCalledWith(url)
      options?.action?.onClick?.(new MouseEvent("click"))
      expect(mocks.openApp).toHaveBeenCalledWith(url, expect.anything())
      options?.cancel?.onClick?.(new MouseEvent("click"))
      expect(mocks.copyLink).toHaveBeenCalledWith(url, expect.anything())
    })

    it("doesn't claim a copied link when the browser refused it", async () => {
      mocks.redeployApp.mockResolvedValueOnce({
        serviceUrl: "https://pilot.run.app",
      })
      const { directory } = mountDirectory()
      await directory.publishProject(project)
      expect(toast.success).toHaveBeenCalledOnce()
      expect(vi.mocked(toast.success).mock.calls[0][1]?.description).toBe(
        undefined
      )
    })

    it("keeps a finished publish from another account's notices", async () => {
      const pending = Promise.withResolvers<{ serviceUrl: string }>()
      mocks.redeployApp.mockReturnValueOnce(pending.promise)
      const { directory } = mountDirectory()
      const publishing = directory.publishProject(project)
      mocks.scope = () => ({ uid: "user-2", kgID: "", surface: "files" })
      pending.resolve({ serviceUrl: "https://pilot.run.app" })
      await publishing
      expect(toast.success).not.toHaveBeenCalled()
      expect(mocks.copyPublishedLink).not.toHaveBeenCalled()
    })

    it.each([
      "category",
      "list",
      "create",
      "artifact",
      "preview",
      "image",
    ] as const)(
      "ignores a delayed project after navigating to %s",
      async (destination) => {
        const pending = deferred()
        mocks.loadProject.mockReturnValueOnce(pending.promise)
        const { directory } = mountDirectory()
        const opening = directory.openProject(project)
        flush()
        expect(directory.openingProject()).toBe(project.projectDir)
        if (destination === "category") directory.selectCategory("images")
        flush()
        if (destination === "list") directory.showList()
        flush()
        if (destination === "create") directory.showCreate()
        flush()
        if (destination === "artifact") directory.openArtifact(otherArtifact)
        flush()
        if (destination === "image")
          directory.openArtifact({
            ...artifact,
            contentType: "image/png",
            fileType: "png",
            fileURL: "https://example.com/photo.png",
          })
        flush()
        if (destination === "preview")
          directory.openArtifactById("selected-file", "main")
        flush()
        const chosenView = directory.view()
        const chosenTarget = directory.previewTarget()
        const navigations = mocks.openFiles.mock.calls.length
        expect(directory.openingProject()).toBeNull()
        pending.resolve(artifact)
        await opening
        expect(directory.view()).toBe(chosenView)
        expect(directory.previewTarget()).toBe(chosenTarget)
        expect(directory.projectError()).toBe("")
        expect(mocks.openFiles).toHaveBeenCalledTimes(navigations)
      }
    )

    it.each(["surface", "uid", "kgID"] as const)(
      "invalidates a project when %s changes, even if it changes back",
      async (field) => {
        const original = { uid: "user-1", kgID: "", surface: "files" }
        const [scope, setScope] = createSignal(original)
        mocks.scope = scope
        const pending = deferred()
        mocks.loadProject.mockReturnValueOnce(pending.promise)
        const { directory } = mountDirectory()
        const opening = directory.openProject(project)
        setScope({ ...original, [field]: "other" })
        flush()
        expect(directory.openingProject()).toBeNull()
        setScope(original)
        flush()
        pending.resolve(artifact)
        await opening
        expect(directory.view()).toBe("list")
        expect(directory.previewTarget()).toBeNull()
        expect(mocks.openFiles).not.toHaveBeenCalled()
      }
    )

    it("leaves a newer project's pending and error state in its own control", async () => {
      const older = deferred()
      const newer = deferred()
      mocks.loadProject
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise)
      const { directory } = mountDirectory()
      const first = directory.openProject(project)
      const nextProject = { ...project, projectDir: "projects/second" }
      const second = directory.openProject(nextProject)
      older.reject(new Error("The old request failed"))
      await first
      expect(directory.openingProject()).toBe(nextProject.projectDir)
      expect(directory.projectError()).toBe("")
      expect(mocks.openFiles).not.toHaveBeenCalled()
      newer.resolve(otherArtifact)
      await second
      expect(directory.openingProject()).toBeNull()
      expect(directory.previewTarget()?.artifactId).toBe(otherArtifact.id)
      expect(mocks.openFiles).toHaveBeenCalledOnce()
    })

    it("does not replace a newer selected project when an older success arrives", async () => {
      const older = deferred()
      const newer = deferred()
      mocks.loadProject
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise)
      const { directory } = mountDirectory()
      const first = directory.openProject(project)
      const second = directory.openProject({ ...project, projectDir: "second" })
      newer.resolve(otherArtifact)
      await second
      older.resolve(artifact)
      await first
      expect(directory.previewTarget()?.artifactId).toBe(otherArtifact.id)
      expect(directory.openingProject()).toBeNull()
      expect(mocks.openFiles).toHaveBeenCalledOnce()
    })

    it("clears the current project's error when choosing another category", async () => {
      mocks.loadProject.mockResolvedValueOnce(null)
      const { directory } = mountDirectory()
      await directory.openProject(project)
      expect(directory.projectError()).toBe(
        "First project has no files to open."
      )
      directory.selectCategory("docs")
      flush()
      expect(directory.projectError()).toBe("")
    })

    it("does not navigate after its directory provider unmounts", async () => {
      const pending = deferred()
      mocks.loadProject.mockReturnValueOnce(pending.promise)
      const { directory, unmount } = mountDirectory()
      const opening = directory.openProject(project)
      unmount()
      pending.resolve(artifact)
      await opening
      expect(mocks.openFiles).not.toHaveBeenCalled()
    })
  })

  it("shares one query owner and opens the exact selected artifact", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    expect(mocks.useArtifacts).toHaveBeenCalledOnce()
    expect(mocks.useProjects).toHaveBeenCalledOnce()

    await fireEvent.click(
      screen.getAllByRole("button", { name: "Open artifact" })[0]
    )

    expect(screen.getAllByTestId("view")[0]).toHaveTextContent("editor")
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: "agent-9" })
  })

  it("opens a file the caller only has ids for", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Open by id" }))

    expect(screen.getByTestId("view")).toHaveTextContent("editor")
    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "artifact-42/agent-7"
    )
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: "agent-7" })
  })

  it("fans the read across every agent when the owner is unknown", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Open by id without agent" })
    )

    // "all" is the mocked ALL_AGENT_ARTIFACTS_ID: without it the read would
    // guess "main" and 404 on a file that belongs to an agent session.
    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "artifact-43/all"
    )
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: null })
  })

  // The chat feed, markdown links, agent tasks and share notifications all
  // publish through this module signal rather than the directory context,
  // because they render outside the provider (portalled modals included).
  it("routes an external preview request into the previewer", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    requestFilePreview("artifact-99", "agent-3")
    flush()
    await Promise.resolve()

    expect(screen.getByTestId("view")).toHaveTextContent("editor")
    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "artifact-99/agent-3"
    )
    expect(filePreviewRequest()).toBeNull()
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: "agent-3" })
  })

  it("keeps a desktop pane request on the current chat surface", async () => {
    mocks.scope = () => ({ uid: "user-1", kgID: "", surface: "chat" })
    setRightSidebarOpen(true)
    flush()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    requestFilePreview("artifact-from-chat", "agent-3")
    flush()
    await Promise.resolve()

    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "artifact-from-chat/agent-3"
    )
    expect(screen.getByTestId("preview-placement")).toHaveTextContent(
      "chat details"
    )
    expect(mocks.openFiles).not.toHaveBeenCalled()
  })

  it("clears the open file when returning to the list", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Open by id" }))
    await fireEvent.click(screen.getByRole("button", { name: "Show list" }))

    expect(screen.getByTestId("view")).toHaveTextContent("list")
    expect(screen.getByTestId("preview-target")).toHaveTextContent("none")
  })

  it("keeps directory filtering local to the shared Module", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Project brief,Meeting notes,Shared roadmap"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Filter" }))
    expect(screen.getByTestId("matches")).toHaveTextContent("Meeting notes")
  })

  it("shows files in the order they were most recently opened", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Open artifact" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open second artifact" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Show recents" }))

    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Meeting notes,Project brief"
    )
  })

  it("filters real artifacts by how they entered Files", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Generated" }))
    expect(screen.getByTestId("matches")).toHaveTextContent("Project brief")

    await fireEvent.click(
      screen.getByRole("button", { name: "Shared with Ditto" })
    )
    expect(screen.getByTestId("matches")).toHaveTextContent("Meeting notes")

    await fireEvent.click(
      screen.getByRole("button", { name: "Shared with me" })
    )
    expect(screen.getByTestId("matches")).toHaveTextContent("Shared roadmap")
  })

  it("filters files to a specific agent and returns to all agents", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Main Agent" }))
    expect(screen.getByTestId("agent-filter-label")).toHaveTextContent("Ditto")
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Meeting notes,Shared roadmap"
    )

    await fireEvent.click(
      screen.getByRole("button", { name: "Research Agent" })
    )
    expect(screen.getByTestId("agent-filter-label")).toHaveTextContent(
      "Research Agent"
    )
    expect(screen.getByTestId("matches")).toHaveTextContent("Project brief")

    await fireEvent.click(screen.getByRole("button", { name: "All agents" }))
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Project brief,Meeting notes,Shared roadmap"
    )
  })

  it("names a deleted agent's files by its old name, and never by an id", () => {
    mocks.scope = () => ({ uid: "user-1", kgID: "", surface: "files" })
    mocks.sessionsEmpty = true
    mocks.ownerAgents = [
      { ...financialAdviceAgent, id: "gone-147f7b", status: "deleted" },
    ]
    mocks.feed.loaded = [
      {
        items: [
          { ...artifact, id: "one", agentId: "gone-147f7b" },
          { ...artifact, id: "two", agentId: "lost-25c001" },
        ],
      },
    ]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    expect(directory.agentDisplayName("gone-147f7b")).toBe("Financial Advice")
    expect(directory.agentDisplayName("lost-25c001")).toBe("Unknown agent")
  })

  it("opens a file while old owners' names are still being read", async () => {
    mocks.scope = () => ({ uid: "user-1", kgID: "", surface: "files" })
    mocks.ownerAgents = [
      { ...financialAdviceAgent, id: "gone-147f7b", status: "deleted" },
    ]
    mocks.feed.bump()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("agent-options")).toHaveTextContent(
      "Research Agent"
    )

    let land!: (agents: unknown[]) => void
    mocks.ownerAgents = new Promise((resolve) => (land = resolve))
    mocks.feed.bump()
    await fireEvent.click(screen.getByRole("button", { name: "Open artifact" }))
    expect(screen.getByTestId("view")).toHaveTextContent("editor")
    expect(screen.getByTestId("preview-target")).toHaveTextContent(artifact.id)
    land([])
  })

  it("rebuilds agent options on return to Files for the current account", async () => {
    const [scope, setScope] = createSignal({
      uid: "user-1",
      kgID: "",
      surface: "files",
    })
    mocks.scope = scope
    mocks.sessionsEmpty = true
    mocks.feed.loaded = []
    mocks.sidebarAgents = [financialAdviceAgent]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    expect(directory.agentOptions().map((option) => option.label)).toContain(
      "Financial Advice"
    )
    directory.selectAgentFilter("agent-financial-advice")
    flush()

    setScope({ uid: "user-1", kgID: "", surface: "chat" })
    flush()
    expect(directory.agentOptions()).toEqual([])
    expect(directory.agentFilter()).toBe("agent-financial-advice")
    setScope({ uid: "user-1", kgID: "", surface: "files" })
    flush()
    expect(directory.agentFilterLabel()).toBe("Financial Advice")

    directory.selectAgentFilter(null)
    setScope({ uid: "user-1", kgID: "", surface: "chat" })
    flush()
    mocks.sidebarAgents = [
      { ...financialAdviceAgent, id: "agent-boreal", name: "Boreal Agent" },
    ]
    mocks.feed.bump()
    setScope({ uid: "user-2", kgID: "", surface: "chat" })
    flush()
    expect(directory.agentOptions()).toEqual([])
    setScope({ uid: "user-2", kgID: "", surface: "files" })
    flush()
    const labels = directory.agentOptions().map((option) => option.label)
    expect(labels).toContain("Boreal Agent")
    expect(labels).not.toContain("Financial Advice")
  })

  it.each([
    { label: "account", uid: "user-2", kgID: "" },
    { label: "graph", uid: "user-1", kgID: "graph-2" },
  ])(
    "retains a selected filter without retaining the old roster across a $label switch",
    ({ uid, kgID }) => {
      const [scope, setScope] = createSignal({
        uid: "user-1",
        kgID: "",
        surface: "files",
      })
      mocks.scope = scope
      mocks.sessionsEmpty = true
      mocks.sidebarAgents = [financialAdviceAgent]
      mocks.feed.loaded = [
        { items: [{ ...artifact, agentId: financialAdviceAgent.id }] },
      ]
      mocks.feed.bump()
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <div />
      }
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))

      directory.selectAgentFilter(financialAdviceAgent.id)
      flush()
      expect(directory.agentFilterLabel()).toBe("Financial Advice")
      expect(directory.artifacts().map((item) => item.id)).toContain(
        artifact.id
      )

      setScope({ uid: "user-1", kgID: "", surface: "chat" })
      flush()
      mocks.sidebarAgents = [
        { ...financialAdviceAgent, id: "agent-boreal", name: "Boreal Agent" },
      ]
      mocks.feed.loaded = [
        {
          items: [{ ...artifact, id: "boreal-file", agentId: "agent-boreal" }],
        },
      ]
      mocks.feed.bump()
      setScope({ uid, kgID, surface: "chat" })
      flush()
      expect(directory.agentOptions()).toEqual([])
      expect(directory.agentFilter()).toBe(financialAdviceAgent.id)

      setScope({ uid, kgID, surface: "files" })
      flush()
      expect(directory.agentFilter()).toBe(financialAdviceAgent.id)
      expect(directory.agentFilterLabel()).not.toBe("Financial Advice")
      expect(directory.agentOptions().map((option) => option.label)).toContain(
        "Boreal Agent"
      )
      expect(directory.artifacts()).toEqual([])

      directory.selectAgentFilter("agent-boreal")
      flush()
      expect(directory.agentFilterLabel()).toBe("Boreal Agent")
      expect(directory.artifacts().map((item) => item.id)).toEqual([
        "boreal-file",
      ])
    }
  )

  // Both halves of the same report: "I don't see files from certain agents"
  // and "the filter doesn't show all my agents / chat apps". The feed is
  // keyset-paginated and BOTH of these were answered from page one only — the
  // options were derived from the artifacts already downloaded, and the filter
  // itself was applied to them.
  it("lists every agent the server knows, not just the ones on page one", () => {
    // Neither row is in the recent-chat sidebar. The complete account roster
    // must still expose the older agent and fold the chat app's identities.
    mocks.chatAgents = [financialAdviceAgent, telegramAgent, telegramSibling]
    mocks.feed.loaded = [{ items: [artifact, otherArtifact] }]
    mocks.feed.remaining = [{ items: [telegramArtifact] }]
    mocks.feed.bump()

    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    // Telegram owns no file on page one, and its twelve per-thread agents fold
    // into ONE row rather than twelve identical ones.
    expect(screen.getByTestId("agent-options")).toHaveTextContent(
      "Ditto,Financial Advice,Research Agent,Telegram"
    )
    // And a row from that agent is named after the agent, not after whichever
    // thread title happened to be loaded.
    expect(screen.getByTestId("telegram-folder-label")).toHaveTextContent(
      "Telegram"
    )
  })

  it.each([
    { state: "empty", detail: 0 },
    { state: "partial", detail: 0 },
    { state: "partial", detail: 1 },
  ])(
    "returns focus to folder search only on keyboard retry ($state, detail $detail)",
    async ({ state, detail }) => {
      mocks.projectsError = true
      mocks.feed.loaded = [{ items: state === "partial" ? [legacyTaxApp] : [] }]
      let search!: HTMLInputElement
      render(() => (
        <FilesDirectoryProvider>
          <DirectoryHarness />
          <input ref={search} aria-label="Search library" />
          <FileDirectoryList variant="main" searchField={() => search} />
        </FilesDirectoryProvider>
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: "Show projects" })
      )
      const retry = screen.getByRole("button", { name: "Try again" })
      retry.focus()
      await fireEvent.click(retry, { detail })
      expect(mocks.refetchArtifacts).toHaveBeenCalledOnce()
      if (detail === 0) expect(search).toHaveFocus()
      else expect(search).not.toHaveFocus()
    }
  )

  it.each(["projects", "artifacts"] as const)(
    "shows a Projects load error when only the %s source fails and no results are available",
    async (source) => {
      mocks.projectsError = source === "projects"
      mocks.artifactsError = source === "artifacts"
      mocks.feed.loaded = [{ items: [] }]
      render(() => (
        <FilesDirectoryProvider>
          <DirectoryHarness />
          <FileDirectoryList variant="main" />
        </FilesDirectoryProvider>
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: "Show projects" })
      )
      expect(screen.getByText("Projects could not be loaded.")).toBeVisible()
      expect(screen.queryByText("No projects yet")).toBeNull()
    }
  )

  it("keeps available legacy apps visible with a warning when Projects fail", async () => {
    mocks.projectsError = true
    mocks.feed.loaded = [{ items: [legacyTaxApp] }]
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))
    expect(
      screen.getByRole("button", { name: /Open freelancer-tax-calc/ })
    ).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Some projects could not be loaded. Showing available items."
    )
    expect(screen.queryByText("Projects could not be loaded.")).toBeNull()
  })

  it("shows the Projects retry instead of paging when Projects fail under a filter", async () => {
    mocks.projectsError = true
    mocks.feed.loaded = [{ items: [] }]
    mocks.feed.remaining = Array.from({ length: 25 }, () => ({ items: [] }))
    mocks.feed.bump()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))
    await fireEvent.click(screen.getByRole("button", { name: "Generated" }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Projects could not be loaded."
    )
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
    expect(screen.queryByText(/^Searching/)).toBeNull()
    expect(mocks.feed.fetches).toBe(0)
  })

  const codeRun = (id: string, updatedAt: string): ProjectSummary => ({
    agentId: "main",
    projectDir: `ditto-app-job-${id.repeat(32)}`,
    name: "ditto-app",
    description: "",
    projectType: "code",
    entrypoint: "index.html",
    repos: ["ditto-assistant/ditto-app"],
    serviceURL: "",
    fileCount: 1,
    hasBackend: false,
    createdAt: updatedAt,
    updatedAt,
  })

  it("folds the Ditto Code runs of a repository into one row that opens in place", async () => {
    mocks.projectRows = [
      codeRun("a", "2026-12-09T10:00:00Z"),
      codeRun("b", "2026-12-10T10:00:00Z"),
      codeRun("c", "2026-12-08T10:00:00Z"),
    ]
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))
    expect(screen.getByText("1 file")).toBeVisible()
    const folder = screen.getByRole("button", {
      name: "ditto-app, 3 Ditto Code tasks",
    })
    expect(folder).toHaveAttribute("aria-expanded", "false")
    const runs = () =>
      screen
        .queryAllByRole("button", { name: /^Show folder ditto-app-job-/ })
        .map((button) => button.textContent?.slice(-1))
    expect(runs()).toEqual([])
    await fireEvent.click(folder)
    expect(folder).toHaveAttribute("aria-expanded", "true")
    // Newest first, like the list.
    expect(runs()).toEqual(["b", "a", "c"])
    await fireEvent.click(folder)
    expect(runs()).toEqual([])
  })

  it("looks through the pages of a short Projects list by itself", async () => {
    mocks.projectRows = [codeRun("a", "2026-12-09T10:00:00Z")]
    mocks.feed.loaded = [{ items: [] }]
    mocks.feed.remaining = [{ items: [] }, { items: [legacyTaxApp] }]
    mocks.feed.bump()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))
    await waitFor(() => expect(mocks.feed.fetches).toBe(2))
    expect(
      screen.getByRole("button", { name: /Open freelancer-tax-calc/ })
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Load more files" })).toBeNull()
  })

  it("includes legacy standalone HTML apps in Projects", async () => {
    mocks.chatAgents = [financialAdviceAgent]
    mocks.feed.loaded = [{ items: [artifact, legacyTaxApp] }]
    mocks.feed.bump()

    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))

    expect(screen.getByTestId("matches")).toHaveTextContent(
      "freelancer-tax-calc.html"
    )
    expect(screen.getByTestId("agent-options")).toHaveTextContent(
      "Financial Advice"
    )
  })

  it("pages the feed until a filtered agent's files are found", async () => {
    mocks.sidebarAgents = [telegramAgent, telegramSibling]
    mocks.feed.loaded = [{ items: [artifact, otherArtifact] }]
    mocks.feed.remaining = [
      { items: [sharedArtifact] },
      { items: [telegramArtifact] },
    ]
    mocks.feed.bump()

    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Project brief,Meeting notes"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Telegram" }))

    // Page one holds nothing from Telegram, so answering from it would say
    // "No files from Telegram" for an account that has one two pages back.
    expect(screen.getByTestId("agent-filter-label")).toHaveTextContent(
      "Telegram"
    )
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Launch brief from Telegram"
    )
    expect(mocks.feed.fetches).toBe(2)
  })

  it("stops paging for a filter once the feed is exhausted", async () => {
    mocks.sidebarAgents = [telegramAgent]
    mocks.feed.loaded = [{ items: [artifact, otherArtifact] }]
    mocks.feed.remaining = [{ items: [sharedArtifact] }]
    mocks.feed.bump()

    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Telegram" }))

    expect(mocks.feed.fetches).toBe(1)
    expect(screen.getByTestId("matches")).toHaveTextContent("")
  })

  it("retries the failed final page after exhausting the filter-drain budget", async () => {
    mocks.sidebarAgents = [telegramAgent, telegramSibling]
    mocks.feed.loaded = [{ items: [artifact] }]
    mocks.feed.remaining = [
      ...Array.from({ length: 19 }, () => ({ items: [] })),
      { items: [telegramArtifact] },
    ]
    mocks.feed.failAt = 20
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    directory.selectAgentFilter("connector:telegram")
    flush()
    await waitFor(() => expect(mocks.feed.fetches).toBe(20))
    expect(directory.categoryError()).toBe(true)
    expect(directory.filterDraining()).toBe(false)
    expect(directory.hasMoreFiles()).toBe(true)
    expect(directory.artifacts()).toHaveLength(0)
    mocks.refetchArtifacts.mockImplementationOnce(() => {
      mocks.artifactsError = false
      mocks.feed.bump()
    })
    directory.retryListing()
    flush()
    await waitFor(() => expect(mocks.feed.fetches).toBe(21))
    expect(mocks.refetchArtifacts).toHaveBeenCalledOnce()
    expect(directory.categoryError()).toBe(false)
    expect(directory.artifacts().map((row) => row.id)).toContain(
      telegramArtifact.id
    )
    expect(directory.hasMoreFiles()).toBe(false)
  })
  it.each([
    { id: "agent-9", mainThreadId: "launch-main" },
    { id: "launch-owner", mainThreadId: "agent-9" },
  ])(
    "names selected Files filters from cached identities without Recents (%j)",
    async (identity) => {
      mocks.sessionsEmpty = true
      mocks.agentMetadata = [{ ...identity, name: "Launch" }]
      // A valid chosen agent may have no files on the current keyset page.
      mocks.feed.loaded = [{ items: [otherArtifact] }]
      mocks.feed.bump()
      render(() => (
        <FilesDirectoryProvider>
          <DirectoryHarness />
        </FilesDirectoryProvider>
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: "Research Agent" })
      )
      expect(screen.getByTestId("agent-filter-label")).toHaveTextContent(
        "Launch"
      )
      expect(screen.getByTestId("agent-options")).toHaveTextContent("Launch")
      expect(mocks.useArtifacts).toHaveBeenCalledOnce()
    }
  )

  it("stars files independently of bookmarks, filters them, and restores stored view preferences", async () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <FileDirectoryList variant="main" />
    }
    const first = render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Star Project brief" })
    )
    directory.setStarredOnly(true)
    flush()
    expect(directory.artifacts().map((file) => file.id)).toEqual([artifact.id])
    directory.selectLayout("grid")
    flush()
    expect(document.querySelector(".file-list")).toHaveClass("is-grid")
    first.unmount()
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    expect(directory.layout()).toBe("grid")
    expect(directory.isStarred(artifact)).toBe(true)
    expect(directory.isStarred(otherArtifact)).toBe(false)
    directory.setStarredOnly(true)
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Unstar Project brief" })
    )
    expect(
      screen.getByText("No starred files match these filters.")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(directory.artifacts()).toHaveLength(3)
  })

  it("filters by an actual file location and clears every filter together", () => {
    mocks.feed.loaded = [
      { items: [{ ...artifact, path: "research/brief.md" }, otherArtifact] },
    ]
    mocks.feed.bump()
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return <div />
    }
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    expect(directory.folderOptions()).toEqual(["", "research"])
    directory.selectFolderFilter("research")
    flush()
    expect(directory.artifacts().map((file) => file.id)).toEqual([artifact.id])
    directory.setQuery("missing")
    flush()
    directory.setStarredOnly(true)
    flush()
    directory.selectSourceFilter("generated")
    flush()
    expect(directory.artifacts()).toEqual([])
    directory.clearFilters()
    flush()
    expect(directory.filtersActive()).toBe(false)
    expect(directory.artifacts()).toHaveLength(2)
  })

  it("sorts the shared directory by name, date, and size", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Sort A–Z" }))
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Meeting notes,Project brief,Shared roadmap"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Sort Size" }))
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Shared roadmap,Meeting notes,Project brief"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Sort Date" }))
    expect(screen.getByTestId("matches")).toHaveTextContent(
      "Project brief,Meeting notes,Shared roadmap"
    )
  })

  it("shows a file's size in Docs only when it is known", () => {
    mocks.feed.loaded = [{ items: [{ ...artifact, sizeBytes: 0 }] }]
    mocks.feed.bump()
    const { container } = render(() => (
      <FilesDirectoryProvider>
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))
    expect(container).toHaveTextContent("Project brief")
    expect(container).not.toHaveTextContent("0 KB")

    mocks.feed.loaded = [{ items: [{ ...artifact, sizeBytes: 44_032 }] }]
    mocks.feed.bump()
    flush()
    expect(container).toHaveTextContent("43 KB")
  })

  it("offers every loaded file's folder, not a project's or a bookmark's (DITTO-5053)", () => {
    let directory!: ReturnType<typeof useFilesDirectory>
    const Capture = () => {
      directory = useFilesDirectory()
      return null
    }
    const at = (id: string, path: string, more = {}) => ({
      ...artifact,
      id,
      path,
      ...more,
    })
    mocks.feed.loaded = [
      {
        items: [
          at("a", "Work/2026/Plan.md"),
          at("b", "Notes/One.md"),
          at("c", "Notes/Two.md"),
          at("d", "Top.md"),
          at("e", "site/src/index.md", { metadata: { projectDir: "site" } }),
          at("f", "bookmarks/Reply.md", { artifactType: "bookmark" }),
        ],
      },
    ]
    mocks.feed.bump()
    render(() => (
      <FilesDirectoryProvider>
        <Capture />
      </FilesDirectoryProvider>
    ))
    flush()
    expect(directory.knownFolders()).toEqual(["", "Notes", "Work/2026"])
    // A filtered list still offers them all.
    directory.selectFolderFilter("Notes")
    flush()
    expect(directory.knownFolders()).toEqual(["", "Notes", "Work/2026"])
  })

  describe("your own folders on the Folders tab (DITTO-5359)", () => {
    const at = (id: string, path: string, more = {}) => ({
      ...artifact,
      id,
      path,
      title: path.split("/").at(-1)!,
      ...more,
    })
    const setup = () => {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <Library onOpenMemories={vi.fn()} />
      }
      mocks.feed.loaded = [
        {
          items: [
            at("a", "Work/2026/Plan.md"),
            at("b", "Notes/One.md"),
            at("c", "Notes/Photo.png", {
              fileType: "png",
              contentType: "image/png",
            }),
            at("d", "Top.md"),
            at("e", "site/src/index.md", { metadata: { projectDir: "site" } }),
            at("f", "Notes/code.md", { metadata: { projectDir: "Notes" } }),
            at("g", "bookmarks/Reply.md", { artifactType: "bookmark" }),
            at("h", "apps/Old.html", { fileType: "html" }),
          ],
        },
      ]
      mocks.feed.bump()
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory("folders")
      flush()
      return directory
    }
    const own = () => screen.queryByRole("region", { name: "Your folders" })
    const cards = () =>
      within(own()!)
        .getAllByRole("button")
        .map((card) => card.textContent)
    const press = (element: HTMLElement) => {
      element.focus()
      fireEvent.click(element, { detail: 0 })
      flush()
    }

    it("lists them with their file counts, without projects, old apps or bookmarks", () => {
      setup()
      expect(cards()).toEqual(["Notes2 files", "Work/20261 file"])
      expect(
        screen.getByRole("button", { name: "Open Notes folder" })
      ).toHaveAccessibleDescription("2 files")
    })

    it("leaves out the folders Ditto files things in by itself (DITTO-5362)", () => {
      const directory = setup()
      mocks.feed.loaded = [
        {
          items: [
            at("a", "messages/a94694ee-17c/output-5/screenshot.png"),
            at("b", "chat-attachments/slack/0123456789abcdef-photo.png"),
            at("c", "instagram-media/upload/0123456789abcdef-photo.png"),
            at("d", "canva-carousels/launch/url-0123456789abcdef/slide-01.png"),
            at(
              "e",
              "meetings/meeting-5641c4ac-0000-4000-8000-000000000000.mp4"
            ),
            at("f", "browser/bx_1-1735790000000000000-0.png"),
            at("g", "workbooks/5641c4ac-0000-4000-8000-000000000000.md"),
            // The same words, as a person's own folders.
            at("h", "meetings/meeting-agenda.md"),
            at("i", "messages/Draft.md"),
            at("j", "workbooks/quarterly-budget-summary.md"),
            at("k", "canva-carousels/notes.md"),
          ],
        },
      ]
      mocks.feed.bump()
      flush()
      const named = ["canva-carousels", "meetings", "messages", "workbooks"]
      expect(directory.ownFolders()).toEqual(
        named.map((path) => ({ path, count: 1 }))
      )
      directory.openOwnFolder("meetings")
      flush()
      expect(directory.artifacts().map((file) => file.id)).toEqual(["h"])
    })

    it.each([
      [undefined, /^Work\/2026\/Untitled document .+\.md$/],
      ["spreadsheet" as const, /^Work\/2026\/[0-9a-z-]+\.md$/],
    ])(
      "creates a new document in the open folder (%s, DITTO-5362)",
      async (kind, path) => {
        const directory = setup()
        directory.openOwnFolder("Work/2026")
        flush()
        mocks.createArtifact.mockResolvedValueOnce(artifact)
        await directory.createDocument(kind)
        expect(mocks.createArtifact).toHaveBeenLastCalledWith(
          expect.objectContaining({ path: expect.stringMatching(path) })
        )
        flush()
        expect(directory.ownFolder()).toBe("Work/2026")
      }
    )

    it("uploads into the open folder and stays there (DITTO-5362)", async () => {
      const directory = setup()
      directory.openOwnFolder("Notes")
      flush()
      mocks.createArtifact.mockResolvedValueOnce({
        ...artifact,
        title: "three.txt",
      })
      await fireEvent.change(
        screen.getByLabelText("Upload files from device"),
        {
          target: {
            files: [new File(["3"], "three.txt", { type: "text/plain" })],
          },
        }
      )
      await waitFor(() => expect(toast.success).toHaveBeenCalled())
      expect(mocks.createArtifact).toHaveBeenLastCalledWith(
        expect.objectContaining({
          path: "Notes/three.txt.md",
          title: "three.txt",
        })
      )
      flush()
      expect(directory.ownFolder()).toBe("Notes")
      expect(directory.category()).toBe("folders")
    })

    it("shows no group when no file is in a folder", () => {
      setup()
      mocks.feed.loaded = [{ items: [at("d", "Top.md")] }]
      mocks.feed.bump()
      flush()
      expect(own()).toBeNull()
      expect(
        screen.getByRole("button", { name: "Open Docs folder" })
      ).toBeInTheDocument()
    })

    it("opens one, lists its files of every kind, and returns to its card", async () => {
      const directory = setup()
      directory.setQuery("notes")
      flush()
      expect(cards()).toEqual(["Notes2 files"])
      expect(screen.getByTestId("library-folder-count")).toHaveTextContent(
        /results?$/
      )
      press(screen.getByRole("button", { name: "Open Notes folder" }))
      expect(directory.query()).toBe("")
      expect(directory.artifacts().map((file) => file.id)).toEqual(["b", "c"])
      expect(directory.filtersActive()).toBe(false)
      expect(filesRouteState()).toMatchObject({
        category: "folders",
        folder: "Notes",
      })
      expect(
        screen.queryByRole("button", { name: "Filter by folder" })
      ).toBeNull()
      const back = screen.getByRole("button", { name: "Folders" })
      await waitFor(() => expect(back).toHaveFocus())
      press(back)
      expect(filesRouteState().folder).toBeUndefined()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Open Notes folder" })
        ).toHaveFocus()
      )
    })

    it("keeps the folder open when its filters are cleared", () => {
      const directory = setup()
      directory.openOwnFolder("Notes")
      flush()
      directory.setQuery("one")
      flush()
      directory.clearFilters()
      flush()
      expect(directory.ownFolder()).toBe("Notes")
      expect(directory.query()).toBe("")
    })

    it("says that a folder is empty once its last file has gone", () => {
      const directory = setup()
      directory.openOwnFolder("Notes")
      flush()
      mocks.feed.loaded = [{ items: [at("d", "Top.md")] }]
      mocks.feed.bump()
      flush()
      expect(screen.getByText("This folder is empty")).toBeInTheDocument()
    })

    it("follows the address into and out of a folder", () => {
      const directory = setup()
      const route = { artifactId: null, ownerAgentId: null }
      setFilesRouteState({ ...route, category: "folders", folder: "Notes" })
      flush()
      expect(directory.ownFolder()).toBe("Notes")
      setFilesRouteState({ ...route, category: "folders" })
      flush()
      expect(directory.ownFolder()).toBeNull()
      expect(own()).toBeInTheDocument()
      setFilesRouteState({ ...route, category: "folders", folder: "Notes" })
      flush()
      // The folder must not stay on as a filter somewhere else.
      setFilesRouteState({ ...route, category: "docs" })
      flush()
      expect(directory.folderFilter()).toBeNull()
    })

    it("doesn't search files while the folder cards are shown", () => {
      const directory = setup()
      directory.setQuery("work")
      flush()
      expect(mocks.useArtifacts.mock.lastCall![0].query()).toBe("")
      expect(cards()).toEqual(["Work/20261 file"])
    })
  })

  it("keeps the sidebar's Docs count whatever the filters or search show", () => {
    vi.useFakeTimers()
    try {
      let directory!: ReturnType<typeof useFilesDirectory>
      const Capture = () => {
        directory = useFilesDirectory()
        return <FilesSidebarDirectory />
      }
      mocks.feed.loaded = [
        {
          items: [artifact, { ...otherArtifact, path: "Notes/Meeting.md" }],
        },
      ]
      mocks.feed.bump()
      render(() => (
        <FilesDirectoryProvider>
          <Capture />
        </FilesDirectoryProvider>
      ))
      directory.selectCategory("docs")
      flush()
      const docs = screen.getByRole("button", { name: "Open Docs folder" })
      expect(docs).toHaveTextContent("2 items")

      directory.selectFolderFilter("Notes")
      flush()
      expect(directory.artifacts()).toHaveLength(1)
      expect(docs).toHaveTextContent("2 items")
      directory.selectFolderFilter(null)

      // The server answers a search with only the files that match it.
      directory.setQuery("brief")
      flush()
      expect(docs).toHaveTextContent("2 items")
      vi.advanceTimersByTime(250)
      mocks.feed.loaded = [{ items: [artifact] }]
      mocks.feed.bump()
      flush()
      expect(docs).toHaveTextContent("2 items")

      directory.setQuery("")
      flush()
      expect(docs).toHaveTextContent("1 item")

      mocks.feed.remaining = [{ items: [otherArtifact] }]
      mocks.feed.bump()
      flush()
      expect(docs).toHaveTextContent("1+ items")
    } finally {
      vi.useRealTimers()
    }
  })

  it("renders the same directory truth through main and sidebar adapters", () => {
    render(() => (
      <FilesDirectoryProvider>
        <FileDirectoryList variant="main" />
        <FileDirectoryList variant="sidebar" />
      </FilesDirectoryProvider>
    ))

    expect(
      screen.getAllByRole("button", { name: "Open Project brief" })
    ).toHaveLength(2)
    expect(
      screen.getAllByRole("button", { name: "Open Meeting notes" })
    ).toHaveLength(2)
    expect(document.querySelectorAll('[data-v2-icon="file-md"]')).toHaveLength(
      6
    )
    expect(document.querySelector(".file-kind.has-type-icon small")).toBeNull()
  })

  it.each([true, false])(
    "labels each file owner without Recents (cached identity=%s)",
    (known) => {
      mocks.sessionsEmpty = true
      mocks.agentMetadata = known
        ? [{ id: "owner", mainThreadId: "agent-9", name: "Research agent" }]
        : []
      mocks.feed.loaded = [
        { items: [{ ...artifact, path: "research/brief.md" }] },
      ]
      mocks.feed.bump()
      render(() => (
        <FilesDirectoryProvider>
          <FileDirectoryList variant="main" />
        </FilesDirectoryProvider>
      ))
      const file = screen.getByRole("button", { name: "Open Project brief" })
      expect(file).toHaveTextContent(known ? "Research agent" : "Unknown agent")
      expect(file).not.toHaveTextContent("Main Agent")
      expect(
        screen.getByRole("button", { name: "Show folder research" })
      ).toBeInTheDocument()
      expect(mocks.useArtifacts).toHaveBeenCalledOnce()
    }
  )

  it("keeps each file action as a labeled sibling button", () => {
    render(() => (
      <FilesDirectoryProvider>
        <FileDirectoryList variant="main" />
      </FilesDirectoryProvider>
    ))

    const row = screen.getByRole("button", { name: "Open Project brief" })
    const action = screen.getByRole("button", {
      name: "File actions for Project brief",
    })

    expect(action.tagName).toBe("BUTTON")
    expect(action.closest(".file-row-wrap")).toContainElement(row)
    expect(row).not.toContainElement(action)
  })

  it("treats disabled Hippius storage as paused even with stale credentials", () => {
    mocks.storageStatus = {
      configured: true,
      enabled: false,
      credentialState: "reconnect_required",
    }

    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))

    expect(screen.getByTestId("storage-detail")).toHaveTextContent(
      "Storage paused"
    )
    expect(screen.getByTestId("storage-status")).toHaveTextContent(
      "DittoStorage paused"
    )
  })
  it.each(["/files", "/chat"])(
    "does not replace an explicit landing URL with a remembered file: %s",
    (path) => {
      window.history.replaceState({}, "", path)
      persistFileSelection("user-1", "", {
        artifactId: "saved-file",
        agentId: "main",
      })
      render(() => (
        <FilesDirectoryProvider>
          <DirectoryHarness />
        </FilesDirectoryProvider>
      ))
      expect(screen.getByTestId("preview-target")).toHaveTextContent("none")
    }
  )

  it("restores routed category and file, and publishes back to the folder", async () => {
    setFilesRouteState({
      category: "images",
      artifactId: "image-2",
      ownerAgentId: "agent-9",
    })
    flush()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("category")).toHaveTextContent("images")
    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "image-2/agent-9"
    )
    expect(screen.getByTestId("preview-placement")).toHaveTextContent("library")
    setFilesRouteState({
      category: "projects",
      artifactId: null,
      ownerAgentId: null,
    })
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("category")).toHaveTextContent("projects")
    )
    expect(screen.getByTestId("preview-target")).toHaveTextContent("none")
    expect(filesRouteState().category).toBe("projects")
  })

  it("publishes file identity and category without relying on local storage", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: /^Open artifact$/ })
    )
    expect(filesRouteState()).toEqual({
      category: "docs",
      artifactId: "artifact-1",
      ownerAgentId: "agent-9",
    })
    await fireEvent.click(screen.getByRole("button", { name: "Show projects" }))
    expect(filesRouteState()).toEqual({
      category: "projects",
      artifactId: null,
      ownerAgentId: null,
    })
  })

  it("prefers an explicit requested file over the remembered selection", () => {
    window.history.replaceState({}, "", "/files")
    persistFileSelection("user-1", "", {
      artifactId: "old-file",
      agentId: "main",
    })
    requestFilePreview("new-file", "agent-9")
    flush()
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("preview-target")).toHaveTextContent(
      "new-file/agent-9"
    )
  })

  it("defers category, file replacement, and selection persistence until the editor allows leaving", async () => {
    render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Open artifact" }))
    let resolve!: (allowed: boolean) => void
    const release = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise((done) => {
          resolve = done
        }),
    })
    try {
      await fireEvent.click(
        screen.getByRole("button", { name: "Show projects" })
      )
      expect(screen.getByTestId("category")).toHaveTextContent("docs")
      expect(screen.getByTestId("preview-target")).toHaveTextContent(
        "artifact-1/agent-9"
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Open second artifact" })
      )
      expect(readFileSelection("user-1", "")?.artifactId).toBe("artifact-1")
      resolve(true)
      await waitFor(() =>
        expect(screen.getByTestId("preview-target")).toHaveTextContent(
          "artifact-2/main"
        )
      )
      expect(screen.getByTestId("category")).toHaveTextContent("docs")
      expect(readFileSelection("user-1", "")?.artifactId).toBe("artifact-2")
    } finally {
      release()
    }
  })

  it("gates and validates Word uploads in FilesDirectory without leaving bad files uploaded", async () => {
    mocks.docxEnabled = false
    mocks.createArtifact.mockReset()
    mocks.encodeDocx.mockReset().mockResolvedValue("UEsDBBQ=")

    const { container } = render(() => (
      <FilesDirectoryProvider>
        <DirectoryHarness />
      </FilesDirectoryProvider>
    ))
    const input = container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement

    // Reject .docm and feature-disabled .docx
    const docm = new File([new Uint8Array([1, 2])], "macro.docm")
    const docx = new File([new Uint8Array([0x50, 0x4b])], "report.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
    Object.defineProperty(input, "files", {
      value: [docm, docx],
      configurable: true,
    })
    await fireEvent.change(input)
    await waitFor(() => expect(mocks.createArtifact).not.toHaveBeenCalled())
    expect(mocks.encodeDocx).not.toHaveBeenCalled()

    // Once enabled, valid .docx goes through encodeValidatedDocxFileInWorker
    mocks.docxEnabled = true
    mocks.createArtifact.mockResolvedValueOnce({
      ...artifact,
      id: "docx-uploaded",
      path: "report.docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
    Object.defineProperty(input, "files", {
      value: [docx],
      configurable: true,
    })
    await fireEvent.change(input)
    await waitFor(() => expect(mocks.encodeDocx).toHaveBeenCalledWith(docx))
    await waitFor(() =>
      expect(mocks.createArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          path: "report.docx",
          fileType: "docx",
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          contentBase64: "UEsDBBQ=",
        })
      )
    )
  })

  it("persists chosen sort order across reload and falls back to date for invalid stored values (DITTO-4042)", () => {
    const SortProbe = () => {
      const directory = useFilesDirectory()
      return (
        <div>
          <span data-testid="sort-value">{directory.sort()}</span>
          <span data-testid="layout-value">{directory.layout()}</span>
          <span data-testid="sorted-titles">
            {directory
              .artifacts()
              .map((item) => item.title)
              .join(",")}
          </span>
          <button type="button" onClick={() => directory.selectLayout("grid")}>
            Grid
          </button>
          <button type="button" onClick={() => directory.selectSort("name")}>
            Sort A-Z
          </button>
        </div>
      )
    }

    const firstMount = render(() => (
      <FilesDirectoryProvider>
        <SortProbe />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("sort-value")).toHaveTextContent("date")
    fireEvent.click(screen.getByRole("button", { name: "Grid" }))
    fireEvent.click(screen.getByRole("button", { name: "Sort A-Z" }))
    flush()
    expect(screen.getByTestId("sort-value")).toHaveTextContent("name")
    expect(screen.getByTestId("layout-value")).toHaveTextContent("grid")
    expect(screen.getByTestId("sorted-titles")).toHaveTextContent(
      "Meeting notes,Project brief,Shared roadmap"
    )
    firstMount.unmount()

    // Simulate reload: fresh provider reads durable library preferences.
    const secondMount = render(() => (
      <FilesDirectoryProvider>
        <SortProbe />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("sort-value")).toHaveTextContent("name")
    expect(screen.getByTestId("layout-value")).toHaveTextContent("grid")
    expect(screen.getByTestId("sorted-titles")).toHaveTextContent(
      "Meeting notes,Project brief,Shared roadmap"
    )
    secondMount.unmount()

    // Corrupt/invalid stored sort falls back to "date" while preserving layout.
    window.localStorage.setItem(
      "ditto.v2.library.v1",
      JSON.stringify({ layout: "grid", sort: "bogus", showHidden: false })
    )
    render(() => (
      <FilesDirectoryProvider>
        <SortProbe />
      </FilesDirectoryProvider>
    ))
    expect(screen.getByTestId("sort-value")).toHaveTextContent("date")
    expect(screen.getByTestId("layout-value")).toHaveTextContent("grid")
  })
})
