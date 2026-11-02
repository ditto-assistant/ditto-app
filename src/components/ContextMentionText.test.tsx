import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import {
  ContextMentionText,
  splitSerializedContextMentions,
} from "./ContextMentionText"

const memoryShareState = vi.hoisted(() => ({
  value: {
    isSuccess: false,
    isError: false,
    dataUpdatedAt: 0,
    data: undefined as { shareId: string; title: string } | null | undefined,
  },
}))
vi.mock("@/hooks/useMemoryShare", () => ({
  useMemoryShare: () => memoryShareState.value,
}))

describe("ContextMentionText", () => {
  it("renders serialized queue app mentions with the shared label and icon", () => {
    render(() => (
      <ContextMentionText text="@app:googledrive review this folder" />
    ))

    const mention = screen.getByLabelText("App: Google Drive")
    expect(mention).toHaveTextContent("Google Drive")
    expect(mention).not.toHaveTextContent("@app:")
    expect(mention.querySelector("svg")).toBeInTheDocument()
    expect(screen.getByText(/review this folder/)).toBeInTheDocument()
  })

  it("uses the bundled LinkedIn icon outside the composer", () => {
    render(() => <ContextMentionText text="Search @app:linkedin" />)

    const mention = screen.getByLabelText("App: LinkedIn")
    expect(mention).toHaveTextContent("LinkedIn")
    expect(
      mention.querySelector('svg rect[fill="#0A66C2"]')
    ).toBeInTheDocument()
  })

  it("renders a memory token only when it stands as its own word", () => {
    const segments = splitSerializedContextMentions(
      "email@memory:Ab3xYz9K2m and @memory:Ab3xYz9K2m"
    )
    const mentions = segments.filter((segment) => segment.mention)
    expect(mentions).toHaveLength(1)
    expect(mentions[0]?.mention?.kind).toBe("memory")
    expect(segments[0]?.text).toBe("email@memory:Ab3xYz9K2m and ")
  })

  it("renders repository mentions as safe GitHub links", () => {
    render(() => (
      <ContextMentionText text="Check @repo:ditto-assistant/ditto-app" />
    ))

    expect(
      screen.getByLabelText("GitHub repository: ditto-assistant/ditto-app")
    ).toHaveAttribute("href", "https://github.com/ditto-assistant/ditto-app")
  })

  it("links a memory chip only once its share is read and available", () => {
    memoryShareState.value = {
      isSuccess: false,
      isError: false,
      dataUpdatedAt: 0,
      data: undefined,
    }
    const pending = render(() => (
      <ContextMentionText text="see @memory:Ab3xYz9K2m" />
    ))
    const chip = pending.container.querySelector("[data-memory-share-id]")
    expect(chip).not.toHaveAttribute("href")
    expect(chip).toHaveAttribute("aria-busy", "true")
    expect(chip).not.toHaveAttribute("data-memory-unavailable")
    pending.unmount()

    memoryShareState.value = {
      isSuccess: true,
      isError: false,
      dataUpdatedAt: 1,
      data: { shareId: "Ab3xYz9K2m", title: "Garden plan" },
    }
    const ready = render(() => (
      <ContextMentionText text="see @memory:Ab3xYz9K2m" />
    ))
    const link = ready.container.querySelector("[data-memory-share-id]")
    expect(link?.getAttribute("href")).toContain("/s/Ab3xYz9K2m")
    expect(link).not.toHaveAttribute("aria-busy")
    ready.unmount()

    for (const state of [
      { isSuccess: false, isError: true, dataUpdatedAt: 0, data: undefined },
      { isSuccess: true, isError: false, dataUpdatedAt: 2, data: null },
    ]) {
      memoryShareState.value = state
      const gone = render(() => (
        <ContextMentionText text="see @memory:Ab3xYz9K2m" />
      ))
      const chip = gone.container.querySelector("[data-memory-share-id]")
      expect(chip).toHaveAttribute("data-memory-unavailable")
      expect(chip).not.toHaveAttribute("href")
      gone.unmount()
    }
  })
})
