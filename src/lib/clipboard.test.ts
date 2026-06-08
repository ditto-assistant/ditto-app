import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { copyTextToClipboard } from "./clipboard"

describe("copyTextToClipboard", () => {
  const originalClipboard = navigator.clipboard

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
      writable: true,
    })
  })

  it("returns false for empty text without touching the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    })

    expect(await copyTextToClipboard("")).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })

  it("uses the async Clipboard API when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    })

    expect(await copyTextToClipboard("hello")).toBe(true)
    expect(writeText).toHaveBeenCalledWith("hello")
  })

  it("falls back to execCommand when navigator.clipboard is missing", async () => {
    // Simulate a mobile WebView with no async Clipboard API.
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
      writable: true,
    })
    const execCommand = vi.fn().mockReturnValue(true)
    document.execCommand = execCommand

    expect(await copyTextToClipboard("refined email")).toBe(true)
    expect(execCommand).toHaveBeenCalledWith("copy")
    // The temporary textarea must be cleaned up.
    expect(document.querySelector("textarea")).toBeNull()
  })

  it("falls back to execCommand when writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("blocked"))
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    })
    const execCommand = vi.fn().mockReturnValue(true)
    document.execCommand = execCommand

    expect(await copyTextToClipboard("data")).toBe(true)
    expect(writeText).toHaveBeenCalled()
    expect(execCommand).toHaveBeenCalledWith("copy")
  })

  it("returns false and cleans up when execCommand fails", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
      writable: true,
    })
    const execCommand = vi.fn().mockReturnValue(false)
    document.execCommand = execCommand

    expect(await copyTextToClipboard("data")).toBe(false)
    expect(document.querySelector("textarea")).toBeNull()
  })

  describe("with no clipboard support at all", () => {
    let execCommandSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: undefined,
        configurable: true,
        writable: true,
      })
      execCommandSpy = vi.spyOn(document, "execCommand").mockReturnValue(true)
    })

    it("still copies via the legacy textarea path", async () => {
      expect(await copyTextToClipboard("legacy")).toBe(true)
      expect(execCommandSpy).toHaveBeenCalledWith("copy")
    })
  })
})
