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
  clients: [] as ChatAgent[],
  routers: [] as ChatAgent[],
  openPrimary: vi.fn(),
}))

// Settings entry points read the onboarding stage, scoped to this account.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "launcher-user" }) }),
}))
vi.mock("./agentPane", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agentPane")>()),
  useAgentPaneDirectory: () => ({
    clients: () => mocks.clients,
    routers: () => mocks.routers,
    apps: () => [],
    unreadApps: () => 0,
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openPrimary: mocks.openPrimary,
    openSettings: vi.fn(),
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
  mocks.clients = []
  mocks.routers = []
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
})
