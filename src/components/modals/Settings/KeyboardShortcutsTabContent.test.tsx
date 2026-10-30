import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  keyboardShortcut,
  resetAllKeyboardShortcuts,
} from "@/lib/keyboardShortcuts"
import KeyboardShortcutsTabContent from "./KeyboardShortcutsTabContent"

const mocks = vi.hoisted(() => ({
  isMac: false,
  isSafari: false,
  success: vi.fn(),
  recorderHandler: undefined as ((event: KeyboardEvent) => void) | undefined,
}))

vi.mock("@/lib/hotkeys", () => ({
  createHotkeyRecorder: (options: {
    onRecord: (binding: string) => void
    onCancel: () => void
  }) => {
    const stopRecording = () => {
      if (!mocks.recorderHandler) return
      document.removeEventListener("keydown", mocks.recorderHandler, true)
      mocks.recorderHandler = undefined
    }
    const startRecording = () => {
      stopRecording()
      mocks.recorderHandler = (event: KeyboardEvent) => {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === "Escape") {
          stopRecording()
          options.onCancel()
          return
        }
        if (["Alt", "Control", "Meta", "Shift"].includes(event.key)) return

        const modifiers = [
          event.ctrlKey || event.metaKey ? "Mod" : "",
          event.altKey ? "Alt" : "",
          event.shiftKey ? "Shift" : "",
        ].filter(Boolean)
        const key = event.key.length === 1 ? event.key.toUpperCase() : event.key
        stopRecording()
        options.onRecord([...modifiers, key].join("+"))
      }
      document.addEventListener("keydown", mocks.recorderHandler, true)
    }
    return {
      startRecording,
      cancelRecording: () => {
        stopRecording()
        options.onCancel()
      },
    }
  },
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({
    isMac: mocks.isMac,
    isSafari: mocks.isSafari,
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success },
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
    if (mocks.recorderHandler) {
      document.removeEventListener("keydown", mocks.recorderHandler, true)
      mocks.recorderHandler = undefined
    }
    resetAllKeyboardShortcuts()
    flush()
    mocks.isMac = false
    mocks.isSafari = false
    mocks.success.mockReset()
  })

  it("records a custom shortcut and offers a reset", () => {
    render(() => <KeyboardShortcutsTabContent />)

    fireEvent.click(
      screen.getByRole("button", { name: /Change Quick search shortcut/i })
    )
    flush()
    fireEvent.keyDown(document, { key: "j", ctrlKey: true })
    flush()

    expect(keyboardShortcut("quick-search")).toBe("Mod+J")
    expect(
      screen.getByRole("button", { name: "Reset Quick search shortcut" })
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Reset Quick search shortcut" })
    )
    flush()
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")
  })

  it("keeps recording when a binding conflicts with another action", async () => {
    render(() => <KeyboardShortcutsTabContent />)

    fireEvent.click(
      screen.getByRole("button", { name: /Change Quick search shortcut/i })
    )
    flush()
    fireEvent.keyDown(document, { key: "n", altKey: true })
    flush()

    expect(
      screen.getByText("Already used by New chat. Try another.")
    ).toBeInTheDocument()
    expect(keyboardShortcut("quick-search")).toBe("Mod+K")

    await Promise.resolve()
    fireEvent.keyDown(document, { key: "Escape" })
    flush()
    expect(screen.queryByText(/Hold at least one modifier/)).toBeNull()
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
    const row = binding.closest(".v2-settings-shortcut-item")

    expect(binding.parentElement?.className).toContain("row-start-1")
    expect(row?.querySelector("p")?.className).toContain("col-span-2")
    expect(row).toHaveTextContent("Find conversations, settings, and actions.")
    expect(binding).toHaveClass("min-h-11")
  })
})
