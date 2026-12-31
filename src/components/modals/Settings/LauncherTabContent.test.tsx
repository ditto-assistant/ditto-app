import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import type {
  LauncherPatch,
  LauncherPreferences,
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
  const configure = vi.fn(async (patch: LauncherPatch) => {
    const { scope, ...rest } = patch
    now = {
      ...now,
      ...rest,
      scopes: now.scopes?.map((one) =>
        one.id === scope?.id ? { ...one, ...scope } : one
      ),
    }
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

it("records a shortcut for one place, and says when it can't be used", async () => {
  const place = {
    kind: "org" as const,
    main: "",
    open: false,
    color: "teal" as const,
    shortcutActive: true,
  }
  const { configure, show } = mount({
    scopes: [
      { ...place, id: "a", name: "Acme", shortcut: null },
      { ...place, id: "b", name: "Studio", shortcut: "Alt+2" },
    ],
  })
  show()
  const button = await screen.findByRole("button", {
    name: "Shortcut for Acme",
  })
  const press = (code: string, altKey: boolean) =>
    fireEvent.keyDown(button, { code, key: code, altKey, metaKey: !altKey })
  press("Digit1", true)
  expect(configure).not.toHaveBeenCalled()

  fireEvent.click(button)
  await screen.findByText("Press keys…")
  press("KeyC", false)
  expect(await screen.findByText("Add ⌥ or ⌃ to those keys.")).toBeVisible()
  press("Digit2", true)
  expect(await screen.findByText("Studio already uses that.")).toBeVisible()
  press("Digit1", true)
  expect(configure).toHaveBeenCalledExactlyOnceWith({
    scope: { id: "a", shortcut: "Alt+1" },
  })
  expect(await screen.findByText("⌥ 1")).toBeVisible()
})
