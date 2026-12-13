import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { FilesDirectoryProvider } from "./FilesDirectory"
import FilesSurface from "./FilesSurface"
import {
  cancelFilePreviewFocusReturn,
  clearPendingFilePreviewReturnFocusOrigin,
} from "./filePreviewFocusReturn"
import {
  clearRequestedFilesNavigation,
  setFilesMemoryView,
  setFilesRouteState,
} from "@/hooks/useHomeScreen"
import { resetFilePreviewRequests } from "@/lib/filePreview"

const pdfArtifact = {
  id: "qa-pdf-1621",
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
  userId: "user-1",
  sourcePairID: "",
  sizeBytes: 1200,
  createdAt: "2026-12-10T12:00:00Z",
  updatedAt: "2026-12-10T12:00:00Z",
} as AgentArtifact

const markdownArtifact = {
  id: "qa-md-1220",
  agentId: "main",
  title: "note1220.md",
  path: "note1220.md",
  originalFilename: "note1220.md",
  artifactType: "document",
  fileType: "md",
  contentType: "text/markdown",
  editable: true,
  content: "# Note 1220\n\nLibrary markdown preview body.",
  userId: "user-1",
  sourcePairID: "",
  sizeBytes: 420,
  createdAt: "2026-12-11T12:00:00Z",
  updatedAt: "2026-12-11T12:00:00Z",
} as AgentArtifact

const mocks = vi.hoisted(() => ({
  artifacts: [] as AgentArtifact[],
  isWide: true,
  isDesktop: true,
}))

vi.mock("@/components/PdfPreview", () => ({
  default: (props: { filename: string; url: string }) => (
    <div data-testid="pdf-preview-mock" data-url={props.url}>
      {props.filename}
    </div>
  ),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: (query: string) => () =>
    query.includes("1280") ? mocks.isWide : mocks.isDesktop,
}))

vi.mock("@/hooks/useLibraryItems", () => ({
  useLibraryItems: () => ({
    items: () => [],
    sources: () => [],
    available: () => false,
    isError: () => false,
    refetch: vi.fn(),
    driveSource: () => undefined,
    setFavorite: async () => {},
    setHidden: async () => {},
    setSourceEnabled: async () => {},
  }),
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))

vi.mock("@/hooks/useArtifactViewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useArtifactViewer")>()),
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({ data: { agents: [] }, isSuccess: true }),
  useArtifactOwnerAgents: () => ({ data: [], isSuccess: true }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarAgents: () => [],
    sessions: () => [],
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openFiles: vi.fn() }),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => ({ isMain: true, name: "Personal" }),
    workspaces: () => [],
    isPending: () => false,
  }),
  workspaceLabel: () => "Personal Space",
}))

vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  mainSurface: () => "files",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
  useFeature: () => () => false,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main",
    label: "Main",
    canWrite: true,
    canAdminister: true,
    ready: true,
  }),
  writableActiveGraphTarget: () => ({ kgID: "" }),
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  useHippiusStorage: () => ({
    data: { configured: false, enabled: false, credentialState: "ready" },
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
}))

vi.mock("@/hooks/useDocumentAssistant", () => ({
  useDocumentAssistant: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
}))

vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    downloading: () => false,
    download: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "all",
  useRecentArtifactsInfinite: () => ({
    get data() {
      return { pages: [{ items: mocks.artifacts }] }
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
  useRecentProjects: () => ({
    data: [],
    refetch: vi.fn(),
    isError: false,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
  useAgentArtifactRead: (_agentId: () => string, artifactId: () => string) => ({
    get data() {
      const found = mocks.artifacts.find((item) => item.id === artifactId())
      return found
        ? { artifact: found, content: found.content ?? "", revision: 1 }
        : undefined
    },
    isPending: false,
    isLoading: false,
    isError: false,
    isSuccess: true,
  }),
  useAgentArtifactShare: () => ({
    data: undefined,
    isPending: false,
    isLoading: false,
    isError: false,
  }),
  useShareAccessList: () => ({
    data: { entries: [] },
    isPending: false,
    isLoading: false,
    isError: false,
  }),
  useCreateAgentArtifact: () => ({ isPending: false, mutate: vi.fn() }),
  useUploadSpaceAudioArtifact: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateAgentArtifactContent: () => ({ isPending: false, mutate: vi.fn() }),
  useRenameAgentArtifact: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAgentArtifact: () => ({ isPending: false, mutate: vi.fn() }),
  usePublishAgentArtifactShare: () => ({ isPending: false, mutate: vi.fn() }),
  useUnpublishAgentArtifactShare: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
}))

describe("FilesSurface Library preview focus return (DITTO-3835)", () => {
  beforeAll(() => {
    for (const name of ["getClientRects", "getBoundingClientRect"] as const) {
      if (typeof Range !== "undefined" && !(name in Range.prototype)) {
        Object.defineProperty(Range.prototype, name, {
          configurable: true,
          value: () =>
            name === "getClientRects"
              ? []
              : {
                  width: 0,
                  height: 0,
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  x: 0,
                  y: 0,
                  toJSON: () => ({}),
                },
        })
      }
    }
  })

  let wideRuleStyle: HTMLStyleElement | undefined

  beforeEach(() => {
    mocks.artifacts = [pdfArtifact, markdownArtifact]
    mocks.isWide = true
    mocks.isDesktop = true
    localStorage.clear()
    resetFilePreviewRequests()
    clearRequestedFilesNavigation()
    setFilesMemoryView("closed")
    setFilesRouteState({
      category: "recents",
      artifactId: null,
      ownerAgentId: null,
    })
    wideRuleStyle = document.createElement("style")
    wideRuleStyle.textContent =
      ".files-surface.is-reading-wide > .files-workspace { display: none; }"
    document.head.append(wideRuleStyle)
  })

  afterEach(() => {
    wideRuleStyle?.remove()
    wideRuleStyle = undefined
    cancelFilePreviewFocusReturn()
    clearPendingFilePreviewReturnFocusOrigin()
  })

  it.each([
    { file: pdfArtifact, label: "Open qa1621.pdf", method: "escape" },
    { file: pdfArtifact, label: "Open qa1621.pdf", method: "close-button" },
    { file: markdownArtifact, label: "Open note1220.md", method: "escape" },
    {
      file: markdownArtifact,
      label: "Open note1220.md",
      method: "close-button",
    },
  ] as const)(
    "returns focus to $label after closing preview via $method in FilesSurface",
    async ({ file, label, method }) => {
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <FilesDirectoryProvider>
            <FilesSurface />
          </FilesDirectoryProvider>
        </QueryClientProvider>
      ))

      const rowButton = await screen.findByRole("button", { name: label })
      rowButton.focus()
      expect(document.activeElement).toBe(rowButton)

      fireEvent.click(rowButton)
      flush()
      // On cold lazy load, Chrome drops focus to <body> when `.files-workspace`
      // gets `display: none` via `.is-reading-wide`; once cached, FilePreview
      // mounts immediately and claims focus on `.file-preview`.
      if (document.activeElement === rowButton) {
        rowButton.blur()
        expect(document.activeElement).toBe(document.body)
      }

      const closeButton = await screen.findByRole("button", {
        name: "Close file preview",
      })
      if (file.fileType === "pdf") {
        await screen.findByTestId("pdf-preview-mock")
      }
      expect(
        getComputedStyle(document.querySelector(".files-workspace")!).display
      ).toBe("none")

      if (method === "escape") {
        fireEvent.keyDown(window, { key: "Escape" })
      } else {
        closeButton.focus()
        fireEvent.click(closeButton)
      }
      flush()

      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: "Close file preview" })
        ).toBeNull()
        expect(document.activeElement).toBe(rowButton)
      })
    }
  )

  it.each([
    { file: pdfArtifact, label: "Open qa1621.pdf", method: "escape" },
    { file: markdownArtifact, label: "Open note1220.md", method: "escape" },
    {
      file: markdownArtifact,
      label: "Open note1220.md",
      method: "close-button",
    },
  ] as const)(
    "returns focus to the remounted $label row button on narrow viewports via $method (including fullscreen markdown)",
    async ({ file, label, method }) => {
      mocks.isWide = false
      mocks.isDesktop = false
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <FilesDirectoryProvider>
            <FilesSurface />
          </FilesDirectoryProvider>
        </QueryClientProvider>
      ))

      const initialRowButton = await screen.findByRole("button", {
        name: label,
      })
      initialRowButton.focus()
      fireEvent.click(initialRowButton)
      flush()

      const closeButton = await screen.findByRole("button", {
        name: /^Back to /,
      })
      if (file.fileType === "pdf") {
        await screen.findByTestId("pdf-preview-mock")
      }
      expect(initialRowButton.isConnected).toBe(false)

      if (method === "escape") {
        fireEvent.keyDown(window, { key: "Escape" })
      } else {
        closeButton.focus()
        fireEvent.click(closeButton)
      }
      flush()

      await waitFor(() => {
        const remountedRowButton = screen.getByRole("button", {
          name: label,
        })
        expect(document.activeElement).toBe(remountedRowButton)
      })
    }
  )
})
