import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const mockViewMemory = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: () => false,
    viewMemory: mockViewMemory,
  }),
}))

import { MemoryResultCard } from "./MemoryResultCard"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("MemoryResultCard", () => {
  it("renders a content-first preview and keeps the ID out of the UI", () => {
    render(() => (
      <MemoryResultCard
        type="memory"
        result={{
          id: "memory-a96d63c0",
          preview:
            "User: Can we simplify the memory search cards?\n\nDitto: Lead with what each conversation was about and keep metadata quiet.",
          source: "ditto",
          timestamp: "2026-05-21 3:05AM CEST",
        }}
      />
    ))

    const card = screen.getByRole("button", {
      name: "Open memory: Can we simplify the memory search cards?",
    })
    expect(card).toBeInTheDocument()
    expect(
      screen.getByText("Can we simplify the memory search cards?")
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        "Lead with what each conversation was about and keep metadata quiet."
      )
    ).not.toBeInTheDocument()
    expect(screen.getByText("Conversation")).toBeInTheDocument()
    expect(screen.getByText("May 21, 2026")).toBeInTheDocument()
    expect(screen.queryByText(/a96d63c0/i)).not.toBeInTheDocument()

    fireEvent.click(card)
    flush()
    expect(mockViewMemory).toHaveBeenCalledWith("memory-a96d63c0")
  })

  it("uses a real server title above an independent summary", () => {
    render(() => (
      <MemoryResultCard
        type="memory"
        result={{
          id: "memory-33ab82d8",
          title: "Memory Search Preview Design",
          summary:
            "Peyton prefers compact result cards with quiet metadata and no exposed identifiers.",
        }}
      />
    ))

    expect(screen.getByText("Memory Search Preview Design")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Peyton prefers compact result cards with quiet metadata and no exposed identifiers."
      )
    ).toBeInTheDocument()
  })

  it("links an http(s) tool-result URL", () => {
    render(() => (
      <MemoryResultCard
        type="url"
        result={{ url: "https://example.com/page", title: "Example page" }}
      />
    ))

    expect(screen.getByRole("link", { name: /Example page/ })).toHaveAttribute(
      "href",
      "https://example.com/page"
    )
  })

  it.each(["click", "auxclick"])(
    "hands Pages Read links to the desktop shell (%s)",
    (type) => {
      const openExternal = vi.fn().mockResolvedValue({ ok: true })
      vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
      const url =
        "https://github.com/ditto-assistant/ditto-app?tab=readme#guide"
      render(() => (
        <MemoryResultCard type="url" result={{ url, title: "Source" }} />
      ))

      expect(
        fireEvent(
          screen.getByRole("link", { name: "Source" }),
          new MouseEvent(type, {
            button: type === "auxclick" ? 1 : 0,
            bubbles: true,
            cancelable: true,
          })
        )
      ).toBe(false)
      expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
    }
  )

  it.each([
    "javascript:alert(document.domain)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "/settings",
    "not a url",
  ])("renders %s as plain text, never as a link", (url) => {
    render(() => (
      <MemoryResultCard type="url" result={{ url, title: "Tool result" }} />
    ))

    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(screen.getByText("Tool result")).toBeInTheDocument()
  })
})
