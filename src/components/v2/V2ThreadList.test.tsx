import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2ThreadList from "./V2ThreadList"

const BASE_SESSIONS = [
  {
    id: "chat-1",
    type: "chat",
    title: "Roadmap",
    status: "active",
    updatedAt: "2026-07-20T12:00:00Z",
  },
  {
    id: "source-1",
    type: "external",
    title: "Telegram",
    status: "connected",
    updatedAt: "2026-07-20T12:00:00Z",
  },
]

const mocks = vi.hoisted(() => ({
  openMainAgent: vi.fn(),
  openThread: vi.fn(),
  sessions: [] as unknown[],
}))
mocks.sessions = BASE_SESSIONS

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    isError: () => false,
    isPending: () => false,
    sessions: () => mocks.sessions,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
}))

vi.mock("@/components/v2/V2CreateSheet", () => ({
  default: (props: { variant?: string }) => (
    <button type="button" aria-label="Create" data-variant={props.variant} />
  ),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
  }),
}))

describe("V2ThreadList", () => {
  it("owns chats without a second creation entry point", () => {
    render(() => <V2ThreadList />)

    expect(screen.getByText("Chats")).toBeInTheDocument()
    expect(screen.queryByLabelText("New agent")).not.toBeInTheDocument()
    expect(screen.queryByText("Agents")).not.toBeInTheDocument()
    // The desktop sidebar owns New chat; generic creation stays out of its
    // directory and with the surface that owns the object being created.
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull()
  })

  it("carries its own Create when it is the whole Chats surface", () => {
    // On mobile this directory *is* the Chats surface — no sidebar in sight —
    // so Create has to be reachable right here rather than behind the drawer.
    render(() => <V2ThreadList showCreate />)

    const create = screen.getByRole("button", { name: "Create" })
    expect(create).toHaveAttribute("data-variant", "compact")
    expect(create.closest("header")).toBeTruthy()
  })

  it("separates connected sources from chat conversations", () => {
    render(() => <V2ThreadList />)

    expect(
      screen.getByRole("region", { name: "Connections" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Telegram" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Roadmap.*Updated/ })
    ).toBeInTheDocument()

    const telegram = screen.getByRole("button", { name: "Telegram" })
    expect(
      telegram.querySelector('[data-source-kind="telegram"]')
    ).toBeInTheDocument()
    fireEvent.click(telegram)
    expect(mocks.openThread).toHaveBeenCalledWith("source-1")
  })

  it("keeps Search-card sessions out of the ordinary Chats directory", () => {
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "search-card-1",
        type: "chat",
        title: "Search",
        status: "active",
        updatedAt: "2026-08-21T12:00:00Z",
        metadata: { searchCard: { version: 1, state: "active" } },
      },
    ]
    try {
      render(() => <V2ThreadList />)

      expect(screen.queryByRole("button", { name: /Search/ })).toBeNull()
      expect(
        screen.getByRole("button", { name: /Roadmap.*Updated/ })
      ).toBeInTheDocument()
    } finally {
      mocks.sessions = BASE_SESSIONS
    }
  })

  it("folds connector-backed threads into one folder per service", () => {
    // Connector threads carry metadata.provider (from #2185/#2236); one
    // Telegram account can contribute dozens of chats, so they group under a
    // collapsible folder instead of flooding the pane. Sources with no
    // provider stay in the loose chip row.
    mocks.sessions = [
      ...BASE_SESSIONS,
      {
        id: "tg-1",
        type: "external",
        title: "Mom",
        status: "connected",
        updatedAt: "2026-07-21T12:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
      {
        id: "tg-2",
        type: "external",
        title: "Design group",
        status: "connected",
        updatedAt: "2026-07-20T09:00:00Z",
        metadata: { provider: "telegram", connector: "Telegram" },
      },
    ]
    try {
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
      render(() => <V2ThreadList />)

      const folder = screen.getByRole("button", {
        name: (accessibleName) =>
          accessibleName.includes("Telegram") && accessibleName.includes("2"),
      })
      expect(folder).toHaveAttribute("aria-expanded", "true")
      expect(screen.getByRole("button", { name: /Mom/ })).toBeInTheDocument()

      // Collapsing hides the folder's threads and persists across renders.
      fireEvent.click(folder)
      expect(folder).toHaveAttribute("aria-expanded", "false")
      expect(screen.queryByRole("button", { name: /Mom/ })).toBeNull()

      // Opening a folder thread routes like any other conversation.
      fireEvent.click(folder)
      fireEvent.click(screen.getByRole("button", { name: /Mom/ }))
      expect(mocks.openThread).toHaveBeenCalledWith("tg-1")

      // The connector threads do NOT leak into the loose chip row or the
      // regular conversation list.
      expect(screen.queryByRole("button", { name: "Mom" })).toBeNull()
    } finally {
      mocks.sessions = BASE_SESSIONS
      localStorage.removeItem("ditto:sidebar:collapsed-connector-folders")
    }
  })

  it("does not add a stray scrollbar marker below connected sources", () => {
    const { container } = render(() => <V2ThreadList />)
    expect(container.querySelector(".v2-source-scroll-indicator")).toBeNull()
  })

  it("maps a vertical mouse wheel to the horizontal source rail", () => {
    const { container } = render(() => <V2ThreadList />)
    const sourceFilters =
      container.querySelector<HTMLDivElement>(".v2-source-filters")
    expect(sourceFilters).not.toBeNull()

    let scrollLeft = 0
    Object.defineProperties(sourceFilters!, {
      clientWidth: { configurable: true, value: 200 },
      scrollLeft: {
        configurable: true,
        get: () => scrollLeft,
        set: (value: number) => {
          scrollLeft = value
        },
      },
      scrollWidth: { configurable: true, value: 400 },
    })

    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    })
    sourceFilters!.dispatchEvent(wheelEvent)

    expect(scrollLeft).toBe(40)
    expect(wheelEvent.defaultPrevented).toBe(true)

    scrollLeft = 200
    const edgeWheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    })
    sourceFilters!.dispatchEvent(edgeWheelEvent)

    expect(scrollLeft).toBe(200)
    expect(edgeWheelEvent.defaultPrevented).toBe(false)
  })
})
