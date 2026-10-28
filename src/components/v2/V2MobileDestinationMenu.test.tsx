import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MainSurface } from "@/hooks/useHomeScreen"
import { V2_PRIMARY_DESTINATIONS } from "@/lib/v2Shell"
import V2MobileDestinationMenu from "./V2MobileDestinationMenu"

const state = vi.hoisted(() => ({
  surface: (): MainSurface => "chat",
  tasksView: () => "tasks",
  codeThread: () => null as string | null,
  openPrimary: vi.fn(),
  openArchive: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => state.surface(),
  agentTasksView: () => state.tasksView(),
}))
vi.mock("@/lib/codeThreads", () => ({
  activeCodeThreadId: () => state.codeThread(),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openPrimary: state.openPrimary,
    openArchive: state.openArchive,
  }),
}))

let setSurface: (surface: MainSurface) => void
const press = async (element: Element) => {
  await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
  await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
  await fireEvent.click(element)
}
const openMenu = async () => {
  await press(screen.getByRole("button", { name: /^Switch app section:/ }))
  return screen.findByRole("menu")
}
beforeEach(() => {
  vi.clearAllMocks()
  const [surface, update] = createSignal<MainSurface>("chat")
  state.surface = surface
  setSurface = update
  state.tasksView = () => "tasks"
  state.codeThread = () => null
})
afterEach(cleanup)

describe("V2MobileDestinationMenu", () => {
  it("keeps every primary and More destination reachable in one menu", async () => {
    render(() => <V2MobileDestinationMenu />)
    expect(
      screen.getByRole("button", { name: "Switch app section: Chats" })
    ).toHaveTextContent("Chats")
    await openMenu()
    for (const item of V2_PRIMARY_DESTINATIONS)
      expect(screen.getByRole("menuitem", { name: item.label })).toBeVisible()
    for (const name of ["Friends", "Temporary chat", "Archive"])
      expect(screen.getByRole("menuitem", { name })).toBeVisible()
    expect(screen.getByRole("menuitem", { name: "Chats" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(screen.getByRole("menuitem", { name: "Code" })).not.toHaveAttribute(
      "aria-current"
    )
  })

  it.each([
    ["Chats", "chats"],
    ["Code", "code"],
    ["Library", "files"],
    ["Customize", "ai"],
    ["Friends", "friends"],
    ["Temporary chat", "temporary"],
  ])(
    "selects %s through the coordinator and closes the parent navigation",
    async (name, id) => {
      const onNavigate = vi.fn()
      render(() => <V2MobileDestinationMenu onNavigate={onNavigate} />)
      await openMenu()
      await press(screen.getByRole("menuitem", { name }))
      expect(state.openPrimary).toHaveBeenCalledExactlyOnceWith(id)
      expect(onNavigate).toHaveBeenCalledOnce()
      expect(state.openPrimary.mock.invocationCallOrder[0]).toBeLessThan(
        onNavigate.mock.invocationCallOrder[0]
      )
      expect(state.openArchive).not.toHaveBeenCalled()
    }
  )

  it("preserves the existing Archive route through the coordinator", async () => {
    setSurface("archived")
    const onNavigate = vi.fn()
    render(() => <V2MobileDestinationMenu onNavigate={onNavigate} />)
    expect(
      screen.getByRole("button", { name: "Switch app section: Archive" })
    ).toBeVisible()
    await openMenu()
    expect(screen.getByRole("menuitem", { name: "Archive" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(screen.getByRole("menuitem", { name: "Chats" })).not.toHaveAttribute(
      "aria-current"
    )
    await press(screen.getByRole("menuitem", { name: "Archive" }))
    expect(state.openArchive).toHaveBeenCalledOnce()
    expect(state.openPrimary).not.toHaveBeenCalled()
    expect(onNavigate).toHaveBeenCalledOnce()
  })

  it("reactively labels Library, Customize, Settings, and More surfaces", async () => {
    render(() => <V2MobileDestinationMenu />)
    for (const [surface, label] of [
      ["files", "Library"],
      ["connections", "Customize"],
      ["settings", "Settings"],
      ["friends", "Friends"],
      ["temporary", "Temporary chat"],
    ] as const) {
      setSurface(surface)
      expect(
        screen.getByRole("button", { name: `Switch app section: ${label}` })
      ).toHaveTextContent(label)
    }
    setSurface("connections")
    await openMenu()
    expect(screen.getByRole("menuitem", { name: "Customize" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })

  it("does not claim Chats is current while Settings is open", async () => {
    setSurface("settings")
    render(() => <V2MobileDestinationMenu />)
    await openMenu()
    for (const item of screen.getAllByRole("menuitem"))
      expect(item).not.toHaveAttribute("aria-current")
  })

  it("labels Code for a code task and Library for a task folder", () => {
    state.codeThread = () => "code-task"
    render(() => <V2MobileDestinationMenu />)
    expect(
      screen.getByRole("button", { name: "Switch app section: Code" })
    ).toBeVisible()
    setSurface("agent-tasks")
    expect(
      screen.getByRole("button", { name: "Switch app section: Library" })
    ).toBeVisible()
  })
})
