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
  createSignal,
  onCleanup,
  onMount,
  Suspense,
} from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import V2MobileAppMenu from "./V2MobileAppMenu"

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  quickSearch: vi.fn(),
  settings: vi.fn(),
  primary: vi.fn(),
  activeWorkspace: vi.fn(),
  error: vi.fn(),
  isPending: vi.fn(),
  selectWorkspace: vi.fn(),
  sharedWorkspaces: vi.fn(),
  workspaces: vi.fn(),
  accountPending: undefined as Promise<string> | undefined,
  coordinatorPending: undefined as Promise<string> | undefined,
}))

vi.mock("@/hooks/useWorkspaceDirectory", async () => ({
  ...(await vi.importActual<typeof import("@/hooks/useWorkspaceDirectory")>(
    "@/hooks/useWorkspaceDirectory"
  )),
  useWorkspaceDirectory: () => mocks,
}))
vi.mock("@/components/v2/V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({ openQuickSearch: mocks.quickSearch }),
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
vi.mock("@/hooks/useHomeScreen", () => ({ mainSurface: () => "chat" }))
vi.mock("@/components/v2/V2ProfileMenu", () => ({
  useV2ProfileIdentity: () => {
    const [name] = createResource(() => mocks.accountPending ?? "Rowan Ellis")
    return { name, detail: () => "@rowan", initials: () => "RE" }
  },
}))
vi.mock("@/components/v2/V2CreateSheet", () => ({
  default: () => <button>Create</button>,
}))
vi.mock("@/components/v2/V2ChatContactsSidebar", () => ({
  default: (props: { onNavigate: () => void }) => (
    <>
      <div class="v2-chat-contacts__toolbar">
        <button>Create</button>
      </div>
      <button onClick={props.onNavigate}>Owned chat</button>
    </>
  ),
}))

const personal: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "",
  isMain: true,
  appID: "",
  canRead: true,
  canWrite: true,
  name: "",
  owned: true,
  isCompanyMain: false,
  graphSlug: "",
  mode: "personal",
  role: "owner",
}
const research: AccessibleKnowledgeGraph = {
  ...personal,
  alias: "research",
  kgID: "app_research_user",
  isMain: false,
  appID: "research",
  name: "Research Space",
}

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

async function openSpaces() {
  const trigger = screen.getByRole("button", {
    name: "Space: Main Memory. Activate to switch Spaces.",
  })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  return screen.findByRole("menu")
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.accountPending = undefined
  mocks.coordinatorPending = undefined
  const [active, setActive] = createSignal(personal)
  mocks.activeWorkspace.mockImplementation(active)
  mocks.error.mockReturnValue(null)
  mocks.isPending.mockReturnValue(false)
  mocks.sharedWorkspaces.mockReturnValue([])
  mocks.workspaces.mockReturnValue([personal, research])
  mocks.selectWorkspace.mockImplementation(setActive)
})
afterEach(() => cleanup())

describe("mobile unified navigation", () => {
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
    ).toEqual(["Account settings", "Settings"])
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
    resolve("writing")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Settings" })).toBeVisible()
    )
    expect(container.querySelector("#main-content")).toBe(main)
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
    ).toEqual(["Folders", "Social", "Temporary"])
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

  it("allows the real portaled Space picker to finish without closing its drawer", async () => {
    render(() => <TrappedMenu />)
    const dialog = screen.getByRole("dialog", { name: "App menu" })
    const menu = await openSpaces()
    expect(menu.closest("[inert]")).toBeNull()
    const choice = within(menu).getByRole("menuitem", {
      name: /Research Space/,
    })
    choice.focus()
    expect(choice).toHaveFocus()
    await fireEvent.pointerDown(choice, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(choice, { button: 0, pointerType: "mouse" })
    await fireEvent.click(choice)
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(research)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(mocks.close).not.toHaveBeenCalled()
    expect(dialog.isConnected).toBe(true)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Space: Research Space/ })
      ).toHaveFocus()
    )
  })

  it("Escape dismisses the Space picker before the containing app menu", async () => {
    render(() => <TrappedMenu />)
    const menu = await openSpaces()
    menu.focus()
    await fireEvent.keyDown(menu, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(mocks.close).not.toHaveBeenCalled()
    await fireEvent.keyDown(
      screen.getByRole("button", { name: "Close app menu" }),
      { key: "Escape" }
    )
    expect(mocks.close).toHaveBeenCalledOnce()
  })
})
