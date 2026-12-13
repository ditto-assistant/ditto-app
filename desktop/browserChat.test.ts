import { describe, expect, it } from "vitest"
import type { BrowserWindow } from "electron"
import { chatBounds, chatOptions } from "./browserChat"

describe("native browser chat", () => {
  it.each([
    { x: 224, y: 161, width: 1280, height: 828 },
    { x: -1330, y: 0, width: 1024, height: 640 },
  ])("anchors both sizes inside the same host at $x", (host) => {
    const open = chatBounds(host, false)
    const mini = chatBounds(host, true)
    expect(open.width).toBeGreaterThan(mini.width)
    expect(open.height).toBeGreaterThan(mini.height)
    for (const box of [open, mini]) {
      expect(box.x + box.width).toBe(host.x + host.width - 16)
      expect(box.y + box.height).toBe(host.y + host.height - 10)
      expect(box.y).toBeGreaterThan(host.y + 80)
    }
  })
  it("starts hidden without a privileged preload or node integration", () => {
    const parent = {} as BrowserWindow
    const options = chatOptions(parent)
    expect(options.parent).toBe(parent)
    expect(options.show).toBe(false)
    expect(options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    })
    expect(options.webPreferences?.preload).toBeUndefined()
  })
})
