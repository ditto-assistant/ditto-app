import { afterEach, describe, expect, it, vi } from "vitest"
import { copyTextToClipboard } from "./clipboard"
import { Capacitor } from "@capacitor/core"
import { Clipboard } from "@capacitor/clipboard"

// Mock the Capacitor bridge so the native plugin path is exercisable without a
// real WebView. Web/PWA tests force isNativePlatform() to false (the default).
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: vi.fn(() => false) },
}))
vi.mock("@capacitor/clipboard", () => ({
  Clipboard: { write: vi.fn().mockResolvedValue(undefined) },
}))

const mockedIsNativePlatform = vi.mocked(Capacitor.isNativePlatform)
const mockedClipboardWrite = vi.mocked(Clipboard.write)

// jsdom implements neither navigator.clipboard nor document.execCommand, so
// both are stubbed per-test. Plain property assignment is NOT undone by
// vi.restoreAllMocks(), so afterEach restores both explicitly — keeping every
// test independent of execution order.

const originalClipboard = navigator.clipboard
const hadExecCommand = "execCommand" in document
const originalExecCommand = document.execCommand

function stubClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
    writable: true,
  })
}

function stubExecCommand(impl: () => boolean) {
  const mock = vi.fn(impl)
  Object.defineProperty(document, "execCommand", {
    value: mock,
    configurable: true,
    writable: true,
  })
  return mock
}

describe("copyTextToClipboard", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    // Module-factory mocks aren't reset by restoreAllMocks — reset them so a
    // test that flips isNativePlatform() or makes write() reject can't leak.
    mockedIsNativePlatform.mockReset()
    mockedIsNativePlatform.mockReturnValue(false)
    mockedClipboardWrite.mockReset()
    mockedClipboardWrite.mockResolvedValue(undefined)
    stubClipboard(originalClipboard)
    if (hadExecCommand) {
      Object.defineProperty(document, "execCommand", {
        value: originalExecCommand,
        configurable: true,
        writable: true,
      })
    } else {
      delete (document as Partial<Document>).execCommand
    }
  })

  it("treats empty text as a successful no-op without touching the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard({ writeText })
    const execCommand = stubExecCommand(() => true)

    expect(await copyTextToClipboard("")).toBe(true)
    expect(writeText).not.toHaveBeenCalled()
    expect(execCommand).not.toHaveBeenCalled()
  })

  it("uses the native Capacitor plugin on native platforms", async () => {
    mockedIsNativePlatform.mockReturnValue(true)
    // Web APIs would also succeed — assert the native bridge is preferred.
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard({ writeText })

    expect(await copyTextToClipboard("native")).toBe(true)
    expect(mockedClipboardWrite).toHaveBeenCalledWith({ string: "native" })
    expect(writeText).not.toHaveBeenCalled()
  })

  it("falls back to the web path when the native plugin rejects", async () => {
    mockedIsNativePlatform.mockReturnValue(true)
    mockedClipboardWrite.mockRejectedValue(new Error("no bridge"))
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard({ writeText })

    expect(await copyTextToClipboard("recover")).toBe(true)
    expect(mockedClipboardWrite).toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledWith("recover")
  })

  it("uses the async Clipboard API when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard({ writeText })

    expect(await copyTextToClipboard("hello")).toBe(true)
    expect(writeText).toHaveBeenCalledWith("hello")
  })

  it("falls back to execCommand when navigator.clipboard is missing", async () => {
    // Simulate a mobile WebView with no async Clipboard API.
    stubClipboard(undefined)
    const execCommand = stubExecCommand(() => true)

    expect(await copyTextToClipboard("refined email")).toBe(true)
    expect(execCommand).toHaveBeenCalledWith("copy")
    // The temporary textarea must be cleaned up.
    expect(document.querySelector("textarea")).toBeNull()
  })

  it("marks the fallback textarea readonly + contentEditable for iOS WebKit", async () => {
    stubClipboard(undefined)
    // The textarea is removed before copyTextToClipboard resolves, so inspect
    // it at the moment execCommand runs.
    let readonly: boolean | null = null
    let contentEditable: string | null = null
    stubExecCommand(() => {
      const textarea = document.querySelector("textarea")
      readonly = textarea?.hasAttribute("readonly") ?? null
      contentEditable = textarea?.getAttribute("contenteditable") ?? null
      return true
    })

    expect(await copyTextToClipboard("data")).toBe(true)
    expect(readonly).toBe(true)
    expect(contentEditable).toBe("true")
  })

  it("falls back to execCommand when writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("blocked"))
    stubClipboard({ writeText })
    const execCommand = stubExecCommand(() => true)

    expect(await copyTextToClipboard("data")).toBe(true)
    expect(writeText).toHaveBeenCalled()
    expect(execCommand).toHaveBeenCalledWith("copy")
  })

  it("returns false and cleans up when execCommand fails", async () => {
    stubClipboard(undefined)
    stubExecCommand(() => false)

    expect(await copyTextToClipboard("data")).toBe(false)
    expect(document.querySelector("textarea")).toBeNull()
  })

  it("returns false instead of throwing when execCommand throws", async () => {
    stubClipboard(undefined)
    stubExecCommand(() => {
      throw new Error("not supported")
    })

    expect(await copyTextToClipboard("data")).toBe(false)
    expect(document.querySelector("textarea")).toBeNull()
  })

  it("returns false when execCommand does not exist at all", async () => {
    stubClipboard(undefined)
    // No execCommand stub — jsdom has none, so the fallback throws internally.

    expect(await copyTextToClipboard("data")).toBe(false)
    expect(document.querySelector("textarea")).toBeNull()
  })

  it("restores focus to the previously active element", async () => {
    stubClipboard(undefined)
    stubExecCommand(() => true)

    const button = document.createElement("button")
    document.body.appendChild(button)
    button.focus()
    expect(document.activeElement).toBe(button)

    expect(await copyTextToClipboard("data")).toBe(true)
    expect(document.activeElement).toBe(button)

    document.body.removeChild(button)
  })

  it("restores the user's selection after the fallback copy", async () => {
    stubClipboard(undefined)
    stubExecCommand(() => true)

    const paragraph = document.createElement("p")
    paragraph.textContent = "previously selected text"
    document.body.appendChild(paragraph)
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    expect(await copyTextToClipboard("data")).toBe(true)
    expect(selection?.rangeCount).toBe(1)
    expect(selection?.getRangeAt(0).toString()).toBe("previously selected text")

    selection?.removeAllRanges()
    document.body.removeChild(paragraph)
  })

  it("never moves the focus for a copy that no click asked for", async () => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error("no")) })
    const exec = stubExecCommand(() => true)
    expect(await copyTextToClipboard("x", { unprompted: true })).toBe(false)
    expect(exec).not.toHaveBeenCalled()
  })
})
