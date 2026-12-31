import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createChatScrollController } from "@/lib/chat/scrollController"
import type { Memory } from "@/types/memory"
import ChatSearchMedia from "./ChatSearchMedia"
import { requestChatSearch } from "./chatSearchRequest"

const mocks = vi.hoisted(() => ({
  messages: [] as unknown[],
  hasNextPage: (): boolean => false,
  error: (): string => "",
  historyState: (): string => "",
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
  viewArtifact: vi.fn(),
  artifactCalls: [] as Array<{ agentId: string; filters: unknown }>,
  artifacts: [] as unknown[],
  hasMoreMedia: (): boolean => false,
  fetchMoreMedia: vi.fn(),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    messages: () => mocks.messages,
    hasNextPage: () => mocks.hasNextPage(),
    hasUnrevealedPages: () => false,
    isFetchingNextPage: () => mocks.historyState() === "paging",
    isLoading: () => mocks.historyState() === "loading",
    isFetching: () => mocks.historyState() === "refresh",
    isError: () =>
      mocks.error() === "Links" || mocks.historyState() === "failed",
    refetch: mocks.refetch,
    fetchNextPage: mocks.fetchNextPage,
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.viewArtifact }),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: (
    agentId: () => string,
    filters: () => unknown
  ) => {
    mocks.artifactCalls.push({ agentId: agentId(), filters: filters() })
    return {
      isPending: false,
      get isError() {
        return ["Files", "media", "page"].includes(mocks.error())
      },
      refetch: mocks.refetch,
      get isSuccess() {
        return !this.isError
      },
      get isFetchNextPageError() {
        return mocks.error() === "page"
      },
      isFetching: false,
      get hasNextPage() {
        return mocks.hasMoreMedia()
      },
      isFetchingNextPage: false,
      fetchNextPage: mocks.fetchMoreMedia,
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
    mocks.hasNextPage = () => false
    mocks.artifactCalls = []
    mocks.artifacts = []
    mocks.hasMoreMedia = () => false
    mocks.fetchMoreMedia.mockReset()
    mocks.viewArtifact.mockReset()
    mocks.fetchNextPage.mockReset()
    mocks.error = () => ""
    mocks.historyState = () => ""
    mocks.refetch.mockReset()
  })
  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("finds messages in this chat and reveals the one picked on a column-reverse feed", () => {
    const feed = document.createElement("div")
    feed.className = "messages-scroll-view"
    const content = document.createElement("div")
    content.innerHTML =
      '<div data-message-id="p1"><div class="chat-message-row is-user">prompt</div><div class="chat-message-row">reply</div></div>'
    feed.append(content)
    document.body.append(feed)

    // Model a column-reverse feed: scrollTop is 0 at latest and negative above it.
    let scrollTop = 0
    const maxScroll = 2400
    Object.defineProperties(feed, {
      scrollHeight: { configurable: true, get: () => 3000 },
      clientHeight: { configurable: true, get: () => 600 },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.min(0, Math.max(-maxScroll, value))
        },
      },
    })
    feed.getBoundingClientRect = () =>
      ({ top: 48, bottom: 648, height: 600 }) as DOMRect
    // The matched prompt sits 800px above the feed's top edge at scrollTop 0.
    const row = feed.querySelector<HTMLElement>(".is-user")!
    row.getBoundingClientRect = () => {
      const top = 48 - 800 - scrollTop
      return { top, bottom: top + 40, height: 40 } as DOMRect
    }
    const controller = createChatScrollController(feed, content)
    window.__dittoChatScrollWrites = {}
    const onReveal = vi.fn()

    try {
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
      // Reveals to negative scrollTop placing row.top at feed.top (48) + 16px margin = 64.
      expect(feed.scrollTop).toBe(-816)
      expect(row.getBoundingClientRect().top).toBe(64)
      expect(window.__dittoChatScrollWrites?.reveal).toBe(1)
      expect(row).toHaveClass("is-search-target")
      expect(onReveal).toHaveBeenCalled()

      // Revealing the same match from further up history moves back down toward it.
      feed.scrollTop = -1600
      fireEvent.click(hit)
      expect(feed.scrollTop).toBe(-816)
      expect(row.getBoundingClientRect().top).toBe(64)
      expect(window.__dittoChatScrollWrites?.reveal).toBe(2)
    } finally {
      controller.dispose()
    }
  })

  it.each([
    "Files",
    "Links",
    "moved",
    "unmounted",
    "pointer",
    "switched",
    "failed again",
  ])(
    "keeps keyboard focus in chat details after retry (%s)",
    async (scenario) => {
      const tab = scenario === "Links" ? "Links" : "Files"
      const [error, setError] = createSignal<string>(tab)
      mocks.error = error
      const retry = Promise.withResolvers<void>()
      mocks.refetch.mockReturnValueOnce(retry.promise)
      const [thread, setThread] = createSignal("thread-1")
      const panel = render(() => <ChatSearchMedia threadId={thread()} />)
      const selected = screen.getByRole("button", { name: tab })
      fireEvent.click(selected)
      flush()
      const button = screen.getByRole("button", { name: "Try again" })
      button.focus()
      fireEvent.click(button, { detail: scenario === "pointer" ? 1 : 0 })
      expect(mocks.refetch).toHaveBeenCalledOnce()
      const field = screen.getByRole("searchbox")
      if (scenario === "moved") field.focus()
      if (scenario === "unmounted") panel.unmount()
      setError("")
      flush()
      if (scenario === "switched") setThread("thread-2")
      if (scenario === "failed again") setError(tab)
      flush()
      retry.resolve()
      await retry.promise
      await new Promise(requestAnimationFrame)
      expect(button).not.toBeInTheDocument()
      if (scenario === "moved") expect(field).toHaveFocus()
      else if (scenario === "failed again")
        expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus()
      else if (
        scenario === "unmounted" ||
        scenario === "pointer" ||
        scenario === "switched"
      )
        expect(document.body).toHaveFocus()
      else expect(selected).toHaveFocus()
    }
  )

  it.each(["loading", "refresh", "failed", "cached", "moved", "pointer"])(
    "keeps chat search usable when history is unavailable (%s)",
    async (scenario) => {
      const pending = scenario === "loading" || scenario === "refresh"
      const [state, setState] = createSignal<string>(
        pending ? scenario : "failed"
      )
      mocks.historyState = state
      const request = Promise.withResolvers<void>()
      mocks.refetch.mockReturnValueOnce(request.promise)
      render(() => <ChatSearchMedia threadId="thread-1" />)
      const field = screen.getByRole("searchbox")
      const query = scenario === "cached" ? "invoice" : "tides"
      fireEvent.input(field, { target: { value: query } })
      flush()
      expect(screen.queryByText("No messages match.")).toBeNull()
      if (pending) {
        expect(screen.getByRole("status")).toHaveTextContent(
          "Loading chat details…"
        )
        return
      }
      if (scenario === "cached")
        expect(screen.getByRole("status")).toHaveTextContent("1 match")
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Chat details could not load."
      )
      const retry = screen.getByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "pointer" ? 1 : 0 })
      expect(mocks.refetch).toHaveBeenCalledOnce()
      setState("loading")
      flush()
      expect(screen.queryByText("No messages match.")).toBeNull()
      const other = document.createElement("button")
      document.body.append(other)
      if (scenario === "moved") other.focus()
      setState("")
      flush()
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      expect(field).toHaveValue(query)
      expect(screen.queryByRole("alert")).toBeNull()
      if (scenario === "moved") expect(other).toHaveFocus()
      else if (scenario === "pointer") expect(field).not.toHaveFocus()
      else expect(field).toHaveFocus()
      expect(screen.getByRole("status")).toHaveTextContent(
        scenario === "cached" ? "1 match" : "No messages match."
      )
    }
  )

  it("says so when nothing matches, and offers older messages", () => {
    mocks.hasNextPage = () => true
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

  it("keeps focus and blocks repeat searches while loading older messages", () => {
    const [state, setState] = createSignal("")
    mocks.historyState = state
    mocks.hasNextPage = () => true
    render(() => <ChatSearchMedia threadId="thread-1" />)
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "tides" },
    })
    flush()
    const button = screen.getByRole("button", { name: "Search older messages" })
    button.focus()
    fireEvent.click(button)
    setState("paging")
    flush()
    expect(button).toHaveFocus()
    expect(button).toHaveAccessibleName("Loading older messages…")
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(button)
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
    setState("")
    flush()
    expect(button).toHaveAccessibleName("Search older messages")
    expect(button).not.toHaveAttribute("aria-disabled")
    expect(button).not.toHaveAttribute("aria-busy")
    fireEvent.click(button)
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(2)
  })

  it.each(["last", "more", "pointer", "moved", "changed"])(
    "restores dropped keyboard focus after searching older messages (%s)",
    async (scenario) => {
      const [more, setMore] = createSignal(true)
      mocks.hasNextPage = more
      const request = Promise.withResolvers<void>()
      mocks.fetchNextPage.mockReturnValueOnce(request.promise)
      render(() => <ChatSearchMedia threadId="thread-1" />)
      const field = screen.getByRole("searchbox")
      fireEvent.input(field, { target: { value: "tides" } })
      flush()
      const button = screen.getByRole("button", {
        name: "Search older messages",
      })
      button.focus()
      fireEvent.click(button, { detail: scenario === "pointer" ? 1 : 0 })
      expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
      const other = document.createElement("button")
      document.body.append(other)
      if (scenario === "moved") other.focus()
      if (scenario === "changed")
        fireEvent.input(field, { target: { value: "other" } })
      if (scenario !== "more") setMore(false)
      flush()
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      if (scenario === "last") expect(field).toHaveFocus()
      else if (scenario === "more") expect(button).toHaveFocus()
      else if (scenario === "moved") expect(other).toHaveFocus()
      else expect(field).not.toHaveFocus()
    }
  )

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

  it("opens a requested tab once, then later panels open on their own default", () => {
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
    expect(screen.getByRole("button", { name: "Files" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("opens on links when they are all the chat has", () => {
    mocks.messages = [pair("p1", "See https://example.com/ref", "Done.")]
    render(() => <ChatSearchMedia threadId="thread-1" />)
    expect(screen.getByRole("button", { name: "Links" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com/ref"
    )
  })

  it("shows matches in place of the tabs only while something is typed", () => {
    render(() => <ChatSearchMedia threadId="thread-1" />)
    const field = screen.getByRole("searchbox")
    fireEvent.input(field, { target: { value: "seal" } })
    flush()
    expect(screen.queryByRole("button", { name: "Files" })).toBeNull()
    fireEvent.input(field, { target: { value: "" } })
    flush()
    expect(screen.getByRole("button", { name: "Files" })).toBeVisible()
    expect(screen.queryByText("1 match")).toBeNull()
  })

  it.each(["media", "page"])(
    "retries the failed media request and keeps earlier images (%s)",
    async (failure) => {
      const [error, setError] = createSignal(failure)
      mocks.error = error
      const paging = failure === "page"
      mocks.hasMoreMedia = () => error() === "page"
      if (paging)
        mocks.artifacts = [artifact("img", "seal.png", "image/png", "png")]
      const request = Promise.withResolvers<void>()
      const retry = paging ? mocks.fetchMoreMedia : mocks.refetch
      retry.mockReturnValueOnce(request.promise)
      render(() => <ChatSearchMedia threadId="thread-1" />)
      const media = screen.getByRole("button", { name: "Media" })
      fireEvent.click(media)
      flush()
      expect(screen.getByRole("alert")).toBeVisible()
      if (paging)
        expect(
          screen.getByRole("button", { name: "Open seal.png" })
        ).toBeVisible()
      const button = screen.getByRole("button", { name: "Try again" })
      button.focus()
      fireEvent.click(button)
      expect(retry).toHaveBeenCalledOnce()
      expect(
        paging ? mocks.refetch : mocks.fetchMoreMedia
      ).not.toHaveBeenCalled()
      setError("")
      flush()
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      expect(screen.queryByRole("alert")).toBeNull()
      expect(media).toHaveFocus()
    }
  )

  it.each(["last", "more", "pointer", "moved", "switched"])(
    "restores dropped keyboard focus after loading media (%s)",
    async (scenario) => {
      const [more, setMore] = createSignal(true)
      mocks.hasMoreMedia = more
      const request = Promise.withResolvers<void>()
      mocks.fetchMoreMedia.mockReturnValueOnce(request.promise)
      render(() => <ChatSearchMedia threadId="thread-1" />)
      const media = screen.getByRole("button", { name: "Media" })
      fireEvent.click(media)
      flush()
      const button = screen.getByRole("button", { name: "Load more" })
      button.focus()
      fireEvent.click(button, { detail: scenario === "pointer" ? 1 : 0 })
      expect(mocks.fetchMoreMedia).toHaveBeenCalledOnce()
      const field = screen.getByRole("searchbox")
      if (scenario === "moved") field.focus()
      if (scenario === "switched")
        fireEvent.click(screen.getByRole("button", { name: "Links" }))
      if (scenario !== "more") setMore(false)
      flush()
      request.resolve()
      await request.promise
      await new Promise(requestAnimationFrame)
      if (scenario === "last") expect(media).toHaveFocus()
      else if (scenario === "more") expect(button).toHaveFocus()
      else if (scenario === "moved") expect(field).toHaveFocus()
      else expect(document.body).toHaveFocus()
    }
  )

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
    expect(screen.queryByRole("button", { name: /invoice.pdf/ })).toBeNull()
    fireEvent.click(image)
    expect(mocks.viewArtifact).toHaveBeenCalledWith("img", "thread-1")

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    flush()
    expect(mocks.artifactCalls.at(-1)).toEqual({
      agentId: "thread-1",
      filters: { surface: "documents" },
    })
    expect(screen.getByRole("button", { name: /^invoice.pdf/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Open seal.png" })).toBeNull()
  })

  it.each([
    ["opens on Media", "", "Media"],
    ["prefers links", " https://example.com/a", "Links"],
  ])("%s when a picture is the only file", (_name, extra, tab) => {
    mocks.messages = [
      {
        ...pair("m1", "Look" + extra, "Ok."),
        input: [
          { type: "text", content: "Look" + extra },
          { type: "image", content: "https://cdn/1", artifactId: "img-1" },
        ],
      },
    ]
    render(() => <ChatSearchMedia threadId="thread-1" />)
    expect(screen.getByRole("button", { name: tab })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })
})
