/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SpaceAudioIngestBar } from "./SpaceAudioIngestBar"

const mocks = vi.hoisted(() => ({
  jobs: [] as Array<Record<string, unknown>>,
  enqueue: vi.fn(),
}))

vi.mock("@/api/spaceMediaIngest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/spaceMediaIngest")>()
  return {
    ...actual,
    listSpaceMediaIngestJobs: vi.fn(async () => ({ jobs: mocks.jobs })),
    enqueueSpaceMediaIngest: mocks.enqueue,
  }
})

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

function renderBar(props: {
  artifactId?: string
  kg?: string | null
  title?: string
  canManage: boolean
}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(() => (
    <QueryClientProvider client={qc}>
      <SpaceAudioIngestBar
        artifactId={props.artifactId ?? "art-1"}
        kg={props.kg ?? "app_course-1_owner123"}
        title={props.title ?? "Lesson 1"}
        canManage={props.canManage}
      />
    </QueryClientProvider>
  ))
}

describe("SpaceAudioIngestBar", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.jobs = []
    mocks.enqueue.mockResolvedValue({
      job: { id: "job-1", artifactId: "art-1", status: "queued" },
      deduplicated: false,
    })
  })

  afterEach(() => cleanup())

  it("stays hidden for non-managers (students/viewers) and personal graphs", () => {
    renderBar({ canManage: false })
    expect(
      screen.queryByTestId("space-audio-ingest-bar")
    ).not.toBeInTheDocument()
    cleanup()

    renderBar({ canManage: true, kg: "user_memories_owner123" })
    expect(
      screen.queryByTestId("space-audio-ingest-bar")
    ).not.toBeInTheDocument()
  })

  it("lets a Space admin enqueue artifact audio indexing in one click", async () => {
    renderBar({ canManage: true })

    const trigger = await screen.findByTestId("space-audio-ingest-trigger")
    fireEvent.click(trigger)
    flush()

    await waitFor(() => {
      expect(mocks.enqueue).toHaveBeenCalledWith("course-1", {
        artifactId: "art-1",
        title: "Lesson 1",
      })
    })
  })

  it("displays completed status and chunk count when indexed", async () => {
    mocks.jobs = [
      {
        id: "job-1",
        artifactId: "art-1",
        status: "completed",
        chunksSaved: 12,
      },
    ]
    renderBar({ canManage: true })

    expect(
      await screen.findByText("Indexed for Course Coach")
    ).toBeInTheDocument()
    expect(screen.getByText(/12 transcript chunks/)).toBeInTheDocument()
  })

  it("shows failed status with a retry button", async () => {
    mocks.jobs = [
      {
        id: "job-1",
        artifactId: "art-1",
        status: "failed",
        errorMessage: "temporary transcription error",
      },
    ]
    renderBar({ canManage: true })

    expect(
      await screen.findByText(/temporary transcription error/)
    ).toBeInTheDocument()
    fireEvent.click(screen.getByTestId("space-audio-ingest-retry"))
    flush()

    await waitFor(() => {
      expect(mocks.enqueue).toHaveBeenCalledWith("course-1", {
        artifactId: "art-1",
        title: "Lesson 1",
      })
    })
  })

  it("ignores stale enqueue responses if artifactId changes while in flight", async () => {
    let resolveEnqueue!: (value: {
      job: { id: string; artifactId: string; status: string }
      deduplicated: boolean
    }) => void
    mocks.enqueue.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveEnqueue = resolve
        })
    )

    const [artifactId, setArtifactId] = createSignal("art-1")
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <SpaceAudioIngestBar
          artifactId={artifactId()}
          kg="app_course-1_owner123"
          title="Lesson 1"
          canManage={true}
        />
      </QueryClientProvider>
    ))

    const trigger = await screen.findByTestId("space-audio-ingest-trigger")
    fireEvent.click(trigger)
    flush()

    setArtifactId("art-2")
    flush()

    resolveEnqueue({
      job: { id: "job-old", artifactId: "art-1", status: "completed" },
      deduplicated: false,
    })
    await Promise.resolve()
    flush()

    expect(
      screen.queryByText("Indexed for Course Coach")
    ).not.toBeInTheDocument()
  })
})
