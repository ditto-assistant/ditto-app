import { cleanup, renderHook } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import {
  interfaceSpatialMotionAllowed,
  useInterfaceMotionPolicy,
} from "./interfaceMotion"

afterEach(() => {
  cleanup()
  flush()
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.interfaceInput
  delete document.documentElement.dataset.interfaceMotion
  document.querySelector(".composer-tiptap")?.remove()
})

it("keeps text entry local and applies motion policy for navigation and shortcuts", () => {
  const media = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal("matchMedia", () => media)
  renderHook(() => useInterfaceMotionPolicy())
  flush()
  const editor = document.createElement("div")
  editor.className = "composer-tiptap"
  editor.setAttribute("contenteditable", "true")
  const paragraph = document.createElement("p")
  editor.append(paragraph)
  document.body.append(editor)
  const pointer = () =>
    editor.dispatchEvent(new Event("pointerdown", { bubbles: true }))
  const key = (key: string, init: KeyboardEventInit = {}) =>
    paragraph.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, ...init })
    )
  const root = document.documentElement.dataset
  pointer()
  key("Shift")
  key("@", { shiftKey: true })
  key("a")
  key("Process", { isComposing: true })
  expect(root.interfaceInput).toBe("pointer")
  for (const action of [
    () => key("Tab"),
    () => key("ArrowUp"),
    () => key("k", { metaKey: true }),
    () => key("p", { ctrlKey: true }),
  ]) {
    pointer()
    action()
    expect(root.interfaceInput).toBe("keyboard")
    key("@")
    expect(root.interfaceInput).toBe("keyboard")
  }
  pointer()
  media.matches = true
  media.dispatchEvent(new Event("change"))
  key("@")
  expect(root.interfaceMotion).toBe("reduced")
  expect(interfaceSpatialMotionAllowed()).toBe(false)
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "a", bubbles: true })
  )
  expect(root.interfaceInput).toBe("keyboard")
})
