import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2SearchSurface from "./V2SearchSurface"

const mocks = vi.hoisted(() => ({
  isDesktop: true,
  openNewChat: vi.fn(),
  openSearch: vi.fn(),
  query: "",
  quickSearchProps: [] as Array<Record<string, unknown>>,
}))

// QuickSearch reaches @tanstack/solid-store through the hotkey binding, which
// this environment cannot resolve. NewChat.test.tsx mocks it for the same
// reason; the surface's job is to mount it correctly, not to re-test it.
vi.mock("@/components/QuickSearch", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.quickSearchProps.push(props)
    return <div data-testid="quick-search">Quick search palette</div>
  },
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: mocks.openNewChat,
    openSearch: mocks.openSearch,
    searchQuery: () => mocks.query,
    searchFocusRequest: () => 0,
    searchFilter: () => "all",
    setSearchFilter: vi.fn(),
    setSearchQuery: vi.fn(),
  }),
}))

describe("V2 search surface", () => {
  afterEach(() => {
    mocks.isDesktop = true
    mocks.query = ""
    mocks.quickSearchProps = []
    mocks.openNewChat.mockReset()
    vi.clearAllMocks()
  })

  // The prior surface filtered already-loaded sessions and artifacts client
  // side and never queried memories or subjects. It now delegates to the same
  // palette prod uses, which searches them through useUnifiedMemorySearch.
  it("hosts the real search palette in surface presentation", () => {
    render(() => <V2SearchSurface />)

    expect(screen.getByTestId("quick-search")).toBeInTheDocument()
    expect(mocks.quickSearchProps[0]).toMatchObject({
      presentation: "surface",
      isOpen: true,
    })
  })

  // Widescreen previously rendered no input at all: the surface only mounted
  // its controls on mobile and relied on a sidebar field that is not always
  // present. The palette carries its own input at every breakpoint.
  it("mounts the palette on widescreen as well as narrow", () => {
    mocks.isDesktop = true
    const desktop = render(() => <V2SearchSurface />)
    expect(screen.getByTestId("quick-search")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back to chats" })
    ).not.toBeInTheDocument()
    desktop.unmount()

    mocks.isDesktop = false
    render(() => <V2SearchSurface />)
    expect(screen.getByTestId("quick-search")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to chats" })
    ).toBeInTheDocument()
  })

  it("carries a staged term into the palette", () => {
    mocks.query = "quarterly plan"

    render(() => <V2SearchSurface />)

    expect(mocks.quickSearchProps[0]).toMatchObject({
      initialQuery: "quarterly plan",
    })
  })

  it("returns to chats from the mobile back affordance", () => {
    mocks.isDesktop = false

    render(() => <V2SearchSurface />)
    fireEvent.click(screen.getByRole("button", { name: "Back to chats" }))

    expect(mocks.openNewChat).toHaveBeenCalled()
  })
})
