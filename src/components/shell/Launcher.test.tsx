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
import Launcher from "./Launcher"

const mocks = vi.hoisted(() => ({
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
  student: false,
  prepare: vi.fn(),
}))

vi.mock("./prepareTool", () => ({ prepareTool: mocks.prepare }))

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
    routers: () => mocks.routers,
    apps: () => mocks.apps,
    unreadApps: () => 0,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openPrimary: mocks.openPrimary,
    openTemporaryChats: vi.fn(),
    openMemories: vi.fn(),
    openArchive: vi.fn(),
  }),
}))
// The real activeGraphIsStudent reads these fields.
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    isStudent: mocks.student,
    role: mocks.student ? "student" : "owner",
  }),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  mainSurface: () => "chats",
}))

afterEach(() => {
  cleanup()
  mocks.routers = []
  mocks.apps = []
  mocks.localServices = []
  mocks.openPrimary.mockClear()
  mocks.prepare.mockClear()
  mocks.student = false
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

// Kobalte menus open on pointer down.
const openLauncher = async (): Promise<HTMLElement> => {
  await fireEvent.pointerDown(screen.getByRole("button", { name: "Tools" }), {
    pointerType: "mouse",
    button: 0,
  })
  flush()
  return screen.findByRole("menu")
}

describe("Tools launcher", () => {
  it("keeps all Router shortcuts, Chat apps and Settings out of Tools", async () => {
    mocks.routers = Array.from({ length: 43 }, (_, i) =>
      ChatAgentSchema.parse({ id: "inference:" + i, name: "router-" + i })
    )
    mocks.apps = [{ provider: "slack", total: 4, unread: 3 }]
    render(() => <Launcher />)
    const menu = await openLauncher()
    expect(within(menu).getByText("Library")).toBeVisible()
    expect(
      within(menu).queryByText(
        /router-|^Slack$|^Settings$|^Ditto Code$|^Connect apps$/
      )
    ).toBeNull()
  })

  it("prepares Code on opening Tools without navigating", async () => {
    render(() => <Launcher />)
    await openLauncher()
    expect(mocks.prepare.mock.calls).toEqual([["code"]])
    expect(mocks.openPrimary).not.toHaveBeenCalled()
  })

  it("warms bundled Temporary Chat and Memory on desktop menu open", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
    }
    render(() => <Launcher />)
    await openLauncher()
    expect(mocks.prepare.mock.calls).toEqual([
      ["code"],
      ["temporary"],
      ["memories"],
    ])
    expect(mocks.openPrimary).not.toHaveBeenCalled()
  })

  it("prepares only the pointed route without navigating", async () => {
    render(() => <Launcher />)
    const menu = await openLauncher()
    mocks.prepare.mockClear()
    await fireEvent.pointerEnter(
      within(menu).getByRole("menuitem", { name: "Library" })
    )
    expect(mocks.prepare.mock.calls).toEqual([["files"]])
    expect(mocks.openPrimary).not.toHaveBeenCalled()
  })

  it("opens Code from Tools, where the Chat/Code toggle used to be", async () => {
    render(() => <Launcher />)
    const menu = await openLauncher()
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim())
    expect(items[0]).toBe("Code")
    const code = within(menu).getByRole("menuitem", { name: "Code" })
    await fireEvent.pointerDown(code, { pointerType: "mouse", button: 0 })
    await fireEvent.pointerUp(code, { pointerType: "mouse", button: 0 })
    await fireEvent.click(code)
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("code")
  })

  it("leaves Code out of a student space's Tools", async () => {
    mocks.student = true
    render(() => <Launcher />)
    const menu = await openLauncher()
    expect(within(menu).queryByRole("menuitem", { name: "Code" })).toBeNull()
    expect(mocks.prepare).not.toHaveBeenCalledWith("code")
    expect(within(menu).getByText("Library")).toBeVisible()
  })

  it("does not duplicate Discord under On this Mac when desktop channels are available", async () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = { channels: {} }
    mocks.apps = [{ provider: "discord", total: 0, pinned: 0, unread: 0 }]
    mocks.localServices = ["discord", "telegram", "imessage"]

    render(() => <Launcher />)
    const menu = await openLauncher()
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
