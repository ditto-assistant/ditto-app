import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import { ArtifactsWorkspace } from "./ArtifactsModal"

const api = vi.hoisted(() => ({
  rows: [] as AgentArtifact[],
  read: vi.fn(),
  update: vi.fn(),
  rename: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", async (original) => ({
  ...(await original<typeof import("@/api/agentArtifacts")>()),
  listAgentArtifactsPage: async () => ({
    items: api.rows,
    page: 1,
    pageSize: 1000,
    total: api.rows.length,
  }),
  listAgentProjectsPage: async () => ({
    items: [],
    page: 1,
    pageSize: 1000,
    total: 0,
  }),
  readAgentArtifactDetail: api.read,
  updateAgentArtifactContent: api.update,
  renameAgentArtifact: api.rename,
}))
vi.mock("@/api/artifactShares", async (original) => ({
  ...(await original<typeof import("@/api/artifactShares")>()),
  getAgentArtifactShareState: async (input: { artifactId: string }) => ({
    artifactId: input.artifactId,
    published: false,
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
    user: () => ({ uid: "owner" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: { uid: "owner", handle: "owner" } }),
}))
vi.mock("@/hooks/useActiveGraph", async (original) => ({
  ...(await original<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    status: "main",
    ready: true,
    canWrite: true,
    alias: "main",
    kgID: "",
    label: "Personal Space",
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", async (original) => ({
  ...(await original<typeof import("@/hooks/useAccessibleKnowledgeGraphs")>()),
  useSelectedKgWritable: () => () => true,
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
    viewMemory: vi.fn(),
    viewMemoryBySourcePairID: vi.fn(),
    isSourcePairLoading: () => false,
  }),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))
vi.mock("@/hooks/useExternalImageConsent", () => ({
  useExternalImageConsent: () => async () => false,
}))
vi.mock("@/hooks/useAgentJobs", async (original) => ({
  ...(await original<typeof import("@/hooks/useAgentJobs")>()),
  useAgentJobDetail: () => ({ data: undefined, isLoading: false }),
  useAgentJobEvents: () => ({ events: () => [] }),
}))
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

const FIRST = "10000000-0000-4000-8000-000000000001"
const SECOND = "10000000-0000-4000-8000-000000000002"
// Longer than the autosave delay and its idle wait.
const AFTER_AUTOSAVE_MS = 1700
const text: Record<string, string> = {}

const file = (id: string, title: string): AgentArtifact => ({
  id,
  userId: "owner",
  agentId: "main",
  path: `${title}.md`,
  title: `${title}.md`,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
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
  editable: true,
  sizeBytes: 10,
  totalLines: 1,
  createdAt: "2026-10-27T00:00:00Z",
  updatedAt: "2026-10-27T00:00:00Z",
  kgId: "",
})
const readResult = (id: string): AgentArtifactReadResult => ({
  artifact: api.rows.find((row) => row.id === id)!,
  startLine: 1,
  endLine: 1,
  totalLines: 1,
  totalBytes: 10,
  truncated: false,
  logicalLineWrapping: false,
  maxDisplayLineBytes: 0,
  hint: "",
  content: text[id],
  revision: 1,
})
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const mount = (client: QueryClient) =>
  render(() => (
    <QueryClientProvider client={client}>
      <ArtifactsWorkspace agentId="main" />
    </QueryClientProvider>
  ))
const page = () =>
  screen.queryByRole("textbox", { name: "Markdown artifact content" })
const open = async (title: string) =>
  fireEvent.click(
    await screen.findByRole("button", {
      name: new RegExp(`${title}\\.md.*Markdown`),
    })
  )
const shows = (value: string) =>
  waitFor(() => expect(page()).toHaveTextContent(value))
const type = async (value: string) => {
  page()!.innerHTML = value ? `<p>${value}</p>` : ""
  await fireEvent.input(page()!)
}
const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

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
  api.rows = [file(FIRST, "first"), file(SECOND, "second")]
  text[FIRST] = "First text"
  text[SECOND] = "Second text"
  api.read.mockReset()
  api.read.mockImplementation(async (_agent: string, id: string) =>
    readResult(id)
  )
  api.rename.mockReset()
  api.update.mockReset()
  api.update.mockImplementation(
    async (input: { artifactId: string; content: string }) => {
      text[input.artifactId] = input.content
      return {
        ...api.rows.find((row) => row.id === input.artifactId)!,
        content: input.content,
        revision: 2,
      }
    }
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("autosave in the Files window", () => {
  it("does not save one file's text or name into the next one", async () => {
    mount(newClient())
    await open("first")
    await shows("First text")
    await open("second")
    await shows("Second text")

    api.read.mockImplementation(() => new Promise(() => {}))
    await open("first")
    await wait(AFTER_AUTOSAVE_MS)

    expect(api.update).not.toHaveBeenCalled()
    expect(api.rename).not.toHaveBeenCalled()
  })

  it("still saves a document that was emptied on purpose", async () => {
    mount(newClient())
    await open("first")
    await shows("First text")
    await type("")

    await waitFor(() => expect(api.update).toHaveBeenCalledOnce(), {
      timeout: 3000,
    })
    expect(api.update.mock.calls[0][0]).toMatchObject({
      artifactId: FIRST,
      content: "",
    })
  })

  it.each(["another file is opened", "the window closes"])(
    "saves the last words to their own file when %s",
    async (leave) => {
      const view = mount(newClient())
      await open("first")
      await shows("First text")
      await type("Last words")
      if (leave === "the window closes") view.unmount()
      else await open("second")

      await waitFor(() => expect(api.update).toHaveBeenCalledOnce())
      expect(api.update.mock.calls[0][0]).toMatchObject({
        artifactId: FIRST,
        content: "Last words",
      })
    }
  )
})
