import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2ThreadList from "./V2ThreadList"

const mocks = vi.hoisted(() => ({
  openMainAgent: vi.fn(),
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
