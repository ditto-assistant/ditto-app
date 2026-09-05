import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import V2ChatContactsSidebar from "./V2ChatContactsSidebar"

const sessions: Session[] = [
  {
    id: "roadmap",
    type: "chat",
    title: "Roadmap",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-08-28T12:00:00.000Z",
    updatedAt: "2026-08-28T12:00:00.000Z",
  },
  {
    id: "telegram-mom",
    type: "external",
    title: "Mom",
    status: "active",
    pinned: false,
    metadata: {
      provider: "telegram",
      connector: "Telegram",
      logoKey: "telegram",
    },
    createdAt: "2026-08-28T13:00:00.000Z",
    updatedAt: "2026-08-28T13:00:00.000Z",
  },
]

const mocks = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  openMainAgent: vi.fn(),
  openThread: vi.fn(),
  openSettings: vi.fn(),
  onNavigate: vi.fn(),
  viewArtifact: vi.fn(),
  fetchNextPage: vi.fn(),
  hasNextPage: false,
  streamingSessionIDs: [] as string[],
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    isError: () => false,
    isPending: () => false,
    sessions: () => sessions,
  }),
}))

vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: (id: string) => mocks.streamingSessionIDs.includes(id),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isPending: false,
    data: {
      connections: [
        {
          id: "telegram-connection",
          provider: "telegram",
          displayName: "Telegram",
          status: "active",
          agentId: "telegram-agent",
          logoKey: "telegram",
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: () => ({
    hasNextPage: mocks.hasNextPage,
    isFetchingNextPage: false,
    fetchNextPage: mocks.fetchNextPage,
    isPending: false,
    isError: false,
    data: {
      pages: [
        {
          items: [
            {
              id: "telegram-file",
              agentId: "telegram-agent",
              title: "Shared brief",
              path: "brief.md",
              artifactType: "markdown",
              fileType: "markdown",
              contentType: "text/markdown",
            },
          ],
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

describe("V2ChatContactsSidebar", () => {
  beforeEach(() => {
    mocks.activeThreadId = null
    mocks.openMainAgent.mockReset()
    mocks.openThread.mockReset()
    mocks.openSettings.mockReset()
    mocks.onNavigate.mockReset()
    mocks.viewArtifact.mockReset()
    mocks.fetchNextPage.mockReset()
    mocks.hasNextPage = false
    mocks.streamingSessionIDs = []
  })

  it("marks the contact and the chat whose reply is streaming", async () => {
    mocks.streamingSessionIDs = ["telegram-mom"]

    render(() => <V2ChatContactsSidebar />)

    const telegram = screen.getByRole("button", {
      name: "Open Telegram details",
    })
    expect(telegram).toHaveClass("is-streaming")
    expect(telegram).toHaveTextContent("Streaming")
    expect(telegram.querySelector(".v2-streaming-dot")).not.toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).not.toHaveClass("is-streaming")

    await fireEvent.click(telegram)

    const mom = screen.getByRole("button", { name: /Mom/ })
    expect(mom).toHaveClass("is-streaming")
    expect(mom).toHaveTextContent("Streaming")
  })

  it("lights up Main Ditto while its own thread is streaming", () => {
    mocks.streamingSessionIDs = ["main"]

    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).toHaveClass("is-streaming")
  })

  it("shows only chat identities at the sidebar root", () => {
    render(() => <V2ChatContactsSidebar />)

    expect(
      screen.getByRole("button", { name: "Open Main Ditto details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Telegram details" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Roadmap")).not.toBeInTheDocument()
    expect(screen.queryByText("Mom")).not.toBeInTheDocument()
  })

  it("opens contact detail without navigating, then opens a real child chat", async () => {
    render(() => <V2ChatContactsSidebar onNavigate={mocks.onNavigate} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )

    expect(
      screen.getByRole("region", { name: "Telegram details" })
    ).toBeInTheDocument()
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.onNavigate).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: /Mom/ }))

    expect(mocks.openThread).toHaveBeenCalledWith("telegram-mom")
    expect(mocks.onNavigate).toHaveBeenCalledOnce()
  })

  it("offers later artifact pages instead of claiming a filtered tab is empty", async () => {
    mocks.hasNextPage = true
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    await fireEvent.click(screen.getByRole("tab", { name: "Images" }))
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load more resources" })
    )
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
  })

  it("moves focus and selection through resource tabs with the keyboard", async () => {
    render(() => <V2ChatContactsSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Chats" }), {
      key: "ArrowRight",
    })
    expect(screen.getByRole("tab", { name: "Files" })).toHaveFocus()
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), {
      key: "End",
    })
    expect(screen.getByRole("tab", { name: "Images" })).toHaveFocus()
  })

  it("routes app settings and opens real scoped artifacts", async () => {
    render(() => <V2ChatContactsSidebar onNavigate={mocks.onNavigate} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Telegram details" })
    )

    await fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    expect(mocks.openSettings).toHaveBeenCalledWith("apps")

    await fireEvent.click(screen.getByRole("tab", { name: "Files" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Shared brief" })
    )
    expect(mocks.viewArtifact).toHaveBeenCalledWith(
      "telegram-file",
      "telegram-agent"
    )
  })
})
