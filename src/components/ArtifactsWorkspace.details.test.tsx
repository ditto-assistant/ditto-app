import { createSignal, Show } from "solid-js"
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
import {
  ArtifactBody,
  ArtifactsWorkspace,
  HippiusBucketArtifactViewer,
} from "./ArtifactsModal"

const fixture = vi.hoisted(() => ({
  download: vi.fn().mockResolvedValue("parity-image.png"),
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
vi.mock("@/components/artifacts/ArtifactAudioPlayer", () => ({
  default: (
    props: import("@/components/artifacts/ArtifactAudioPlayer").ArtifactAudioPlayerProps
  ) => (
    <section aria-label="Audio preview">
      <span data-testid="audio-target">
        {props.agentId}/{props.artifactId}
      </span>
      <Show when={props.canDownload && props.onDownload}>
        <button type="button" onClick={() => props.onDownload?.()}>
          Download
        </button>
      </Show>
    </section>
  ),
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
    download: fixture.download,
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
  fixture.download.mockClear()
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
  vi.unstubAllGlobals()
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

it.each(
  [false, true].flatMap((desktop) =>
    ["png", "wav", "bin", "wav-viewer"].map((type) => ({ desktop, type }))
  )
)(
  "downloads the saved storage artifact while keeping the bucket preview identity ($type, desktop=$desktop)",
  async ({ desktop, type: scenario }) => {
    const type = scenario === "wav-viewer" ? "wav" : scenario
    const canDownloadAudio = scenario !== "wav-viewer"
    if (desktop) vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const native = {
      ...file("11111111-1111-4111-8111-111111111111", "Parity image"),
      agentId: "main",
      path: `parity-file.${type}`,
      storageKey: `ditto/main/parity-file.${type}`,
      fileType: type,
      contentType:
        type === "png"
          ? "image/png"
          : type === "wav"
            ? "audio/wav"
            : "application/octet-stream",
      fileURL: `https://s3.hippius.com/parity-file.${type}`,
      downloadURL: `https://s3.hippius.com/parity-file.${type}`,
    }
    const display = {
      ...native,
      id: "hippius:bucket:ditto/main/parity-image.png",
      agentId: "hippius:bucket",
      path: `ditto/main/${native.path}`,
    }
    const open = vi.fn()
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <HippiusBucketArtifactViewer
          bucket={{
            id: "bucket",
            name: "Storage",
            bucket: "storage",
            endpoint: "https://s3.hippius.com",
            region: "decentralized",
            enabled: true,
            default: true,
            credentialState: "ready",
            teleportMirror: false,
          }}
          artifact={display}
          nativeArtifact={native}
          canDownloadAudio={canDownloadAudio}
          read={null}
          content=""
          loading={false}
          error={null}
          ensuringArtifact={false}
          showOpenAction={true}
          deleting={false}
          confirmDelete={false}
          onOpen={open}
          onDelete={vi.fn()}
          onCancelDelete={vi.fn()}
          onRetry={vi.fn()}
          onEnsureArtifact={async () => native}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>
    ))
    if (scenario === "wav-viewer") {
      expect(screen.queryByRole("button", { name: "Download file" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Download" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Open" })).toBeNull()
      expect(screen.getByTestId("audio-target")).toHaveTextContent(
        `${native.agentId}/${native.id}`
      )
      expect(fixture.download).not.toHaveBeenCalled()
      return
    }
    await fireEvent.click(screen.getByRole("button", { name: "Download file" }))
    await waitFor(() => expect(fixture.download).toHaveBeenCalledOnce())
    expect(fixture.download.mock.calls[0][0]).toMatchObject({
      id: native.id,
      agentId: "main",
    })
    expect(fixture.download.mock.calls[0][0].id).not.toBe(display.id)
    expect(screen.getByText(display.path, { exact: true })).toBeInTheDocument()
    if (type === "wav") {
      expect(screen.getByTestId("audio-target")).toHaveTextContent(
        `${native.agentId}/${native.id}`
      )
      expect(screen.queryByRole("button", { name: "Open file" })).toBeNull()
    }
    if (type !== "png") {
      await fireEvent.click(screen.getByRole("button", { name: "Download" }))
      await waitFor(() => expect(fixture.download).toHaveBeenCalledTimes(2))
      expect(fixture.download.mock.calls[1][0]).toMatchObject({
        id: native.id,
        agentId: "main",
      })
      if (desktop || type === "wav")
        expect(screen.queryByRole("button", { name: "Open file" })).toBeNull()
      else
        expect(
          screen.getByRole("button", { name: "Open file" })
        ).toBeInTheDocument()
    }
    if (desktop)
      expect(screen.queryByRole("button", { name: "Open" })).toBeNull()
    else {
      await fireEvent.click(screen.getByRole("button", { name: "Open" }))
      expect(open).toHaveBeenCalledOnce()
    }
  }
)

it.each(["bin", "wav"])(
  "does not request content for an unadopted bucket %s",
  (type) => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const display = {
      ...file(`hippius:bucket:loose.${type}`, "Loose file"),
      fileType: type,
      contentType: type === "wav" ? "audio/wav" : "application/octet-stream",
      fileURL: `https://s3.hippius.com/loose.${type}`,
    }
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ArtifactBody
          artifact={display}
          downloadSource={null}
          readLoading={false}
          readError={null}
          viewMode="preview"
          content=""
          setContent={vi.fn()}
          onSave={vi.fn()}
          canEdit={false}
          editorRestoreToken={0}
          imageHydrationToken={0}
          editorFocusToken={0}
          twoPane
        />
      </QueryClientProvider>
    ))
    if (type === "wav") {
      expect(screen.queryByTestId("audio-target")).toBeNull()
      expect(screen.queryByRole("button", { name: "Download" })).toBeNull()
    } else {
      const button = screen.getByRole("button", { name: "Download" })
      expect(button).toBeDisabled()
      fireEvent.click(button)
    }
    expect(fixture.download).not.toHaveBeenCalled()
  }
)

it("tracks saved audio identity through removal and replacement", async () => {
  const display = {
    ...file("hippius:bucket:clip.wav", "Clip"),
    fileType: "wav",
    contentType: "audio/wav",
  }
  const saved = { ...display, id: "saved-audio-first", agentId: "main" }
  const replacement = {
    ...saved,
    id: "saved-audio-second",
    agentId: "agent-second",
  }
  const [source, setSource] = createSignal<AgentArtifact | null>(saved)
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ArtifactBody
        artifact={display}
        downloadSource={source()}
        readLoading={false}
        readError={null}
        viewMode="preview"
        content=""
        setContent={vi.fn()}
        onSave={vi.fn()}
        canEdit={false}
        canDownloadAudio={true}
        editorRestoreToken={0}
        imageHydrationToken={0}
        editorFocusToken={0}
        twoPane
      />
    </QueryClientProvider>
  ))
  expect(screen.getByTestId("audio-target")).toHaveTextContent(
    "main/saved-audio-first"
  )
  setSource(null)
  await waitFor(() => expect(screen.queryByTestId("audio-target")).toBeNull())
  expect(fixture.download).not.toHaveBeenCalled()
  setSource(replacement)
  await waitFor(() =>
    expect(screen.getByTestId("audio-target")).toHaveTextContent(
      "agent-second/saved-audio-second"
    )
  )
  await fireEvent.click(screen.getByRole("button", { name: "Download" }))
  expect(fixture.download).toHaveBeenCalledExactlyOnceWith(replacement)
})
