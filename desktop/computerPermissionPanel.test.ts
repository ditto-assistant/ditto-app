// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"
import { besideSettings } from "./computerPermissionPanel"

vi.mock("electron", () => ({}))

it("hangs under the list in System Settings, and never off the screen", () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 }
  const settings = { x: 300, y: 80, width: 715, height: 500 }
  const card = besideSettings(settings, area)
  // Over the lower edge, clear of the sidebar and most of the switches.
  expect(card.y).toBeLessThan(580)
  expect(card.y).toBeGreaterThan(540)
  expect(card.x).toBeGreaterThan(settings.x + 230)
  expect(card.x + card.width).toBeLessThan(settings.x + settings.width)
  const low = besideSettings({ ...settings, y: 380, x: 1100 }, area)
  expect(low.y + low.height).toBe(900)
  expect(low.x + low.width).toBe(1440)
  // A display to the left of the main one has negative positions.
  const left = { x: -1920, y: 0, width: 1920, height: 1080 }
  expect(besideSettings({ ...settings, x: -1500 }, left).x).toBeLessThan(0)
})

it("keeps Finder on the helper tile without opening it after a drag", () => {
  const asset = (file: string) =>
    readFileSync(join(import.meta.dirname, "panel/permissions", file), "utf8")
  const panel = new DOMParser().parseFromString(
    asset("index.html"),
    "text/html"
  )
  const send = vi.fn()
  const ready = new EventTarget()
  runInNewContext(asset("preload.cjs"), {
    require: () => ({ ipcRenderer: { send } }),
    window: ready,
    document: panel,
    location: { search: "?pane=screenRecording" },
  })
  ready.dispatchEvent(new Event("DOMContentLoaded"))
  const tile = panel.querySelector<HTMLButtonElement>("#helper")!
  const click = () => tile.dispatchEvent(new MouseEvent("click", { detail: 1 }))
  tile.dispatchEvent(new Event("pointerdown"))
  click()
  tile.dispatchEvent(new Event("pointerdown"))
  tile.dispatchEvent(new Event("dragstart", { cancelable: true }))
  click()
  tile.click() // Keyboard and assistive technology activation has detail 0.
  tile.dispatchEvent(new Event("pointerdown"))
  click()
  panel.querySelector<HTMLButtonElement>("#close")!.click()
  panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  expect(send.mock.calls.map(([, action]) => action)).toEqual([
    "finder",
    "drag",
    "finder",
    "finder",
    "close",
    "close",
  ])
  expect(panel.querySelectorAll("button")).toHaveLength(2)
})
