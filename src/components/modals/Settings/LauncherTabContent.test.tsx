import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import type {
  LauncherPreferences,
  LauncherSettings,
} from "../../../../desktop/launcher/model"
import LauncherTabContent from "./LauncherTabContent"

function mount(first: Partial<LauncherPreferences> = {}) {
  let now: LauncherPreferences = {
    shortcut: "Command+Space",
    shortcutActive: true,
    spotlight: "none",
    commands: false,
    terminal: "Terminal",
    terminals: ["Ghostty", "Terminal"],
    ...first,
  }
  const configure = vi.fn(async (patch: Partial<LauncherSettings>) => {
    now = { ...now, ...patch }
    return now
  })
  const preferences = vi.fn(
    async (): Promise<LauncherPreferences | false> => now
  )
  window.dittoDesktop = {
    launcher: { preferences, configure },
  } as unknown as Window["dittoDesktop"]
  return { configure, preferences, show: () => render(LauncherTabContent) }
}

afterEach(() => {
  cleanup()
  delete window.dittoDesktop
})

it("asks which terminal to use only once commands are on", async () => {
  const { configure, show } = mount()
  show()
  const commands = await screen.findByRole("switch")
  expect(commands).not.toBeChecked()
  expect(screen.queryByRole("button", { name: /^Terminal/ })).toBeNull()

  fireEvent.click(commands)
  expect(configure).toHaveBeenCalledWith({ commands: true })
  expect(
    await screen.findByRole("button", { name: "Terminal Terminal" })
  ).toBeInTheDocument()
})

it("says when the shortcut doesn't work yet", async () => {
  mount({ spotlight: "command-space" }).show()
  expect(await screen.findByText("Spotlight still uses ⌘ Space")).toBeVisible()
  cleanup()
  mount({ shortcutActive: false }).show()
  expect(
    await screen.findByText("Another app is using this shortcut.")
  ).toBeVisible()
})

it("can try again when the settings don't load", async () => {
  const { preferences, show } = mount()
  preferences.mockResolvedValueOnce(false)
  show()
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
  expect(await screen.findByRole("switch")).toBeInTheDocument()
})

it("keeps a choice made while the settings were being read again", async () => {
  const { preferences, show } = mount()
  show()
  const commands = await screen.findByRole("switch")
  const before = await preferences()
  const reading = Promise.withResolvers<typeof before>()
  preferences.mockReturnValueOnce(reading.promise)
  fireEvent.focus(window)
  fireEvent.click(commands)
  await screen.findByRole("button", { name: "Terminal Terminal" })
  reading.resolve(before)
  await expect(
    screen.findByRole("switch", { checked: false }, { timeout: 100 })
  ).rejects.toThrow()
})
