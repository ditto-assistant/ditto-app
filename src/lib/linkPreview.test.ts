import { describe, expect, it } from "vitest"
import {
  buildCompactLinkFallback,
  formatLinkTail,
  isPreviewableLinkUrl,
  isSafePreviewMediaUrl,
  parseIntentUrl,
} from "./linkPreview"

describe("isPreviewableLinkUrl", () => {
  it("accepts public HTTP and HTTPS URLs", () => {
    expect(isPreviewableLinkUrl("https://heyditto.ai/blog/launch")).toBe(true)
    expect(isPreviewableLinkUrl("http://example.com/docs")).toBe(true)
    expect(
      isPreviewableLinkUrl(
        "https://x.com/intent/post?text=Hello+world&url=https%3A%2F%2Fheyditto.ai"
      )
    ).toBe(true)
    expect(
      isPreviewableLinkUrl(
        "https://github.com/ditto-assistant/ditto-app/pull/1"
      )
    ).toBe(true)
  })

  it("rejects non-HTTP, email, relative, local, private, and internal Ditto URLs", () => {
    for (const url of [
      "",
      "mailto:founder@heyditto.ai",
      "tel:+15555551234",
      "javascript:alert(1)",
      "data:text/html,hi",
      "/settings/account",
      "#section-1",
      "http://localhost:3000/chat",
      "http://127.0.0.1:8080/api",
      "http://10.0.0.5/admin",
      "http://192.168.1.1/",
      "http://[::1]:5173/",
      "https://[::ffff:7f00:1]/",
      "https://[::ffff:127.0.0.1]/",
      "http://[::10.0.0.1]/",
      "http://[::127.0.0.1]/",
      "https://printer.local/status",
      "https://user:pass@example.com/private",
      "ditto://artifact/123",
      "ditto-context://artifact/123",
    ]) {
      expect(isPreviewableLinkUrl(url), `expected false for ${url}`).toBe(false)
    }
  })
})

describe("parseIntentUrl", () => {
  it("extracts target URL and text from X intent URLs", () => {
    const intent = parseIntentUrl(
      "https://x.com/intent/post?text=Check+this+out&url=https%3A%2F%2Fheyditto.ai%2Fblog%2Flaunch"
    )
    expect(intent).toEqual({
      action: "Post on X",
      siteName: "X",
      targetUrl: "https://heyditto.ai/blog/launch",
      text: "Check this out",
    })
  })

  it("handles text-only X intent URLs without exposing query string", () => {
    const intent = parseIntentUrl(
      "https://twitter.com/intent/tweet?text=Shipping%20compact%20cards%20today"
    )
    expect(intent).toEqual({
      action: "Post on X",
      siteName: "X",
      targetUrl: undefined,
      text: "Shipping compact cards today",
    })
  })

  it("extracts target URL from LinkedIn and Reddit share URLs", () => {
    expect(
      parseIntentUrl(
        "https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fexample.com%2Fpost"
      )
    ).toMatchObject({
      action: "Share on LinkedIn",
      targetUrl: "https://example.com/post",
    })

    expect(
      parseIntentUrl(
        "https://www.reddit.com/submit?url=https%3A%2F%2Fexample.com%2Fpost&title=Launch"
      )
    ).toMatchObject({
      action: "Share on Reddit",
      targetUrl: "https://example.com/post",
      text: "Launch",
    })
  })

  it("ignores local target URLs inside intent params", () => {
    const intent = parseIntentUrl(
      "https://x.com/intent/post?text=Hi&url=http%3A%2F%2Flocalhost%3A3000%2Fsecret"
    )
    expect(intent?.targetUrl).toBeUndefined()
  })

  it("preserves balanced parentheses in URLs extracted from intent text", () => {
    const intent = parseIntentUrl(
      "https://bsky.app/intent/compose?text=Read+https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FFoo_(bar)"
    )
    expect(intent?.targetUrl).toBe("https://en.wikipedia.org/wiki/Foo_(bar)")
  })

  it("recognizes Threads intent links on threads.com", () => {
    const intent = parseIntentUrl(
      "https://threads.com/intent/post?text=Hello+Threads&url=https%3A%2F%2Fexample.com%2Fpost"
    )
    expect(intent).toEqual({
      action: "Post on Threads",
      siteName: "Threads",
      targetUrl: "https://example.com/post",
      text: "Hello Threads",
    })
  })

  it("preserves WhatsApp recipient phone numbers and keeps share fallback when absent", () => {
    expect(parseIntentUrl("https://wa.me/15551234567?text=Hi+there")).toEqual({
      action: "Message on WhatsApp",
      siteName: "WhatsApp",
      targetUrl: undefined,
      text: "+15551234567 · Hi there",
    })

    expect(
      parseIntentUrl(
        "https://api.whatsapp.com/send?phone=%2B1-555-123-4567&text=Hello"
      )
    ).toEqual({
      action: "Message on WhatsApp",
      siteName: "WhatsApp",
      targetUrl: undefined,
      text: "+15551234567 · Hello",
    })

    expect(
      parseIntentUrl("https://api.whatsapp.com/send?text=Share+this+update")
    ).toEqual({
      action: "Share on WhatsApp",
      siteName: "WhatsApp",
      targetUrl: undefined,
      text: "Share this update",
    })
  })
})

describe("surrogate-pair safe truncation", () => {
  it("never splits emoji surrogate pairs in paths or intent text", () => {
    const emojiPath = `https://example.com/${"🚀".repeat(50)}`
    const fallback = buildCompactLinkFallback(emojiPath)
    expect(fallback.shortPath).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(fallback.shortPath.endsWith("…")).toBe(true)

    const longEmojiText = "🔥".repeat(260)
    const intent = parseIntentUrl(
      `https://x.com/intent/post?text=${encodeURIComponent(longEmojiText)}`
    )
    expect(intent?.text).toBeDefined()
    expect(intent!.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(intent!.text!.endsWith("…")).toBe(true)
  })
})

describe("buildCompactLinkFallback", () => {
  it("shows target site and action for intent URLs instead of query string", () => {
    const fallback = buildCompactLinkFallback(
      "https://x.com/intent/post?text=Read+this+post&url=https%3A%2F%2Fdocs.example.com%2Fguides%2Fstart"
    )
    expect(fallback.domain).toBe("docs.example.com")
    expect(fallback.intentBadge).toBe("Post on X")
    expect(fallback.title).toBe("docs.example.com/guides/start")
    expect(fallback.subtitle).toBe("Read this post")
    expect(fallback.title).not.toContain("intent/post")
    expect(fallback.title).not.toContain("text=")
  })

  it("uses markdown label as fallback title when distinct from raw URL", () => {
    const fallback = buildCompactLinkFallback(
      "https://example.com/very/long/article/path?utm_source=x&ref=123",
      "Launch Blog Post"
    )
    expect(fallback.domain).toBe("example.com")
    expect(fallback.title).toBe("Launch Blog Post")
    expect(fallback.subtitle).toBe("/very/long/article/path")
  })

  it("builds compact domain + short path for bare URLs without query strings", () => {
    const fallback = buildCompactLinkFallback(
      "https://www.example.com/articles/2026/deep-dive?foo=bar&baz=qux"
    )
    expect(fallback.domain).toBe("example.com")
    expect(fallback.title).toBe("example.com/articles/2026/deep-dive")
    expect(fallback.title).not.toContain("foo=bar")
  })
})

describe("isSafePreviewMediaUrl", () => {
  it("allows only public HTTPS image URLs on standard port 443", () => {
    expect(isSafePreviewMediaUrl("https://cdn.example.com/og.png")).toBe(true)
    expect(isSafePreviewMediaUrl("https://cdn.example.com:443/og.png")).toBe(
      true
    )
    expect(isSafePreviewMediaUrl("https://cdn.example.com:8443/og.png")).toBe(
      false
    )
    expect(isSafePreviewMediaUrl("https://[::ffff:7f00:1]/og.png")).toBe(false)
    expect(isSafePreviewMediaUrl("http://cdn.example.com/og.png")).toBe(false)
    expect(isSafePreviewMediaUrl("https://localhost/og.png")).toBe(false)
    expect(isSafePreviewMediaUrl("data:image/png;base64,AAAA")).toBe(false)
  })
})

describe("formatLinkTail", () => {
  it.each([
    ["https://example.com/", ""],
    ["https://example.com/plans/basic/", "/plans/basic"],
    ["https://www.youtube.com/watch?v=abc", "/watch?v=abc"],
    ["https://example.com/caf%C3%A9#menu", "/café#menu"],
    ["https://example.com/a%20b", "/a%20b"],
    ["https://example.com/%E2%80%AEmoc", "/%E2%80%AEmoc"],
    ["https://example.com/%zz", "/%zz"],
  ])("names %s", (href, tail) => expect(formatLinkTail(href)).toBe(tail))

  it("leaves out the middle of a long one, so both ends show", () => {
    const tail = formatLinkTail(
      "https://example.com/some/very/long/folder/name/page.html?id=42"
    )
    expect(tail).toBe("/some/very/lo…me/page.html?id=42")
    expect(tail).toHaveLength(32)
  })
})
