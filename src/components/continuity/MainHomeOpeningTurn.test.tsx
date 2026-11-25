import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MainHomeOpeningTurn from "./MainHomeOpeningTurn"

const mocks = vi.hoisted(() => ({
  user: { uid: "u1", displayName: "Maya Lin" } as {
    uid: string
    displayName?: string
  } | null,
  digest: null as {
    pairId: string
    text: string
    counts?: { needsYou?: number; waitingChats?: number }
  } | null,
  jobs: [] as Array<{
    id: string
    status: string
    title?: string
    prompt?: string
  }>,
  threads: [] as Array<{ id: string; title?: string }>,
  images: [] as Array<{
    id: string
    agentId?: string
    title?: string
    originalFilename?: string
    previewURL?: string
  }>,
  openThread: vi.fn(),
  viewArtifact: vi.fn(),
  requestAgentTask: vi.fn(),
  submitWhenComposerReady: vi.fn().mockResolvedValue({ status: "started" }),
  toastError: vi.fn(),
  dismissAwayDigest: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user }),
}))

vi.mock("@/lib/awayDigest", () => ({
  awayDigestMessage: () => mocks.digest,
  dismissAwayDigest: (...args: unknown[]) => mocks.dismissAwayDigest(...args),
}))

vi.mock("@/hooks/useContinueHome", () => ({
  useContinueHome: () => ({
    graph: () => ({ kgID: "", ready: true }),
    name: () => mocks.user?.displayName?.split(/\s+/)[0] ?? "",
    jobs: () => mocks.jobs,
    threads: () => mocks.threads,
    images: () => mocks.images,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: (...args: unknown[]) => mocks.requestAgentTask(...args),
}))

vi.mock("@/lib/livePromptEvents", () => ({
  submitWhenComposerReady: (...args: unknown[]) =>
    mocks.submitWhenComposerReady(...args),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: (...args: unknown[]) => mocks.toastError(...args) },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = { uid: "u1", displayName: "Maya Lin" }
  mocks.digest = null
  mocks.jobs = []
  mocks.threads = []
  mocks.images = []
})

describe("MainHomeOpeningTurn", () => {
  it("omits the cards grid when there are no jobs, threads, or photos", () => {
    const { container } = render(() => (
      <MainHomeOpeningTurn digestInFeed={() => false} />
    ))
    expect(
      screen.getByText("Hi Maya, here's where things stand.")
    ).toBeVisible()
    expect(container.querySelector("[data-home-opening-cards]")).toBeNull()
    expect(
      container.querySelectorAll("[data-home-opening-reply]").length
    ).toBeGreaterThanOrEqual(2)
  })

  it("shows away digest unless its pair is already in the feed", () => {
    mocks.digest = {
      pairId: "pair-digest-1",
      text: "Two tasks finished while you were away.",
      counts: { needsYou: 1 },
    }
    const first = render(() => (
      <MainHomeOpeningTurn digestInFeed={() => false} />
    ))
    expect(screen.getByText("While you were away")).toBeVisible()
    expect(
      screen.getByText("Two tasks finished while you were away.")
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(mocks.dismissAwayDigest).toHaveBeenCalledWith("pair-digest-1")
    first.unmount()

    render(() => (
      <MainHomeOpeningTurn digestInFeed={(id) => id === "pair-digest-1"} />
    ))
    expect(screen.queryByText("While you were away")).toBeNull()
    expect(
      screen.getByText("Hi Maya, here's where things stand.")
    ).toBeVisible()
  })

  it("renders cards, opens chats and photos, and sends tapped suggested replies", async () => {
    mocks.jobs = [
      { id: "job-1", status: "awaiting_approval", title: "Approve PR deploy" },
    ]
    mocks.threads = [{ id: "thread-1", title: "Q4 launch plan" }]
    mocks.images = [
      {
        id: "img-1",
        agentId: "main",
        title: "Architecture sketch",
        previewURL: "https://example.com/sketch.png",
      },
    ]
    const { container } = render(() => (
      <MainHomeOpeningTurn digestInFeed={() => false} />
    ))

    expect(container.querySelector("[data-home-opening-cards]")).not.toBeNull()
    expect(
      container.querySelector('[data-home-opening-card="waiting"]')
    ).not.toBeNull()
    expect(
      container.querySelector('[data-home-opening-card="threads"]')
    ).not.toBeNull()
    expect(
      container.querySelector('[data-home-opening-card="photos"]')
    ).not.toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Q4 launch plan" }))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-1")

    fireEvent.click(
      screen.getByRole("button", { name: "Open Architecture sketch" })
    )
    expect(mocks.viewArtifact).toHaveBeenCalledWith("img-1", "main")

    fireEvent.click(screen.getByRole("button", { name: "What needs my OK?" }))
    await waitFor(() =>
      expect(mocks.submitWhenComposerReady).toHaveBeenCalledWith(
        { text: "What needs my OK?", source: "suggestion" },
        { signal: expect.any(AbortSignal) }
      )
    )
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it("shows an error toast on unavailable/failed receipts, not on unmount cancellation", async () => {
    mocks.submitWhenComposerReady.mockResolvedValueOnce({
      status: "unavailable",
      reason: "The composer is not ready.",
    })
    const first = render(() => (
      <MainHomeOpeningTurn digestInFeed={() => false} />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Catch me up" }))
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "The composer is not ready."
      )
    )
    first.unmount()

    mocks.toastError.mockClear()
    mocks.submitWhenComposerReady.mockResolvedValueOnce({
      status: "cancelled",
      reason: "Live Mode ended.",
    })
    render(() => <MainHomeOpeningTurn digestInFeed={() => false} />)
    fireEvent.click(screen.getByRole("button", { name: "Catch me up" }))
    await waitFor(() =>
      expect(mocks.submitWhenComposerReady).toHaveBeenCalledTimes(2)
    )
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
