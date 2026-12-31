import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  keyboardShortcut,
  resetAllKeyboardShortcuts,
  setKeyboardShortcut,
} from "@/lib/keyboardShortcuts"
import KeyboardShortcutsTabContent from "./KeyboardShortcutsTabContent"

const mocks = vi.hoisted(() => ({
  isMac: false,
  isSafari: false,
  threadsFolded: false,
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({
    isMac: mocks.isMac,
    isSafari: mocks.isSafari,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.threadsFolded,
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}))

vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  useT: () => (value: string, values?: Record<string, string>) =>
    Object.entries(values ?? {}).reduce(
      (text, [key, replacement]) => text.replace(`{{${key}}}`, replacement),
      value
    ),
}))

describe("KeyboardShortcutsTabContent", () => {
  beforeEach(() => {
    resetAllKeyboardShortcuts()
    flush()
    mocks.isMac = false
    mocks.isSafari = false
    mocks.threadsFolded = false
    mocks.success.mockReset()
    mocks.error.mockReset()
  })

  it.each(["Backspace", "Delete"])(
    "exits recording on plain %s without clearing the saved shortcut",
    (key) => {
      setKeyboardShortcut("quick-search", "Alt+[KeyJ]")
      render(() => <KeyboardShortcutsTabContent />)
      const change = () =>
        screen.getByRole("button", { name: /Change Quick search shortcut/i })
      fireEvent.click(change())
      flush()
      fireEvent.keyDown(document, { key: "n", code: "KeyN", altKey: true })
      flush()
      const conflict = "Already used by New chat. Try another."
      expect(screen.getByText(conflict)).toBeInTheDocument()

      fireEvent.keyDown(document, { key, code: key })
      flush()
      expect(screen.queryByText("Press new keys…")).toBeNull()
      expect(screen.queryByText(conflict)).toBeNull()
      expect(keyboardShortcut("quick-search")).toBe("Alt+[KeyJ]")

      fireEvent.click(change())
      flush()
      fireEvent.keyDown(document, { key: "y", code: "KeyY", altKey: true })
      flush()
      expect(keyboardShortcut("quick-search")).toBe("Alt+[KeyY]")
    }
  )

  it.each([0, 1])(
    "restores focus to Change only for keyboard resets (detail %i)",
    (detail) => {
      render(() => <KeyboardShortcutsTabContent />)

      fireEvent.click(
        screen.getByRole("button", { name: /Change Quick search shortcut/i })
      )
      flush()
      fireEvent.keyDown(document, { key: "j", code: "KeyJ", altKey: true })
      flush()

      expect(keyboardShortcut("quick-search")).toBe("Alt+[KeyJ]")
      const reset = screen.getByRole("button", {
        name: "Reset Quick search shortcut",
      })
      reset.focus()
      fireEvent.click(reset, { detail })
      flush()
      const change = screen.getByRole("button", {
        name: /Change Quick search shortcut/i,
      })
      expect(document.activeElement === change).toBe(detail === 0)
      expect(keyboardShortcut("quick-search")).toBe("Mod+K")
    }
  )

  it("leaves out New chat with one chat per agent (DITTO-3396)", () => {
    const name = /Change New chat shortcut/i
    const { unmount } = render(() => <KeyboardShortcutsTabContent />)
    expect(screen.getByRole("button", { name })).toBeInTheDocument()
    unmount()

    mocks.threadsFolded = true
    render(() => <KeyboardShortcutsTabContent />)
    expect(screen.queryByRole("button", { name })).toBeNull()
    expect(
      screen.getByRole("button", { name: /Change Switch workspace shortcut/i })
    ).toBeInTheDocument()
  })

  it("keeps recording when a physical key conflicts with a logical default", () => {
    render(() => <KeyboardShortcutsTabContent />)

    fireEvent.click(
      screen.getByRole("button", { name: /Change Quick search shortcut/i })
    )
    flush()
    fireEvent.keyDown(document, { key: "n", code: "KeyN", altKey: true })
    flush()

    expect(
      screen.getByText("Already used by New chat. Try another.")
    ).toBeInTheDocument()
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")

    fireEvent.keyDown(document, { key: "j", code: "KeyJ", altKey: true })
    flush()
    expect(keyboardShortcut("quick-search")).toBe("Alt+[KeyJ]")
    expect(
      screen.queryByText("Already used by New chat. Try another.")
    ).toBeNull()
  })

  it("keeps both shortcuts when another action uses the reset target", () => {
    render(() => <KeyboardShortcutsTabContent />)
    const record = (label: string, key: string) => {
      fireEvent.click(
        screen.getByRole("button", {
          name: new RegExp("Change " + label + " shortcut"),
        })
      )
      flush()
      fireEvent.keyDown(document, {
        key,
        code: "Key" + key.toUpperCase(),
        altKey: true,
      })
      flush()
    }
    record("New chat", "j")
    record("Quick search", "n")
    mocks.success.mockClear()
    const reset = screen.getByRole("button", {
      name: "Reset New chat shortcut",
    })
    reset.focus()
    fireEvent.click(reset)
    flush()
    expect(reset).toHaveFocus()
    expect(keyboardShortcut("new-chat")).toBe("Alt+[KeyJ]")
    expect(keyboardShortcut("quick-search")).toBe("Alt+[KeyN]")
    expect(mocks.error).toHaveBeenCalledWith(
      "Already used by Quick search. Try another."
    )
    expect(mocks.success).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Reset all" }))
    flush()
    expect(keyboardShortcut("new-chat")).toBe("Alt+N")
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")
  })

  it("shows Apple modifier symbols without an OS explanation banner", () => {
    mocks.isMac = true
    render(() => <KeyboardShortcutsTabContent />)

    expect(screen.queryByText("Apple keys")).not.toBeInTheDocument()
    expect(screen.queryByText("Windows and Linux keys")).not.toBeInTheDocument()
    expect(screen.getAllByText("⌘").length).toBeGreaterThan(0)
  })

  it("shows Option and comma for Open settings in Safari", () => {
    mocks.isMac = true
    mocks.isSafari = true
    render(() => <KeyboardShortcutsTabContent />)

    expect(keyboardShortcut("open-settings")).toBe("Alt+Comma")
    expect(
      screen.getByRole("button", {
        name: /Change Open settings shortcut, currently Option plus ,/i,
      })
    ).toBeInTheDocument()
  })

  it("keeps shortcut binding controls in the same compact row as their names", () => {
    render(() => <KeyboardShortcutsTabContent />)
    const binding = screen.getByRole("button", {
      name: /Change Quick search shortcut/i,
    })
    const row = binding.closest(".settings-shortcut-item")

    expect(binding.parentElement?.className).toContain("row-start-1")
    expect(row?.querySelector("p")?.className).toContain("col-span-2")
    expect(row).toHaveTextContent("Find conversations, settings, and actions.")
    expect(binding).toHaveClass("min-h-11")
  })
})
