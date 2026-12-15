// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"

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
