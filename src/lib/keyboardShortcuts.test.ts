import { normalizeHotkey } from "@tanstack/hotkeys"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  availableKeyboardShortcuts,
  findKeyboardShortcutConflict,
  isKeyboardShortcutCustomized,
  keyboardShortcut,
  registerableKeyboardShortcut,
  resetAllKeyboardShortcuts,
  resetKeyboardShortcut,
  setKeyboardShortcut,
  shortcutAriaKeyShortcuts,
  shortcutDisplayParts,
} from "./keyboardShortcuts"

const platformMock = vi.hoisted(() => ({ isSafari: false, isMac: false }))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({
    isMac: platformMock.isMac,
    isSafari: platformMock.isSafari,
  }),
}))

describe("keyboard shortcuts", () => {
  beforeEach(() => {
    platformMock.isSafari = false
    platformMock.isMac = false
    resetAllKeyboardShortcuts()
    flush()
  })

  it("uses platform-neutral defaults and persists custom bindings", () => {
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")
    expect(keyboardShortcut("search-chats")).toBe("Mod+Shift+F")

    setKeyboardShortcut("quick-search", "Mod+J")
    flush()

    expect(keyboardShortcut("quick-search")).toBe("Mod+J")
    expect(isKeyboardShortcutCustomized("quick-search")).toBe(true)
    expect(
      JSON.parse(localStorage.getItem("ditto:keyboard-shortcuts:v1") ?? "{}")
    ).toEqual({ "quick-search": "Mod+J" })

    resetKeyboardShortcut("quick-search")
    flush()
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")
    expect(localStorage.getItem("ditto:keyboard-shortcuts:v1")).toBeNull()
  })

  it.each([
    [false, "Control+[Comma]"],
    [true, "Alt+[Comma]"],
  ] as const)(
    "protects a reassigned settings default (Safari=%s)",
    (safari, binding) => {
      platformMock.isSafari = safari
      setKeyboardShortcut("open-settings", "Alt+[KeyJ]")
      flush()
      setKeyboardShortcut("quick-search", binding)
      flush()
      resetKeyboardShortcut("open-settings")
      flush()
      expect(keyboardShortcut("open-settings")).toBe("Alt+[KeyJ]")
      expect(keyboardShortcut("quick-search")).toBe(binding)
      expect(
        JSON.parse(localStorage.getItem("ditto:keyboard-shortcuts:v1") ?? "{}")
      ).toEqual({
        "open-settings": "Alt+[KeyJ]",
        "quick-search": binding,
      })
      resetKeyboardShortcut("quick-search")
      flush()
      resetKeyboardShortcut("open-settings")
      flush()
      expect(keyboardShortcut("open-settings")).toBe(
        safari ? "Alt+Comma" : "Mod+Comma"
      )
    }
  )

  it("matches explicit Command even when Shift precedes it", () => {
    platformMock.isMac = true
    setKeyboardShortcut("switch-workspace", "Alt+[KeyJ]")
    flush()
    setKeyboardShortcut("quick-search", "Meta+Shift+[KeyK]")
    flush()
    resetKeyboardShortcut("switch-workspace")
    flush()
    expect(keyboardShortcut("switch-workspace")).toBe("Alt+[KeyJ]")
  })

  it("renders Command on Apple and Ctrl on Windows", () => {
    expect(shortcutDisplayParts("Mod+Shift+K", true)).toEqual(["⌘", "⇧", "K"])
    expect(shortcutDisplayParts("Mod+Shift+K", false)).toEqual([
      "Ctrl",
      "Shift",
      "K",
    ])
    expect(shortcutAriaKeyShortcuts("Mod+Comma", true)).toBe("Meta+,")
    expect(shortcutAriaKeyShortcuts("Mod+Comma", false)).toBe("Control+,")
  })

  it("finds conflicts with another active action", () => {
    expect(
      findKeyboardShortcutConflict(
        "quick-search",
        new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true })
      )?.id
    ).toBe("new-chat")
    expect(
      findKeyboardShortcutConflict(
        "quick-search",
        new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true })
      )
    ).toBeUndefined()
  })

  it("detects a conflict with a recorded position on another layout", () => {
    setKeyboardShortcut("open-settings", "Alt+[KeyY]")
    flush()

    const event = new KeyboardEvent("keydown", {
      key: "z",
      code: "KeyY",
      altKey: true,
    })
    expect(findKeyboardShortcutConflict("quick-search", event)?.id).toBe(
      "open-settings"
    )
  })

  it("converts stored punctuation into a registerable hotkey", () => {
    expect(registerableKeyboardShortcut("open-settings")).toEqual({
      key: ",",
      mod: true,
      ctrl: false,
      shift: false,
      alt: false,
      meta: false,
    })
  })

  it("registers a recorded physical key as a code", () => {
    setKeyboardShortcut("open-settings", "Mod+Shift+[KeyY]")
    flush()

    expect(
      normalizeHotkey(registerableKeyboardShortcut("open-settings"), "mac")
    ).toBe("Mod+Shift+[KeyY]")
  })

  it("shows a recorded physical key by its name", () => {
    expect(shortcutDisplayParts("Mod+Shift+[KeyY]", true)).toEqual([
      "⌘",
      "⇧",
      "Y",
    ])
    expect(shortcutDisplayParts("Alt+[Digit1]", false)).toEqual(["Alt", "1"])
    expect(shortcutDisplayParts("Alt+[Comma]", false)).toEqual(["Alt", ","])
    expect(shortcutAriaKeyShortcuts("Alt+[KeyY]", false)).toBe("Alt+Y")
    expect(shortcutAriaKeyShortcuts("Alt+[Slash]", false)).toBe("Alt+/")
  })

  it("uses Option and comma to open settings in Safari", () => {
    platformMock.isSafari = true

    expect(keyboardShortcut("open-settings")).toBe("Alt+Comma")
    expect(registerableKeyboardShortcut("open-settings")).toEqual({
      key: ",",
      mod: false,
      ctrl: false,
      shift: false,
      alt: true,
      meta: false,
    })
    expect(isKeyboardShortcutCustomized("open-settings")).toBe(false)
  })

  it("lists New chat only where a new chat can be started", () => {
    const ids = (threadsFolded: boolean) =>
      availableKeyboardShortcuts({ threadsFolded }).map(({ id }) => id)
    expect(ids(false)).toContain("new-chat")
    expect(ids(true)).not.toContain("new-chat")
    expect(ids(true)).toHaveLength(ids(false).length - 1)
  })
})
