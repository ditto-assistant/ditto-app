import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2ThreadList from "./V2ThreadList"

const mocks = vi.hoisted(() => ({
  openMainAgent: vi.fn(),
  openNewChat: vi.fn(),
  openThread: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    isError: () => false,
    isPending: () => false,
    sessions: () => [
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
    ],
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
    openNewChat: mocks.openNewChat,
    openThread: mocks.openThread,
  }),
}))

describe("V2ThreadList", () => {
  it("keeps chat creation with the chat directory", async () => {
    render(() => <V2ThreadList />)

    expect(screen.getByText("Chats")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "New chat" }))
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText("New agent")).not.toBeInTheDocument()
    expect(screen.queryByText("Agents")).not.toBeInTheDocument()
    // Inside a sidebar the command area already owns Create, so the directory
    // must not add a second one.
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
      screen.getByRole("button", { name: /Roadmap.*Ditto conversation/ })
    ).toBeInTheDocument()

    const telegram = screen.getByRole("button", { name: "Telegram" })
    expect(
      telegram.querySelector('[data-source-kind="telegram"]')
    ).toBeInTheDocument()
    fireEvent.click(telegram)
    expect(mocks.openThread).toHaveBeenCalledWith("source-1")
  })

  it("expands and tracks the connected-source scroll indicator before settling", () => {
    vi.useFakeTimers()
    const { container } = render(() => <V2ThreadList />)
    const sourceFilters =
      container.querySelector<HTMLDivElement>(".v2-source-filters")
    expect(sourceFilters).not.toBeNull()

    Object.defineProperties(sourceFilters!, {
      clientWidth: { configurable: true, value: 200 },
      scrollLeft: { configurable: true, value: 50, writable: true },
      scrollWidth: { configurable: true, value: 400 },
    })

    fireEvent.scroll(sourceFilters!)

    const indicator = container.querySelector<HTMLElement>(
      ".v2-source-scroll-indicator"
    )
    expect(indicator).not.toBeNull()
    expect(indicator).toHaveClass("is-active")
    expect(
      indicator?.style.getPropertyValue("--v2-source-scroll-progress")
    ).toBe("0.25")

    vi.advanceTimersByTime(480)

    expect(indicator).not.toHaveClass("is-active")
    expect(
      indicator?.style.getPropertyValue("--v2-source-scroll-progress")
    ).toBe("0.5")
    vi.useRealTimers()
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
