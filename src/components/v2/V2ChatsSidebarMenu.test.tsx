/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { V2ChatsSidebarMenu } from "./V2ChatsSidebarMenu"

const mocks = vi.hoisted(() => ({
  organize: "by-agent" as "by-agent" | "by-app" | "one-list",
  sort: "updated" as "priority" | "updated" | "manual",
  deviceOnly: false,
  setOrganize: vi.fn(),
  setSort: vi.fn(),
  setDeviceOnly: vi.fn(),
}))

vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  useV2ChatsSidebarPrefs: () => ({
    organize: () => mocks.organize,
    sort: () => mocks.sort,
    deviceOnly: () => mocks.deviceOnly,
    setOrganize: mocks.setOrganize,
    setSort: mocks.setSort,
    setDeviceOnly: mocks.setDeviceOnly,
    manualOrder: () => [],
    seedManualOrder: vi.fn(),
    moveInManualOrder: vi.fn(),
  }),
}))

/**
 * Kobalte opens on pointerdown, not click, so a plain fireEvent.click never
 * expands the menu. Drive the real sequence a mouse produces.
 */
const press = async (element: Element) => {
  await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
  await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
  await fireEvent.click(element)
}

const openMenu = async () => {
  await press(screen.getByRole("button", { name: "Chats sidebar options" }))
  await screen.findByRole("menu")
}

const openSubmenu = async (name: string) => {
  await openMenu()
  const trigger = await screen.findByRole("menuitem", {
    name: new RegExp(name),
  })
  await press(trigger)
  return trigger
}

describe("V2ChatsSidebarMenu", () => {
  beforeEach(() => {
    mocks.organize = "by-agent"
    mocks.sort = "updated"
    mocks.deviceOnly = false
    mocks.setOrganize.mockReset()
    mocks.setSort.mockReset()
    mocks.setDeviceOnly.mockReset()
  })

  it("shows the current choice on each submenu trigger", async () => {
    mocks.organize = "one-list"
    mocks.sort = "priority"
    render(() => <V2ChatsSidebarMenu />)
    await openMenu()

    expect(
      await screen.findByRole("menuitem", { name: /Show/ })
    ).toHaveTextContent("Recents")
    expect(
      screen.getByRole("menuitem", { name: /Sort chats by/ })
    ).toHaveTextContent("Priority")
  })

  it("announces the selected organize option as a radio", async () => {
    render(() => <V2ChatsSidebarMenu />)
    await openSubmenu("Show")

    const byAgent = await screen.findByRole("menuitemradio", {
      name: "Dittos",
    })
    const byApp = screen.getByRole("menuitemradio", { name: "Apps" })
    const flat = screen.getByRole("menuitemradio", { name: "Recents" })
    expect(byAgent).toHaveAttribute("aria-checked", "true")
    expect(byApp).toHaveAttribute("aria-checked", "false")
    expect(flat).toHaveAttribute("aria-checked", "false")

    await press(byApp)
    await waitFor(() =>
      expect(mocks.setOrganize).toHaveBeenCalledWith("by-app")
    )
  })

  it("offers all three sorts and reports manual order as device-local", async () => {
    render(() => <V2ChatsSidebarMenu />)
    await openSubmenu("Sort chats by")

    for (const name of ["Priority", "Last updated", "Manual order"]) {
      expect(
        await screen.findByRole("menuitemradio", { name })
      ).toBeInTheDocument()
    }
    expect(
      screen.getByText("Manual order is saved on this device.")
    ).toBeInTheDocument()

    await press(screen.getByRole("menuitemradio", { name: "Priority" }))
    await waitFor(() => expect(mocks.setSort).toHaveBeenCalledWith("priority"))
  })

  it("pins the preference to this device from a checkbox item", async () => {
    render(() => <V2ChatsSidebarMenu />)
    await openMenu()

    const pin = await screen.findByRole("menuitemcheckbox", {
      name: "Only on this device",
    })
    expect(pin).toHaveAttribute("aria-checked", "false")

    await press(pin)
    await waitFor(() => expect(mocks.setDeviceOnly).toHaveBeenCalledWith(true))
  })

  it("uses the mobile trigger class inside the Chats drawer header", () => {
    render(() => <V2ChatsSidebarMenu variant="mobile" />)

    expect(
      screen.getByRole("button", { name: "Chats sidebar options" })
    ).toHaveClass("v2-mobile-chats-action")
  })
})
