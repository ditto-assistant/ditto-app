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
import { FLAG_CHAT_LINK_PREVIEWS } from "@/api/features"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useCachedFeature } from "@/hooks/useFeatures"
import { LinkPreviewCard } from "./LinkPreviewCard"

function FlagGatedChatMarkdown(props: { text: string }) {
  const enabled = useCachedFeature(FLAG_CHAT_LINK_PREVIEWS)
  return (
    <MarkdownRenderer math linkPreviews={enabled()}>
      {props.text}
    </MarkdownRenderer>
  )
}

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

  it("renders a bare URL in message text as a preview card, not raw URL text", async () => {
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
      >{`Check this out: ${bareUrl}`}</MarkdownRenderer>
    ))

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

  it("renders a markdown link as a preview card and uses its label as a fallback", async () => {
    const url = "https://docs.example.com/guides/setup"
    fetchDittoAPIMock.mockResolvedValueOnce({
      err: new Error("timeout"),
    })

    render(() => (
      <MarkdownRenderer linkPreviews>
        {`Follow the [Getting Started Guide](${url}) to configure.`}
      </MarkdownRenderer>
    ))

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
      >{`Ready to post:\n${intentUrl}`}</MarkdownRenderer>
    ))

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
      <MarkdownRenderer linkPreviews>{`${prefix()} ${url}`}</MarkdownRenderer>
    ))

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

  it("renders exactly as today when the chat_link_previews feature flag is off (default)", () => {
    const bareUrl =
      "https://x.com/intent/post?text=Hello&url=https%3A%2F%2Fexample.com"
    const { container } = render(() => (
      <FlagGatedChatMarkdown text={`See ${bareUrl}`} />
    ))

    // Flag is off by default: no preview card, no API fetch, standard <a> with raw URL text
    expect(screen.queryByTestId("link-preview-card")).not.toBeInTheDocument()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
    const anchor = container.querySelector("a")
    expect(anchor).toBeInTheDocument()
    expect(anchor).toHaveAttribute("href", bareUrl)
    expect(anchor?.textContent).toBe(bareUrl)
  })

  it("activates preview cards when the chat_link_previews feature flag is turned on", async () => {
    setTestFlags({ [FLAG_CHAT_LINK_PREVIEWS]: true })
    const url = "https://example.com/flagged"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url,
        domain: "example.com",
        title: "Flagged Preview Card",
        fetched: true,
      },
    })

    render(() => <FlagGatedChatMarkdown text={`Check ${url}`} />)

    await waitFor(() => {
      expect(screen.getByTestId("link-preview-title")).toHaveTextContent(
        "Flagged Preview Card"
      )
    })
  })

  it("clears stale long-press click suppression on a new touch and suppresses native context menu", async () => {
    const url = "https://example.com/touch-card"
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: { url, domain: "example.com", title: "Touch Card", fetched: true },
    })

    const { container } = render(() => <LinkPreviewCard url={url} />)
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

    const [text, setText] = createSignal(`Intro ${url}`)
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

    // Stream finishes after appending more text to the same paragraph
    setText(`Intro ${url} and more streamed words`)
    setStreaming(false)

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
      expect(observed.length).toBe(10)

      // Admit all 10 as intersecting; cap keeps concurrently mounted cards <= 8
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
      expect(fetchDittoAPIMock).toHaveBeenCalledTimes(8)
    } finally {
      globalThis.IntersectionObserver = origIO
    }
  })
})
