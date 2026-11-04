import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import ChatSearchMedia from "./ChatSearchMedia"
import { requestChatSearch } from "./chatSearchRequest"

const mocks = vi.hoisted(() => ({
  messages: [] as unknown[],
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  viewArtifact: vi.fn(),
  artifactCalls: [] as Array<{ agentId: string; filters: unknown }>,
  artifacts: [] as unknown[],
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    messages: () => mocks.messages,
    hasNextPage: () => mocks.hasNextPage,
    fetchNextPage: mocks.fetchNextPage,
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: (
    agentId: () => string,
    filters: () => unknown
  ) => {
    mocks.artifactCalls.push({ agentId: agentId(), filters: filters() })
    return {
      isPending: false,
      isError: false,
      isSuccess: true,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
      data: { pages: [{ items: mocks.artifacts }] },
    }
  },
}))

const pair = (id: string, prompt: string, response: string): Memory =>
  ({
    id,
    timestamp: new Date("2026-11-02T10:00:00Z"),
    input: [{ type: "text", content: prompt }],
    output: [{ type: "text", content: response }],
  }) as Memory

const artifact = (
  id: string,
  title: string,
  contentType: string,
  fileType: string
) => ({
  id,
  title,
  path: `uploads/${title}`,
  agentId: "thread-1",
  artifactType: "attachment",
  contentType,
  fileType,
  previewURL: contentType.startsWith("image/") ? `https://cdn/${id}.png` : "",
  fileURL: "",
  downloadURL: "",
})

describe("ChatSearchMedia", () => {
  beforeEach(() => {
    mocks.messages = [
      pair("p1", "Where are the seal invoices?", "In the Drive folder."),
      pair("p2", "Thanks", "Nothing else matches here."),
    ]
    mocks.hasNextPage = false
    mocks.artifactCalls = []
    mocks.artifacts = []
    mocks.viewArtifact.mockReset()
    mocks.fetchNextPage.mockReset()
  })
  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("finds messages in this chat and reveals the one picked", () => {
    const feed = document.createElement("div")
    feed.className = "messages-scroll-view"
    feed.innerHTML =
      '<div data-message-id="p1"><div class="chat-message-row is-user">prompt</div><div class="chat-message-row">reply</div></div>'
    document.body.append(feed)
    // The matched prompt is revealed, not the whole (possibly tall) pair.
    const row = feed.querySelector<HTMLElement>(".is-user")!
    feed.getBoundingClientRect = () => ({ top: 48 }) as DOMRect
    row.getBoundingClientRect = () => ({ top: 348 }) as DOMRect
    const onReveal = vi.fn()

    render(() => (
      <ChatSearchMedia threadId="thread-1" onRevealMessage={onReveal} />
    ))
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search this chat" }),
      {
        target: { value: "SEAL" },
      }
    )
    flush()

    expect(screen.getByRole("status")).toHaveTextContent("1 match")
    const hit = screen.getByRole("button", { name: /seal invoices/i })
    expect(hit.querySelector("mark")).toHaveTextContent("seal")
    fireEvent.click(hit)
    expect(feed.scrollTop).toBe(284)
    expect(row).toHaveClass("is-search-target")
    expect(onReveal).toHaveBeenCalled()
  })

  it("says so when nothing matches, and offers older messages", () => {
    mocks.hasNextPage = true
    render(() => <ChatSearchMedia threadId="thread-1" />)
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "tides" },
    })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("No messages match.")
    fireEvent.click(
      screen.getByRole("button", { name: "Search older messages" })
    )
    expect(mocks.fetchNextPage).toHaveBeenCalled()
  })

  it("focuses the field when the header asks to search", async () => {
    render(() => <ChatSearchMedia threadId="thread-1" />)
    requestChatSearch()
    flush()
    await Promise.resolve()
    expect(document.activeElement).toBe(screen.getByRole("searchbox"))
  })

  it("does not take focus for a request an earlier panel answered", async () => {
    requestChatSearch()
    const first = render(() => <ChatSearchMedia threadId="thread-1" />)
    flush()
    await Promise.resolve()
    first.unmount()
    render(() => <ChatSearchMedia threadId="thread-1" />)
    flush()
    await Promise.resolve()
    expect(document.activeElement).not.toBe(screen.getByRole("searchbox"))
  })

  it("opens a requested tab once, then later panels open on Messages", () => {
    requestChatSearch("media")
    const first = render(() => <ChatSearchMedia threadId="thread-1" />)
    flush()
    expect(screen.getByRole("button", { name: "Media" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    first.unmount()
    render(() => <ChatSearchMedia threadId="thread-1" />)
    flush()
    expect(screen.getByRole("button", { name: "Messages" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("does not load a media thumbnail from an unsafe URL", () => {
    mocks.artifacts = [
      {
        ...artifact("bad", "bad.png", "image/png", "png"),
        previewURL: "javascript:alert(1)",
      },
    ]
    render(() => <ChatSearchMedia threadId="thread-1" />)
    fireEvent.click(screen.getByRole("button", { name: "Media" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Open bad.png" }).querySelector("img")
    ).toBeNull()
  })

  it("lists this chat's images and files from the chat's own artifacts", () => {
    mocks.artifacts = [
      artifact("img", "seal.png", "image/png", "png"),
      artifact("doc", "invoice.pdf", "application/pdf", "pdf"),
    ]
    render(() => <ChatSearchMedia threadId="thread-1" />)

    fireEvent.click(screen.getByRole("button", { name: "Media" }))
    flush()
    expect(mocks.artifactCalls.at(-1)).toEqual({
      agentId: "thread-1",
      filters: { kind: "image" },
    })
    const image = screen.getByRole("button", { name: "Open seal.png" })
    expect(image.querySelector("img")).toHaveAttribute(
      "src",
      "https://cdn/img.png"
    )
    expect(
      screen.queryByRole("button", { name: "Open invoice.pdf" })
    ).toBeNull()
    fireEvent.click(image)
    expect(mocks.viewArtifact).toHaveBeenCalledWith("img", "thread-1")

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    flush()
    expect(mocks.artifactCalls.at(-1)).toEqual({
      agentId: "thread-1",
      filters: { surface: "documents" },
    })
    expect(
      screen.getByRole("button", { name: "Open invoice.pdf" })
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Open seal.png" })).toBeNull()
  })
})
