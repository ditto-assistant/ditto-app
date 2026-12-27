/// <reference lib="dom" />
import { createSignal } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"

const fetchDittoAPIMock = vi.hoisted(() => vi.fn())
const copyTextToClipboardMock = vi.hoisted(() =>
  vi.fn((_text: string) => Promise.resolve(true))
)

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: fetchDittoAPIMock,
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: copyTextToClipboardMock,
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))
vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryShare", () => ({
  useMemoryShare: () => ({ isSuccess: true, isError: false, data: null }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactPreview: () => ({ isSuccess: true, data: null }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))
vi.mock("@/components/ArtifactMentionPreview", () => ({
  ArtifactMentionPreview: () => null,
}))

import { clearLinkPreviewCache } from "@/api/linkPreview"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { placeInlineLinkPreview } from "./InlineLinkPreviewPopover"
import { LinkPreviewCard } from "./LinkPreviewCard"

/** Previews load only after the person presses this button. */
const showPreview = async () =>
  fireEvent.click(await screen.findByTestId("link-preview-show"))

describe("chat link preview cards", () => {
  beforeEach(() => {
    clearLinkPreviewCache()
    fetchDittoAPIMock.mockReset()
    copyTextToClipboardMock.mockClear()
    setTestFlags({})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("renders a bare URL alone in its paragraph as a preview card, not raw URL text", async () => {
    const bareUrl =
      "https://example.com/articles/how-ditto-remembers?utm_source=chat&ref=long"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: bareUrl,
        domain: "example.com",
        title: "How Ditto Remembers Everything",
        description: "A compact memory architecture overview.",
        image: "https://cdn.example.com/memory-og.png",
        favicon: "https://example.com/favicon.ico",
        siteName: "Example Blog",
        fetched: true,
      },
    })

    const { container } = render(() => (
      <MarkdownRenderer
        linkPreviews
      >{`Check this out:\n\n${bareUrl}`}</MarkdownRenderer>
    ))

    // Shown as a plain card: nothing has been fetched or loaded.
    await screen.findByTestId("link-preview-show")
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
    expect(container.querySelector("img")).toBeNull()
    await showPreview()

    await waitFor(() => {
      expect(screen.getByTestId("link-preview-card")).toBeInTheDocument()
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "How Ditto Remembers Everything"
      )
    })

    expect(screen.getByTestId("link-preview-domain")).toHaveTextContent(
      "example.com"
    )
    expect(container.querySelector(".link-preview-thumb")).toHaveAttribute(
      "src",
      "https://cdn.example.com/memory-og.png"
    )
    // Raw URL text must not be rendered visibly in the bubble
    expect(container.textContent).not.toContain(bareUrl)
    expect(container.textContent).not.toContain("utm_source=chat")
  })

  it("renders a markdown link alone in its paragraph as a card and uses its label as a fallback", async () => {
    const url = "https://docs.example.com/guides/setup"
    fetchDittoAPIMock.mockResolvedValueOnce({
      err: new Error("timeout"),
    })

    render(() => (
      <MarkdownRenderer linkPreviews>
        {`Follow this to configure:\n\n[Getting Started Guide](${url})`}
      </MarkdownRenderer>
    ))

    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-card")).toHaveAttribute(
        "data-preview-state",
        "fallback"
      )
    })

    expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
      "Getting Started Guide"
    )
    expect(screen.getByTestId("link-preview-domain")).toHaveTextContent(
      "docs.example.com"
    )
  })

  it("shows the target post or site for an X intent URL, never the raw query string", async () => {
    const intentUrl =
      "https://x.com/intent/post?text=Launching+Ditto+link+cards+today!&url=https%3A%2F%2Fheyditto.ai%2Fblog%2Flink-cards"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: intentUrl,
        resolvedUrl: "https://heyditto.ai/blog/link-cards",
        domain: "heyditto.ai",
        title: "Link Preview Cards in Ditto Chat",
        description: "Clean link previews for every URL.",
        image: "https://heyditto.ai/og/link-cards.png",
        favicon: "https://heyditto.ai/favicon.ico",
        isIntent: true,
        intentAction: "Post on X",
        intentText: "Launching Ditto link cards today!",
        fetched: true,
      },
    })

    const { container } = render(() => (
      <MarkdownRenderer
        linkPreviews
      >{`Ready to post:\n\n${intentUrl}`}</MarkdownRenderer>
    ))

    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Link Preview Cards in Ditto Chat"
      )
    })

    expect(screen.getByTestId("link-preview-intent-badge")).toHaveTextContent(
      "Post on X"
    )
    expect(screen.getByTestId("link-preview-domain")).toHaveTextContent(
      "heyditto.ai"
    )
    // Raw intent query string must not appear visibly
    expect(container.textContent).not.toContain("intent/post?text=")
    expect(container.textContent).not.toContain("https%3A%2F%2F")

    // The anchor href and copy action still preserve the full original intent URL
    const anchor = container.querySelector("a.link-preview-card")
    expect(anchor).toHaveAttribute("href", intentUrl)
  })

  it("renders a compact fallback row with domain and short path when fetch fails, never a blank card", async () => {
    const failingUrl =
      "https://news.example.com/2026/12/compact-cards?tracking=12345&session=xyz"
    fetchDittoAPIMock.mockRejectedValueOnce(new Error("Network error"))

    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>{failingUrl}</MarkdownRenderer>
    ))

    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-card")).toHaveAttribute(
        "data-preview-state",
        "fallback"
      )
    })

    const title = screen.getByTestId("link-preview-title")
    const domain = screen.getByTestId("link-preview-domain")
    expect(title.textContent?.trim()).toBe(
      "news.example.com/2026/12/compact-cards"
    )
    expect(domain.textContent?.trim()).toContain("news.example.com")
    expect(container.textContent).not.toContain("tracking=12345")
  })

  it("keeps the full URL openable via tap and copyable via button or long-press", async () => {
    const fullUrl =
      "https://x.com/intent/post?text=Hello+world&url=https%3A%2F%2Fexample.com%2Fpost"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: fullUrl,
        domain: "example.com",
        title: "Example Post",
        isIntent: true,
        intentAction: "Post on X",
        fetched: true,
      },
    })

    const { container } = render(() => <LinkPreviewCard url={fullUrl} />)

    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Example Post"
      )
    })

    // Tap opens full URL
    const anchor = container.querySelector("a.link-preview-card")!
    expect(anchor).toHaveAttribute("href", fullUrl)
    expect(anchor).toHaveAttribute("target", "_blank")
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer")

    // Copy button copies full URL
    fireEvent.click(screen.getByTestId("link-preview-copy"))
    await waitFor(() => {
      expect(copyTextToClipboardMock).toHaveBeenCalledWith(fullUrl)
    })

    // Long-press on touch copies full URL
    copyTextToClipboardMock.mockClear()
    vi.useFakeTimers()
    fireEvent.pointerDown(anchor, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(copyTextToClipboardMock).toHaveBeenCalledWith(fullUrl)
  })

  it("caches previews across re-renders so it does not refetch", async () => {
    const url = "https://example.com/cached-article"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url,
        domain: "example.com",
        title: "Cached Article",
        fetched: true,
      },
    })

    const [prefix, setPrefix] = createSignal("First render:")
    render(() => (
      <MarkdownRenderer
        linkPreviews
      >{`${prefix()}\n\n${url}`}</MarkdownRenderer>
    ))

    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Cached Article"
      )
    })
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)

    // Re-render with updated surrounding text
    setPrefix("Second render:")
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Cached Article"
      )
    })
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
  })

  it("keeps plain links for mailto, relative, and local URLs even when link previews are on", () => {
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Email [support](mailto:hi@example.com), visit [local](http://localhost:3000/dev), or [settings](/settings).`}
      </MarkdownRenderer>
    ))

    expect(screen.queryByTestId("link-preview-card")).not.toBeInTheDocument()
    const links = Array.from(container.querySelectorAll("a"))
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "mailto:hi@example.com",
      "http://localhost:3000/dev",
      "/settings",
    ])
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
  })

  it("renders plain anchors on surfaces without link previews", () => {
    const bareUrl =
      "https://x.com/intent/post?text=Hello&url=https%3A%2F%2Fexample.com"
    const { container } = render(() => (
      <MarkdownRenderer math>{`See ${bareUrl}`}</MarkdownRenderer>
    ))

    expect(screen.queryByTestId("link-preview-card")).not.toBeInTheDocument()
    expect(container.querySelector(".chat-inline-link")).not.toBeInTheDocument()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
    const anchor = container.querySelector("a")
    expect(anchor).toHaveAttribute("href", bareUrl)
    expect(anchor?.textContent).toBe(bareUrl)
  })

  it("clears stale long-press click suppression on a new touch and suppresses native context menu", async () => {
    const url = "https://example.com/touch-card"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: { url, domain: "example.com", title: "Touch Card", fetched: true },
    })

    const { container } = render(() => <LinkPreviewCard url={url} />)
    await showPreview()
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Touch Card"
      )
    })

    const anchor = container.querySelector("a.link-preview-card")!
    // Native context menu is prevented on long-press
    const ctxEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    anchor.dispatchEvent(ctxEvent)
    expect(ctxEvent.defaultPrevented).toBe(true)

    // Long press without a following click sets swallowClick, then a fresh touch
    // clears it so the subsequent tap is NOT suppressed.
    vi.useFakeTimers()
    fireEvent.pointerDown(anchor, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    })
    await vi.advanceTimersByTimeAsync(500)
    fireEvent.pointerUp(anchor, { pointerType: "touch" })

    fireEvent.pointerDown(anchor, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    })
    fireEvent.pointerUp(anchor, { pointerType: "touch" })
    const tapEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    })
    anchor.dispatchEvent(tapEvent)
    expect(tapEvent.defaultPrevented).toBe(false)
  })

  it("defers portal mounting while streaming and mounts cleanly once streaming finishes", async () => {
    const url = "https://example.com/streaming-remount"
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        url,
        domain: "example.com",
        title: "Streaming Card",
        fetched: true,
      },
    })

    const [text, setText] = createSignal(`Intro\n\n${url}`)
    const [streaming, setStreaming] = createSignal(true)
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews streaming={streaming()}>
        {text()}
      </MarkdownRenderer>
    ))

    // During streaming: compact placeholder renders, no portal card mounted or fetched yet
    expect(
      container.querySelector(".chat-link-preview-placeholder")
    ).toBeInTheDocument()
    expect(
      container.querySelector('[data-testid="link-preview-card"]')
    ).not.toBeInTheDocument()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()

    // Stream finishes after appending another paragraph
    setText(`Intro\n\n${url}\n\nand more streamed words`)
    setStreaming(false)

    await showPreview()
    await waitFor(() => {
      const card = container.querySelector('[data-testid="link-preview-card"]')
      expect(card).toBeInTheDocument()
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Streaming Card"
      )
    })
  })

  it("lazily mounts preview cards on viewport intersection and caps active previews per message", async () => {
    const observed: Element[] = []
    let observerCallback: IntersectionObserverCallback | undefined

    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        observerCallback = cb
      }
      observe(el: Element) {
        observed.push(el)
      }
      unobserve() {}
      disconnect() {}
    }

    const origIO = globalThis.IntersectionObserver
    // @ts-expect-error test stub
    globalThis.IntersectionObserver = FakeIntersectionObserver
    try {
      fetchDittoAPIMock.mockImplementation((path: string) =>
        Promise.resolve({
          ok: {
            url: path,
            domain: "example.com",
            title: "Lazy Loaded",
            fetched: true,
          },
        })
      )

      const urls = Array.from(
        { length: 10 },
        (_, i) => `https://example.com/item-${i}`
      )
      render(() => (
        <MarkdownRenderer linkPreviews>{urls.join("\n\n")}</MarkdownRenderer>
      ))

      // Before intersection, zero cards are mounted and zero fetches fire
      expect(screen.queryByTestId("link-preview-card")).not.toBeInTheDocument()
      expect(fetchDittoAPIMock).not.toHaveBeenCalled()
      expect(observed).toHaveLength(8)
      const slots = document.querySelectorAll(".chat-link-preview-slot")
      expect(observed).toEqual(Array.from(slots).slice(0, 8))
      expect(slots[7]).toHaveClass("is-preview-reserved")
      expect(slots[8]).not.toHaveClass("is-preview-reserved")
      expect(slots[8].querySelector("a")).toHaveAttribute("href", urls[8])

      // Enter the reply from below, then scroll up past the earlier links.
      observerCallback!(
        [
          {
            target: observed[7],
            isIntersecting: true,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      )
      const lastCard = await screen.findByTestId("link-preview-card")
      expect(slots[7]).toContainElement(lastCard)

      observerCallback!(
        observed.map(
          (target) =>
            ({
              isIntersecting: true,
              target,
            }) as IntersectionObserverEntry
        ),
        {} as IntersectionObserver
      )

      await waitFor(() => {
        expect(screen.getAllByTestId("link-preview-card")).toHaveLength(8)
      })
      expect(slots[7]).toContainElement(lastCard)
      expect(fetchDittoAPIMock).not.toHaveBeenCalled()
    } finally {
      globalThis.IntersectionObserver = origIO
    }
  })
})

describe("link preview card", () => {
  beforeEach(() => {
    clearLinkPreviewCache()
    fetchDittoAPIMock.mockReset()
  })

  it("can be asked again after a failure", async () => {
    fetchDittoAPIMock.mockResolvedValueOnce({ err: new Error("timeout") })
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: { url: "u", domain: "example.com", title: "Second", fetched: true },
    })
    render(() => <LinkPreviewCard url="https://example.com/retry" />)
    await showPreview()
    await waitFor(() =>
      expect(screen.getByTestId("link-preview-card")).toHaveAttribute(
        "data-preview-state",
        "fallback"
      )
    )
    await showPreview()
    await waitFor(() =>
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Second"
      )
    )
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId("link-preview-show")).not.toBeInTheDocument()
  })

  it("asks again when the card gets another address", async () => {
    fetchDittoAPIMock.mockImplementation(() =>
      Promise.resolve({
        ok: { url: "u", domain: "example.com", title: "First", fetched: true },
      })
    )
    const [url, setUrl] = createSignal("https://example.com/one")
    render(() => <LinkPreviewCard url={url()} />)
    await showPreview()
    await waitFor(() =>
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "First"
      )
    )
    expect(screen.queryByTestId("link-preview-show")).not.toBeInTheDocument()
    setUrl("https://example.com/two")
    await screen.findByTestId("link-preview-show")
    expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
      "example.com/two"
    )
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
  })
})

describe("inline chat links", () => {
  beforeEach(() => {
    clearLinkPreviewCache()
    fetchDittoAPIMock.mockReset()
    copyTextToClipboardMock.mockClear()
    setTestFlags({})
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("renders a link inside prose with an icon without fetching a preview", () => {
    const url = "https://docs.example.com/guides/setup?ref=chat"
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Follow the [Getting Started Guide](${url}) to configure.`}
      </MarkdownRenderer>
    ))

    const link = container.querySelector("a.chat-inline-link")!
    expect(link).toHaveAttribute("href", url)
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
    expect(link.textContent).toBe("Getting Started Guide")
    expect(link.querySelector(".chat-inline-link-icon")).not.toBeNull()
    // Still one sentence: no card, no slot, no metadata request.
    expect(container.querySelector("p")?.textContent).toBe(
      "Follow the Getting Started Guide to configure."
    )
    expect(screen.queryByTestId("link-preview-card")).not.toBeInTheDocument()
    expect(container.querySelector(".chat-link-preview-slot")).toBeNull()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
  })

  it("shows a bare URL in prose as its domain, keeping the full URL for screen readers", () => {
    const url = "https://news.example.com/2026/12/story?tracking=1"
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>{`Read ${url} today`}</MarkdownRenderer>
    ))

    const link = container.querySelector("a.chat-inline-link")!
    expect(link.textContent).toBe("news.example.com")
    expect(link).toHaveAttribute("aria-label", url)
    expect(container.textContent).not.toContain("tracking=1")
  })

  it("treats a link with surrounding words, or several links, as prose", () => {
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {
          "[One](https://one.example.com) and [Two](https://two.example.com)\n\nSee https://three.example.com\n\n- [Four](https://four.example.com)"
        }
      </MarkdownRenderer>
    ))

    expect(container.querySelectorAll("a.chat-inline-link")).toHaveLength(4)
    expect(container.querySelector(".chat-link-preview-slot")).toBeNull()
  })

  it("loads nothing while a reply with links is shown", async () => {
    const reply = [
      "See [the docs](https://a.docs.example.com/x?y=1) and https://b.example.org/z.",
      "https://c.example.net/alone?q=1",
      "[Alone](https://d.example.net/labelled)",
      "- [`code`](https://e.example.net) and <https://f.example.net>",
      "[Share](https://x.com/intent/post?url=https%3A%2F%2Fg.example.net)",
    ].join("\n\n")
    // What a refused or failed preview, and a preview with an icon, answer.
    for (const answer of [
      { err: "no" },
      {
        ok: {
          url: "https://c.example.net/alone?q=1",
          domain: "c.example.net",
          title: "C",
          favicon: "https://icons.example.net/i.png",
          fetched: true,
        },
      },
    ]) {
      clearLinkPreviewCache()
      fetchDittoAPIMock.mockResolvedValue(answer)
      const [streaming, setStreaming] = createSignal(true)
      const { container, unmount } = render(() => (
        <MarkdownRenderer linkPreviews streaming={streaming()}>
          {reply}
        </MarkdownRenderer>
      ))
      const loaders = () =>
        [...document.querySelectorAll("*")].filter(
          (element) =>
            /^(img|iframe|video|audio|source|embed|object|link|script|image)$/i.test(
              element.tagName
            ) ||
            /url\((?!["']?data:)/i.test(element.getAttribute("style") ?? "")
        )
      expect(container.querySelectorAll("a").length).toBeGreaterThan(5)
      expect(loaders()).toEqual([])
      setStreaming(false)
      await waitFor(() =>
        expect(screen.getAllByTestId("link-preview-card").length).toBe(3)
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(loaders()).toEqual([])
      unmount()
    }
  })

  it("keeps the icon on the line of the label's first word", () => {
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {"Read [the full privacy policy](https://example.com/privacy) now."}
      </MarkdownRenderer>
    ))
    const lead = container.querySelector(".chat-inline-link-lead")!
    expect(lead.querySelector(".chat-inline-link-icon")).not.toBeNull()
    expect(lead.textContent).toBe("the")
    expect(container.querySelector("a.chat-inline-link")?.textContent).toBe(
      "the full privacy policy"
    )
  })

  it("opens the preview with Copy on hover and closes after the pointer leaves", async () => {
    const url = "https://docs.example.com/guides/setup?ref=chat"
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        url,
        domain: "docs.example.com",
        title: "Setup guide",
        description: "Configure Ditto in five minutes.",
        fetched: true,
      },
    })
    vi.useFakeTimers()
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Follow the [guide](${url}) to configure.`}
      </MarkdownRenderer>
    ))
    const link = container.querySelector("a.chat-inline-link")!

    // A pointer passing over does not flash a card.
    fireEvent.pointerOver(link, { pointerType: "mouse" })
    await vi.advanceTimersByTimeAsync(100)
    expect(screen.queryByTestId("inline-link-preview")).not.toBeInTheDocument()
    fireEvent.pointerOut(link, { pointerType: "mouse" })
    await vi.advanceTimersByTimeAsync(400)
    expect(screen.queryByTestId("inline-link-preview")).not.toBeInTheDocument()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()

    // Resting on it opens the card, which fetches only when asked.
    fireEvent.pointerOver(link, { pointerType: "mouse" })
    await vi.advanceTimersByTimeAsync(400)
    vi.useRealTimers()
    const popover = await screen.findByTestId("inline-link-preview")
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
    const show = screen.getByTestId("link-preview-show")
    show.focus()
    fireEvent.click(show)
    expect(document.activeElement).toBe(
      popover.querySelector("a.link-preview-card")
    )
    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Setup guide"
      )
    })
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
    expect(popover.querySelector("a.link-preview-card")).toHaveAttribute(
      "href",
      url
    )

    fireEvent.click(screen.getByTestId("link-preview-copy"))
    await waitFor(() => {
      expect(copyTextToClipboardMock).toHaveBeenCalledWith(url)
    })

    // Moving from the link into the card keeps it open; leaving the card
    // closes it.
    fireEvent.pointerOut(link, { pointerType: "mouse", relatedTarget: popover })
    fireEvent.pointerLeave(popover, { pointerType: "mouse" })
    await waitFor(() => {
      expect(
        screen.queryByTestId("inline-link-preview")
      ).not.toBeInTheDocument()
    })
  })

  it("opens the preview on a touch long press without also opening the link", async () => {
    const url = "https://docs.example.com/touch"
    fetchDittoAPIMock.mockResolvedValue({
      ok: { url, domain: "docs.example.com", title: "Touch", fetched: true },
    })
    vi.useFakeTimers()
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Hold [this link](${url}) for a moment.`}
      </MarkdownRenderer>
    ))
    const link = container.querySelector("a.chat-inline-link")!

    fireEvent.pointerDown(link, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(screen.getByTestId("inline-link-preview")).toBeInTheDocument()

    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    link.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    const click = new MouseEvent("click", { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)

    // A plain tap afterwards still opens the link.
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true })
    link.dispatchEvent(tap)
    expect(tap.defaultPrevented).toBe(false)

    // A press outside the card closes it.
    fireEvent.pointerDown(document.body, { pointerType: "touch" })
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.queryByTestId("inline-link-preview")).not.toBeInTheDocument()
  })

  it("places the card below the link, above it when only that fits, and caps it when neither does", () => {
    const viewport = { width: 390, height: 800 }
    // Room below: below, clamped inside the right gutter.
    expect(
      placeInlineLinkPreview({ left: 300, top: 100, bottom: 120 }, viewport)
    ).toEqual({ left: 8, width: 374, maxHeight: 666, top: 126 })
    // Near the bottom: above.
    expect(
      placeInlineLinkPreview({ left: 20, top: 760, bottom: 780 }, viewport)
    ).toEqual({ left: 8, width: 374, maxHeight: 746, bottom: 46 })
    // The measured height decides: 100px below fits an 84px card, not 150px.
    const nearBottom = { left: 20, top: 666, bottom: 686 }
    expect(placeInlineLinkPreview(nearBottom, viewport, 84).top).toBe(692)
    expect(placeInlineLinkPreview(nearBottom, viewport, 150).bottom).toBe(140)
    // Neither side fits: the roomier side, height capped to it.
    expect(
      placeInlineLinkPreview(
        { left: 20, top: 100, bottom: 120 },
        { width: 390, height: 260 },
        400
      )
    ).toEqual({ left: 8, width: 374, maxHeight: 126, top: 126 })
    expect(
      placeInlineLinkPreview(
        { left: 900, top: 100, bottom: 120 },
        { width: 1200, height: 800 }
      )
    ).toEqual({ left: 812, width: 380, maxHeight: 666, top: 126 })
  })

  it("returns focus to the link when Escape closes the card from inside it", async () => {
    const url = "https://docs.example.com/escape"
    fetchDittoAPIMock.mockResolvedValue({
      ok: { url, domain: "docs.example.com", title: "Escape", fetched: true },
    })
    vi.useFakeTimers()
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Press [this link](${url}) then Escape.`}
      </MarkdownRenderer>
    ))
    const link =
      container.querySelector<HTMLAnchorElement>("a.chat-inline-link")!
    fireEvent.pointerOver(link, { pointerType: "mouse" })
    await vi.advanceTimersByTimeAsync(400)
    const copy = screen.getByTestId("link-preview-copy")
    copy.focus()
    expect(document.activeElement).toBe(copy)
    // jsdom has no :focus-visible; make the returned focus look like
    // keyboard focus, which is what would otherwise reopen the card.
    const matches = link.matches.bind(link)
    Object.defineProperty(link, "matches", {
      value: (selector: string) =>
        selector === ":focus-visible" ? true : matches(selector),
    })
    fireEvent.keyDown(document, { key: "Escape" })
    await vi.advanceTimersByTimeAsync(400)
    expect(screen.queryByTestId("inline-link-preview")).not.toBeInTheDocument()
    expect(document.activeElement).toBe(link)
  })

  it("does not swallow a later click after a cancelled long press", async () => {
    const url = "https://docs.example.com/cancel"
    fetchDittoAPIMock.mockResolvedValue({
      ok: { url, domain: "docs.example.com", title: "Cancel", fetched: true },
    })
    vi.useFakeTimers()
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {`Hold [this link](${url}) then scroll.`}
      </MarkdownRenderer>
    ))
    const link = container.querySelector("a.chat-inline-link")!
    fireEvent.pointerDown(link, {
      pointerType: "touch",
      clientX: 1,
      clientY: 1,
    })
    await vi.advanceTimersByTimeAsync(500)
    fireEvent.pointerCancel(link, { pointerType: "touch" })
    const click = new MouseEvent("click", { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
  })

  it("describes an open link by its card and keeps a screen-tall link's card on screen", async () => {
    expect(
      placeInlineLinkPreview(
        { left: 20, top: -200, bottom: 900 },
        { width: 390, height: 800 }
      )
    ).toEqual({ left: 8, width: 374, maxHeight: 784, top: 708 })

    const url = "https://docs.example.com/described"
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        url,
        domain: "docs.example.com",
        title: "Described",
        fetched: true,
      },
    })
    vi.useFakeTimers()
    const { container } = render(() => (
      <MarkdownRenderer
        linkPreviews
      >{`See [this](${url}) now.`}</MarkdownRenderer>
    ))
    const link = container.querySelector("a.chat-inline-link")!
    fireEvent.pointerOver(link, { pointerType: "mouse" })
    await vi.advanceTimersByTimeAsync(400)
    const card = screen.getByTestId("inline-link-preview")
    expect(link.getAttribute("aria-describedby")).toBe(card.id)
    fireEvent.keyDown(document, { key: "Escape" })
    await vi.advanceTimersByTimeAsync(0)
    expect(link.hasAttribute("aria-describedby")).toBe(false)
  })

  it("suppresses the link menu during a pending long press", () => {
    const { container } = render(() => (
      <MarkdownRenderer linkPreviews>
        {"Hold [this](https://docs.example.com/menu) down."}
      </MarkdownRenderer>
    ))
    const link = container.querySelector("a.chat-inline-link")!
    fireEvent.pointerDown(link, {
      pointerType: "touch",
      clientX: 1,
      clientY: 1,
    })
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    link.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
  })

  it("adds page-wide listeners only while a card is open", async () => {
    const url = "https://docs.example.com/listeners"
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        url,
        domain: "docs.example.com",
        title: "Listeners",
        fetched: true,
      },
    })
    const added = vi.spyOn(window, "addEventListener")
    const removed = vi.spyOn(window, "removeEventListener")
    const scrollAdds = () =>
      added.mock.calls.filter(([type]) => type === "scroll").length
    const scrollRemoves = () =>
      removed.mock.calls.filter(([type]) => type === "scroll").length
    try {
      vi.useFakeTimers()
      const { container } = render(() => (
        <MarkdownRenderer linkPreviews>
          {`One [link](${url}) here.\n\nAnother [link](${url}) there.`}
        </MarkdownRenderer>
      ))
      await vi.advanceTimersByTimeAsync(0)
      expect(scrollAdds()).toBe(0)
      const link = container.querySelector("a.chat-inline-link")!
      fireEvent.pointerOver(link, { pointerType: "mouse" })
      await vi.advanceTimersByTimeAsync(400)
      expect(scrollAdds()).toBe(1)
      fireEvent.keyDown(document, { key: "Escape" })
      await vi.advanceTimersByTimeAsync(0)
      expect(scrollRemoves()).toBe(1)
    } finally {
      added.mockRestore()
      removed.mockRestore()
    }
  })
})
