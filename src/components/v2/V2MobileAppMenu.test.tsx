import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import {
  createMemo,
  createResource,
  onCleanup,
  onMount,
  Suspense,
} from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import V2MobileAppMenu from "./V2MobileAppMenu"

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  quickSearch: vi.fn(),
  settings: vi.fn(),
  primary: vi.fn(),
  openContactSurface: vi.fn(),
  closeContactSurface: vi.fn(),
  mainSurface: "chat",
  accountPending: undefined as Promise<string> | undefined,
  coordinatorPending: undefined as Promise<string> | undefined,
  chatsPending: undefined as Promise<string> | undefined,
}))

vi.mock("@/components/v2/V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({
    openQuickSearch: mocks.quickSearch,
    openContactSurface: mocks.openContactSurface,
    closeContactSurface: mocks.closeContactSurface,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => {
    if (mocks.coordinatorPending) {
      const [graph] = createResource(() => mocks.coordinatorPending)
      createMemo(() => graph())
    }
    return { openSettings: mocks.settings, openPrimary: mocks.primary }
  },
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
}))
vi.mock("@/components/v2/V2ProfileMenu", () => ({
  useV2ProfileIdentity: () => {
    const [name] = createResource(() => mocks.accountPending ?? "Rowan Ellis")
    return { name, detail: () => "@rowan", initials: () => "RE" }
  },
}))
vi.mock("@/components/v2/V2ChatContactsSidebar", () => ({
  default: (props: {
    onNavigate: () => void
    onOpenDetails: (contactId: string) => void
  }) => {
    if (mocks.chatsPending) {
      const [chats] = createResource(() => mocks.chatsPending)
      createMemo(() => chats())
    }
    return (
      <>
        <div class="v2-chat-contacts__toolbar">
          <input type="search" aria-label="Search Dittos" />
          <button>Create</button>
        </div>
        <button onClick={props.onNavigate}>Owned chat</button>
        <button onClick={() => props.onOpenDetails("app:whatsapp")}>
          WhatsApp
        </button>
      </>
    )
  },
}))

function TrappedMenu() {
  let panel!: HTMLDivElement
  onMount(() =>
    onCleanup(
      activateModalFocusTrap({ modalElement: panel, onClose: mocks.close })
    )
  )
  return (
    <div
      ref={(element) => {
        panel = element
      }}
      role="dialog"
      aria-label="App menu"
      data-modal-root="true"
      data-modal-z-index="120"
    >
      <V2MobileAppMenu onClose={mocks.close} />
    </div>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mainSurface = "chat"
  mocks.accountPending = undefined
  mocks.coordinatorPending = undefined
  mocks.chatsPending = undefined
})
afterEach(() => cleanup())

describe("mobile unified navigation", () => {
  it.each([
    ["files", "Folders"],
    ["friends", "Social"],
    ["temporary", "Temporary"],
    ["settings", "Settings"],
  ])("marks only %s as the current footer destination", (surface, label) => {
    mocks.mainSurface = surface
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    const navigation = screen.getByRole("navigation", {
      name: "Primary navigation",
    })
    expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(
      within(navigation).getByRole("button", { name: label })
    ).toHaveAttribute("aria-current", "page")
  })

  it("puts all four destinations in one footer row below account, without a Space selector", () => {
    const { container } = render(() => (
      <V2MobileAppMenu onClose={mocks.close} />
    ))
    expect(screen.queryByRole("region", { name: "Spaces" })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Space:/ })).toBeNull()
    expect(container.querySelector(".v2-workspace-context")).toBeNull()
    const body = container.querySelector(".v2-mobile-app-menu__body")!
    const pinned = container.querySelector<HTMLElement>(
      ".v2-mobile-app-menu__navigation"
    )!
    const footer = container.querySelector(".v2-mobile-app-menu__footer")!
    expect(body.nextElementSibling).toBe(footer)
    expect(footer).toContainElement(pinned)
    const account = screen.getByRole("button", { name: "Account settings" })
    expect(account.nextElementSibling).toBe(pinned)
    expect(body).toContainElement(screen.getByRole("region", { name: "Chats" }))
    expect(pinned).toContainElement(
      screen.getByRole("navigation", { name: "Primary navigation" })
    )
    expect(pinned).toContainElement(
      screen.getByRole("button", { name: "Settings" })
    )
    expect(container.querySelector(".v2-mobile-app-menu__actions")).toBeNull()
    expect(
      [...container.querySelectorAll("button, input")].map(
        (element) => element.getAttribute("aria-label") || element.textContent
      )
    ).toEqual([
      "Search everything",
      "Close app menu",
      "Search Dittos",
      "Create",
      "Owned chat",
      "WhatsApp",
      "Account settings",
      "Folders",
      "Social",
      "Temporary",
      "Settings",
    ])
  })

  it("keeps Create only in the directory toolbar, not the footer", () => {
    const { container } = render(() => (
      <V2MobileAppMenu onClose={mocks.close} />
    ))
    const create = screen.getAllByRole("button", { name: "Create" })
    expect(create).toHaveLength(1)
    expect(create[0].closest(".v2-chat-contacts__toolbar")).not.toBeNull()
    const footer = container.querySelector<HTMLElement>(
      ".v2-mobile-app-menu__footer"
    )!
    expect(
      within(footer)
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") || button.textContent
        )
    ).toEqual([
      "Account settings",
      "Folders",
      "Social",
      "Temporary",
      "Settings",
    ])
  })

  it("contains navigation hook suspension without hiding the main stage or close control", async () => {
    let resolve!: (value: string) => void
    mocks.coordinatorPending = new Promise((done) => {
      resolve = done
    })
    const { container } = render(() => (
      <Suspense fallback={<p>Outer loading</p>}>
        <main id="main-content">Retained conversation</main>
        <V2MobileAppMenu onClose={mocks.close} />
      </Suspense>
    ))
    const main = container.querySelector("#main-content")
    expect(main).toBeInTheDocument()
    expect(screen.queryByText("Outer loading")).toBeNull()
    expect(screen.getByRole("button", { name: "Close app menu" })).toBeVisible()
    const search = screen.getByRole("searchbox", { name: "Search Dittos" })
    search.focus()
    const loading = screen.getByRole("status", { name: "Loading navigation…" })
    expect(loading.closest(".v2-mobile-app-menu__navigation")).not.toBeNull()
    resolve("writing")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Settings" })).toBeVisible()
    )
    expect(container.querySelector("#main-content")).toBe(main)
    expect(screen.getByRole("searchbox", { name: "Search Dittos" })).toBe(
      search
    )
    expect(search).toHaveFocus()
  })
  it("preserves the hierarchy and closes only on destination or chat selection", async () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    const navigation = screen.getByRole("navigation", {
      name: "Primary navigation",
    })
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Folders", "Social", "Temporary", "Settings"])
    expect(
      within(navigation).queryByRole("button", { name: "Chats" })
    ).toBeNull()
    await fireEvent.click(
      within(navigation).getByRole("button", { name: "Folders" })
    )
    expect(mocks.primary).toHaveBeenCalledWith("files")
    expect(mocks.close).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: "Owned chat" }))
    expect(mocks.close).toHaveBeenCalledTimes(2)
    expect(mocks.closeContactSurface).toHaveBeenCalledOnce()
  })

  it("hands a selected contact to the main surface before leaving the drawer", async () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)

    await fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }))

    expect(mocks.close).toHaveBeenCalledOnce()
    expect(mocks.openContactSurface).toHaveBeenCalledWith("app:whatsapp")
    expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.openContactSurface.mock.invocationCallOrder[0]
    )
  })

  it("routes account and Settings to actual surfaces, and Search to the palette", async () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Account settings" })
    )
    expect(mocks.settings).toHaveBeenLastCalledWith("general")
    await fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    expect(mocks.settings).toHaveBeenLastCalledWith()
    await fireEvent.click(
      screen.getByRole("button", { name: "Search everything" })
    )
    expect(mocks.quickSearch).toHaveBeenCalledOnce()
    expect(mocks.close).toHaveBeenCalledTimes(3)
    expect(mocks.close.mock.invocationCallOrder[2]).toBeLessThan(
      mocks.quickSearch.mock.invocationCallOrder[0]
    )
  })

  it("keeps controls and the main node mounted while account data is cold", async () => {
    let resolve!: (value: string) => void
    mocks.accountPending = new Promise((done) => {
      resolve = done
    })
    const { container } = render(() => (
      <Suspense fallback={<p>Outer loading</p>}>
        <main id="main-content">
          <input aria-label="Draft" value="Keep this" />
        </main>
        <V2MobileAppMenu onClose={mocks.close} />
      </Suspense>
    ))
    const main = container.querySelector("#main-content")!
    expect(screen.getByText("Loading account…")).toBeVisible()
    expect(screen.getByRole("button", { name: "Close app menu" })).toBeVisible()
    expect(screen.getByRole("region", { name: "Chats" })).toBeVisible()
    expect(screen.queryByText("Outer loading")).toBeNull()
    resolve("Rowan Ellis")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Account settings" })
      ).toHaveTextContent("Rowan Ellis")
    )
    expect(main.isConnected).toBe(true)
    expect(container.querySelector("#main-content")).toBe(main)
  })

  it("keeps pinned navigation and the footer mounted while the chat directory loads", async () => {
    let resolve!: (value: string) => void
    mocks.chatsPending = new Promise((done) => {
      resolve = done
    })
    render(() => (
      <Suspense fallback={<p>Outer loading</p>}>
        <V2MobileAppMenu onClose={mocks.close} />
      </Suspense>
    ))
    expect(screen.getByText("Loading chats…")).toBeVisible()
    expect(screen.queryByText("Outer loading")).toBeNull()
    const folders = screen.getByRole("button", { name: "Folders" })
    const settings = screen.getByRole("button", { name: "Settings" })
    folders.focus()
    resolve("loaded")
    await screen.findByRole("button", { name: "Owned chat" })
    expect(screen.getByRole("button", { name: "Folders" })).toBe(folders)
    expect(screen.getByRole("button", { name: "Settings" })).toBe(settings)
    expect(folders).toHaveFocus()
  })

  it("traps focus across the reordered controls and lets Escape close the app menu", async () => {
    render(() => <TrappedMenu />)
    const search = screen.getByRole("button", { name: "Search everything" })
    const settings = screen.getByRole("button", { name: "Settings" })
    await waitFor(() => expect(search).toHaveFocus())
    settings.focus()
    await fireEvent.keyDown(settings, { key: "Tab" })
    expect(search).toHaveFocus()
    await fireEvent.keyDown(search, { key: "Tab", shiftKey: true })
    expect(settings).toHaveFocus()
    await fireEvent.keyDown(settings, { key: "Escape" })
    expect(mocks.close).toHaveBeenCalledOnce()
  })
})
