import { afterEach, describe, expect, it, vi } from "vitest"
import {
  canPopOutThread,
  isThreadWindow,
  openThreadWindow,
  resetThreadWindowFlag,
} from "./threadWindow"

afterEach(() => {
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
  resetThreadWindowFlag()
})

function installDesktop(openThreadWindow?: (id: string) => Promise<boolean>) {
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = { openThreadWindow }
}

describe("thread windows in the renderer", () => {
  it("cannot pop out on the web or for Main's alias", async () => {
    expect(canPopOutThread("t")).toBe(false)
    expect(await openThreadWindow("t")).toBe(false)
    installDesktop(async () => true)
    expect(canPopOutThread("main")).toBe(false)
    expect(canPopOutThread(null)).toBe(false)
    expect(canPopOutThread("t")).toBe(true)
  })

  it("asks the desktop to open the chat and reports a refusal", async () => {
    const open = vi.fn(async (id: string) => id === "ok")
    installDesktop(open)
    expect(await openThreadWindow("ok")).toBe(true)
    expect(await openThreadWindow("nope")).toBe(false)
    expect(open).toHaveBeenCalledWith("ok")
    installDesktop(async () => {
      throw new Error("ipc gone")
    })
    expect(await openThreadWindow("ok")).toBe(false)
  })

  it("knows it is a pop-out from the launch URL, across a reload", () => {
    installDesktop(async () => true)
    window.history.replaceState(null, "", "/chat/t?window=thread")
    expect(isThreadWindow()).toBe(true)
    window.history.replaceState(null, "", "/chat/t")
    resetThreadWindowFlag()
    expect(isThreadWindow()).toBe(true)
  })

  it("is never a pop-out on the web", () => {
    window.history.replaceState(null, "", "/chat/t?window=thread")
    expect(isThreadWindow()).toBe(false)
  })
})
