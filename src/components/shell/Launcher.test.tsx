import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import {
  clearFocusedCodeRouter,
  focusedCodeRouter,
} from "@/components/code/codeModeState"
import Launcher from "./Launcher"

const mocks = vi.hoisted(() => ({
  clients: [] as ChatAgent[],
  routers: [] as ChatAgent[],
  apps: [] as {
    provider: string
    total: number
    pinned?: number
    unread?: number
  }[],
  localServices: [] as (
    | "discord"
    | "telegram"
    | "imessage"
    | "googlemessages"
  )[],
  openPrimary: vi.fn(),
  openSettings: vi.fn(),
}))

// Settings entry points read the onboarding stage, scoped to this account.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "launcher-user" }) }),
}))
vi.mock("@/desktop/local-chat-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/desktop/local-chat-state")>()),
  get localServices() {
    return mocks.localServices
  },
}))
vi.mock("./agentPane", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agentPane")>()),
  useAgentPaneDirectory: () => ({
    clients: () => mocks.clients,
    routers: () => mocks.routers,
    apps: () => mocks.apps,
    unreadApps: () => 0,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openPrimary: mocks.openPrimary,
    openSettings: mocks.openSettings,
    openTemporaryChats: vi.fn(),
    openMemories: vi.fn(),
    openArchive: vi.fn(),
  }),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  mainSurface: () => "chats",
}))

afterEach(() => {
  cleanup()
  clearFocusedCodeRouter()
  mocks.clients = []
  mocks.routers = []
  mocks.apps = []
  mocks.localServices = []
  mocks.openPrimary.mockClear()
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

// Kobalte menus open on pointer down.
const openLauncher = async (): Promise<HTMLElement> => {
  await fireEvent.pointerDown(
    screen.getByRole("button", { name: "Apps, code and tools" }),
    { pointerType: "mouse", button: 0 }
  )
  flush()
  return screen.findByRole("menu")
}

describe("Launcher Code group", () => {
  // DITTO-2489: Router endpoints are dev work, reached from Code next to
  // Ditto Code by their name, never by the inference:<slug> title.
  it("lists Router endpoints under Code by name", async () => {
    mocks.routers = [
      ChatAgentSchema.parse({
        id: "external:inference-0b16c0000000",
        name: "inference:laptop",
        metadata: { inference: { endpointId: "ep-laptop", slug: "laptop" } },
      }),
      ChatAgentSchema.parse({
        id: "external:inference-1c27d0000000",
        name: "CI runner",
        metadata: { inference: { endpointId: "ep-ci", slug: "ci" } },
      }),
    ]
    render(() => <Launcher />)
    const menu = await openLauncher()
    const code = within(menu).getByText("Code").closest("[role=group]")
    expect(code).not.toBeNull()
    const cells = within(code as HTMLElement)
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim())
    expect(cells).toEqual(["Ditto Code", "laptop", "CI runner"])
    expect(within(menu).queryByText("inference:laptop")).toBeNull()

    // Selecting a Router opens the Code tab and focuses that Router.
    const laptopItem = within(code as HTMLElement).getByRole("menuitem", {
      name: "laptop",
    })
    await fireEvent.pointerDown(laptopItem, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.pointerUp(laptopItem, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.click(laptopItem)
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("code")
    expect(focusedCodeRouter()?.id).toBe("external:inference-0b16c0000000")
  })

  it("shows only Ditto Code when there are no Router endpoints", async () => {
    render(() => <Launcher />)
    const menu = await openLauncher()
    const code = within(menu).getByText("Code").closest("[role=group]")
    expect(
      within(code as HTMLElement)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim())
    ).toEqual(["Ditto Code"])
  })

  it("does not duplicate Discord under On this Mac when desktop channels are available", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = { channels: {} }
    mocks.apps = [{ provider: "discord", total: 0, pinned: 0, unread: 0 }]
    mocks.localServices = ["discord", "telegram", "imessage"]

    render(() => <Launcher />)
    const menu = await openLauncher()
    const appsGroup = within(menu).getByText("Apps").closest("[role=group]")
    expect(appsGroup).not.toBeNull()
    expect(within(appsGroup as HTMLElement).getByText("Discord")).toBeTruthy()

    const localGroup = within(menu)
      .getByText("On this Mac")
      .closest("[role=group]")
    expect(localGroup).not.toBeNull()
    const localItems = within(localGroup as HTMLElement)
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim())
    expect(localItems).toEqual(["Telegram on this Mac", "iMessage on this Mac"])
    expect(within(menu).queryByText(/Discord on this Mac/i)).toBeNull()
  })

  it("offers Settings under Tools and calls openSettings and onNavigate", async () => {
    mocks.openSettings.mockClear()
    const onNavigate = vi.fn()
    render(() => <Launcher onNavigate={onNavigate} />)
    const menu = await openLauncher()
    const toolsGroup = within(menu).getByText("Tools").closest("[role=group]")
    expect(toolsGroup).not.toBeNull()
    const settingsItem = within(toolsGroup as HTMLElement).getByRole(
      "menuitem",
      { name: "Settings" }
    )
    expect(settingsItem).toBeVisible()
    await fireEvent.pointerDown(settingsItem, {
      pointerType: "mouse",
      button: 0,
    })
    flush()
    await fireEvent.pointerUp(settingsItem, {
      pointerType: "mouse",
      button: 0,
    })
    flush()
    await fireEvent.click(settingsItem)
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
  })

  it("applies mobile-home clearance class when rendered in mobileHome mode", async () => {
    render(() => <Launcher mobileHome />)
    const menu = await openLauncher()
    expect(menu).toHaveClass(
      "floating-menu",
      "portal-scope",
      "launcher",
      "is-mobile-home-menu"
    )
  })
})
