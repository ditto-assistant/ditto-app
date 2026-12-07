import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import { ArtifactsWorkspace } from "./ArtifactsModal"

const fixture = vi.hoisted(() => ({
  rows: [] as AgentArtifact[],
  read: undefined as AgentArtifactReadResult | undefined,
  query: <T,>(getData: () => T) => ({
    get data() {
      return getData()
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    status: "success",
    fetchStatus: "idle",
    dataUpdatedAt: 1,
    error: null,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
  }),
  mutation: () => ({
    isPending: false,
    mutate: vi.fn().mockResolvedValue(undefined),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => "main",
    sessions: () => [],
    sidebarAgents: () => [],
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "row-owner" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () =>
    fixture.query(() => ({
      uid: "row-owner",
      username: "row-owner",
      handle: "row-owner",
    })),
}))
vi.mock("@/hooks/useActiveGraph", async (original) => ({
  ...(await original<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    status: "main",
    ready: true,
    canWrite: false,
    alias: "main",
    kgID: "",
    label: "Personal Space",
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", async (original) => ({
  ...(await original<typeof import("@/hooks/useAccessibleKnowledgeGraphs")>()),
  useSelectedKgWritable: () => () => false,
}))
vi.mock("@/hooks/useModal", async (original) => ({
  ...(await original<typeof import("@/hooks/useModal")>()),
  useModal: () => ({
    getModalState: () => undefined,
    createOpenHandler: () => vi.fn(),
    createCloseHandler: () => vi.fn(),
    createBringToFrontHandler: () => vi.fn(),
  }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemoryBySourcePairID: vi.fn(),
    isSourcePairLoading: () => false,
  }),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))
vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: vi.fn(),
    downloading: () => false,
  }),
}))
vi.mock("@/hooks/useAgentJobs", async (original) => ({
  ...(await original<typeof import("@/hooks/useAgentJobs")>()),
  useAgentJobDetail: () => fixture.query(() => undefined),
  useAgentJobEvents: () => ({ events: () => [] }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "__all_agent_artifacts__",
  useAgentArtifactsInfinite: () =>
    fixture.query(() => ({
      pages: [
        {
          items: fixture.rows,
          page: 1,
          pageSize: 1000,
          total: fixture.rows.length,
        },
      ],
      pageParams: [1],
    })),
  useAgentArtifactRead: (_agent: () => string, id: () => string) =>
    fixture.query(() =>
      fixture.read?.artifact.id === id() ? fixture.read : undefined
    ),
  useAgentProjects: () => fixture.query(() => []),
  useAgentArtifactShare: () => fixture.query(() => undefined),
  useCreateAgentArtifact: fixture.mutation,
  useDeleteAgentArtifact: fixture.mutation,
  usePublishAgentArtifactShare: fixture.mutation,
  useRenameAgentArtifact: fixture.mutation,
  useUnpublishAgentArtifactShare: fixture.mutation,
  useUpdateAgentArtifactContent: fixture.mutation,
  useUploadSpaceAudioArtifact: fixture.mutation,
}))
// These unrelated network/editor surfaces are not the row/header/details path.
vi.mock("@/components/artifacts/ShareVisibilityControl", () => ({
  default: () => null,
}))
vi.mock("@/components/FolderMergeSuggestions", () => ({
  FolderMergeSuggestionsBanner: () => null,
}))
vi.mock("@/components/artifacts/ArtifactSubjectsSection", () => ({
  ArtifactSubjectsSection: () => null,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

const file = (id: string, title: string): AgentArtifact => ({
  id,
  userId: "row-owner",
  agentId: "main",
  path: `${title}.bin`,
  title,
  artifactType: "attachment",
  fileType: "attachment",
  contentType: "application/octet-stream",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: false,
  sizeBytes: 2254,
  totalLines: 0,
  createdAt: "2026-10-27T00:00:00Z",
  updatedAt: "2026-10-27T00:00:00Z",
  kgId: "",
})
beforeEach(() => {
  localStorage.clear()
  vi.spyOn(window, "scrollTo").mockImplementation(() => {})
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    matches: media === "(min-width: 768px)",
    media,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  const selected = file("10000000-0000-4000-8000-000000000001", "Selected clip")
  fixture.rows = [
    selected,
    file("10000000-0000-4000-8000-000000000002", "Unrelated file"),
  ]
  fixture.read = {
    artifact: selected,
    startLine: 0,
    endLine: 0,
    totalLines: 0,
    totalBytes: 2254,
    truncated: false,
    logicalLineWrapping: false,
    maxDisplayLineBytes: 0,
    hint: "",
    content: "",
    revision: 1,
    attachment: {
      kind: "file",
      contentType: "video/mp4",
      fileType: "mp4",
      filename: "Selected clip.bin",
      url: "https://cdn.example.com/synthetic.mp4",
      previewURL: "",
      fileURL: "",
      modelReadable: false,
      hint: "",
    },
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})
async function openRowDetails(title: string) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ArtifactsWorkspace agentId="main" />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    await screen.findByRole("button", { name: /Selected clip.*Attachment/ })
  )
  await waitFor(() =>
    expect(screen.getByText("Video", { exact: true })).toBeInTheDocument()
  )
  const activeHeader = screen.getByText("Video", { exact: true })
  const trigger = screen.getByRole("button", { name: `Actions for ${title}` })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  const details = await screen.findByRole("menuitem", { name: "Details" })
  details.focus()
  await fireEvent.keyDown(details, { key: "Enter" })
  const dialog = await screen.findByRole("dialog")
  expect(activeHeader).toBeInTheDocument()
  expect(activeHeader).toHaveTextContent(/^Video$/)
  const typeField = within(dialog).getByText("Type", {
    exact: true,
  }).parentElement!
  return typeField.querySelector("dd")!.textContent
}
describe("artifact row details read attachment context", () => {
  it("keeps selected row Details consistent with its active Video header", async () => {
    expect(await openRowDetails("Selected clip")).toBe("Video")
  })
  it("does not leak active video attachment into unrelated row Details", async () => {
    expect(await openRowDetails("Unrelated file")).toBe("Attachment")
  })
  it("does not reuse a read from an older revision of the selected row", async () => {
    fixture.rows[0] = { ...fixture.rows[0], revision: 2 }
    expect(await openRowDetails("Selected clip")).toBe("Attachment")
  })
  it("does not reuse matching row and read data outside the active graph", async () => {
    fixture.rows[0] = { ...fixture.rows[0], kgId: "other-graph" }
    fixture.read = {
      ...fixture.read!,
      artifact: { ...fixture.read!.artifact, kgId: "other-graph" },
    }
    expect(await openRowDetails("Selected clip")).toBe("Attachment")
  })
  it.each(["owner", "agent", "graph"])(
    "does not reuse selected read metadata from another %s context",
    async (context) => {
      const current = fixture.read!
      fixture.read = {
        ...current,
        artifact: {
          ...current.artifact,
          ...(context === "owner"
            ? { userId: "other-owner" }
            : context === "agent"
              ? { agentId: "other-agent" }
              : { kgId: "other-graph" }),
        },
      }
      expect(await openRowDetails("Selected clip")).toBe("Attachment")
    }
  )
})
