import { render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it } from "vitest"
import type { ComposerContextMention } from "@/lib/contextMentions"
import { syncTextareaOverlay } from "@/lib/chat/textareaOverlay"
import {
  ComposerMentionOverlay,
  composerMentionSegments,
} from "./ComposerMentionOverlay"

const repo: ComposerContextMention = {
  displayToken: "@ditto-assistant/ditto-app",
  mention: {
    type: "github_repo",
    id: "ditto-assistant/ditto-app",
    token: "@repo:ditto-assistant/ditto-app",
  },
  iconUrl: "https://avatars.githubusercontent.com/u/1",
  iconKind: "github",
}
const app: ComposerContextMention = {
  displayToken: "@GitHub",
  mention: { type: "app", id: "github", token: "@app:github" },
}

/** The text a reader sees: an icon's SVG title is not part of it. */
const paintedText = (element: Element | null): string => {
  if (!element) return ""
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let text = ""
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (!node.parentElement?.closest("svg")) text += node.textContent
  return text.replace(/\u200b/g, "")
}

describe("composerMentionSegments", () => {
  it("keeps every key while text is typed around the mentions", () => {
    const keys = (message: string) =>
      composerMentionSegments(message, [repo, app]).map(({ key }) => key)
    const before = keys("see @ditto-assistant/ditto-app and @GitHub ok")
    const after = keys("see @ditto-assistant/ditto-app and @GitHub ok then")
    expect(before).toEqual(after)
    expect(before).toEqual([
      "text:0",
      "mention:github_repo:ditto-assistant/ditto-app:0",
      "text:2",
      "mention:app:github:0",
      "text:4",
    ])
  })

  it("matches the longest token, so one mention never splits another", () => {
    const docs: ComposerContextMention = {
      displayToken: "@Google Docs",
      mention: { type: "app", id: "googledocs", token: "@app:googledocs" },
    }
    const google: ComposerContextMention = {
      displayToken: "@Google",
      mention: { type: "app", id: "google", token: "@app:google" },
    }
    expect(
      composerMentionSegments("@Google Docs and @Google", [google, docs]).map(
        ({ text, mention }) => [text, mention?.mention.id]
      )
    ).toEqual([
      ["@Google Docs", "googledocs"],
      [" and ", undefined],
      ["@Google", "google"],
    ])
  })
})

describe("ComposerMentionOverlay", () => {
  it("paints a chip as the textarea's own text, inline, so it wraps with it", () => {
    render(() => (
      <ComposerMentionOverlay
        message="Look at @ditto-assistant/ditto-app now"
        mentions={[repo]}
        scrollTop={0}
        textarea={undefined}
      />
    ))
    const chip = document.querySelector<HTMLElement>("[data-composer-mention]")!
    // A block-level box (inline-block, flex) would keep the whole token on
    // one line where the textarea breaks it at "-" or "/".
    expect(chip.tagName).toBe("SPAN")
    expect(chip.className).not.toMatch(/inline-block|inline-flex|flex/)
    expect(paintedText(chip)).toBe("@ditto-assistant/ditto-app")
    expect(chip).toHaveAttribute("data-mention-kind", "github_repo")
    expect(chip.querySelector("img")).toBeInTheDocument()
  })

  it("does not rebuild a chip or reload its avatar while someone types", () => {
    const [message, setMessage] = createSignal(
      "Look at @ditto-assistant/ditto-app"
    )
    render(() => (
      <ComposerMentionOverlay
        message={message()}
        mentions={[repo]}
        scrollTop={0}
        textarea={undefined}
      />
    ))
    const chip = document.querySelector("[data-composer-mention]")
    const avatar = chip?.querySelector("img")
    for (const next of [" ", " n", " no", " now"]) {
      setMessage(`Look at @ditto-assistant/ditto-app${next}`)
      flush()
    }
    expect(document.querySelector("[data-composer-mention]")).toBe(chip)
    expect(chip?.querySelector("img")).toBe(avatar)
    expect(
      paintedText(document.querySelector("[data-composer-mention-overlay]"))
    ).toBe("Look at @ditto-assistant/ditto-app now")
  })

  it("renders live bullet markers, numbered lists, bold, italic, inline code, and mentions together", () => {
    const message = [
      "- Ask @GitHub about **bold**, *italic*, and `inline code`",
      "  - Nested bullet",
      "1. First numbered step",
    ].join("\n")

    render(() => (
      <ComposerMentionOverlay
        message={message}
        mentions={[app]}
        scrollTop={0}
        textarea={undefined}
      />
    ))

    const lines = document.querySelectorAll("[data-md-line]")
    expect(lines).toHaveLength(3)
    expect(lines[0]).toHaveAttribute("data-md-block-kind", "bullet")
    expect(
      lines[0]!.querySelector('[data-md-list-marker="bullet"]')
    ).toBeInTheDocument()
    expect(lines[0]!.querySelector("[data-composer-mention]")).toHaveAttribute(
      "data-mention-token",
      "@GitHub"
    )
    expect(
      lines[0]!.querySelector('[data-md-inline="bold"]')
    ).toHaveTextContent("**bold**")
    expect(
      lines[0]!.querySelector('[data-md-inline="italic"]')
    ).toHaveTextContent("*italic*")
    expect(
      lines[0]!.querySelector('[data-md-inline="code"]')
    ).toHaveTextContent("`inline code`")

    expect(
      lines[1]!.querySelector('[data-md-list-marker="bullet"]')
    ).toHaveAttribute("data-md-list-depth", "1")
    expect(lines[2]).toHaveAttribute("data-md-block-kind", "ordered")
    expect(
      lines[2]!.querySelector('[data-md-list-marker="ordered"]')
    ).toHaveTextContent("1.")
  })

  it("keeps untouched line DOM nodes mounted when editing one line in a 250-line message", () => {
    const initial = Array.from(
      { length: 250 },
      (_, i) => `- Bullet line ${i + 1} with **bold**`
    )
    const [message, setMessage] = createSignal(initial.join("\n"))
    render(() => (
      <ComposerMentionOverlay
        message={message()}
        mentions={[]}
        scrollTop={0}
        textarea={undefined}
      />
    ))

    const beforeNodes = [...document.querySelectorAll("[data-md-line]")]
    expect(beforeNodes).toHaveLength(250)

    const next = [...initial]
    next[120] = "- Bullet line 121 edited with `code`"
    setMessage(next.join("\n"))
    flush()

    const afterNodes = [...document.querySelectorAll("[data-md-line]")]
    expect(afterNodes).toHaveLength(250)
    for (let i = 0; i < 250; i += 1) {
      expect(afterNodes[i]).toBe(beforeNodes[i])
    }
    expect(
      afterNodes[120]!.querySelector('[data-md-inline="code"]')
    ).toHaveTextContent("`code`")
  })

  it("skips markdown formatting when markdown={false} even when mentions are present", () => {
    render(() => (
      <ComposerMentionOverlay
        message="- Ask @GitHub about **bold**"
        mentions={[app]}
        scrollTop={0}
        textarea={undefined}
        markdown={false}
      />
    ))
    expect(document.querySelector("[data-composer-mention]")).toHaveAttribute(
      "data-mention-token",
      "@GitHub"
    )
    expect(document.querySelector('[data-md-list-marker="bullet"]')).toBeNull()
    expect(document.querySelector('[data-md-inline="bold"]')).toBeNull()
  })
})

describe("syncTextareaOverlay", () => {
  it("lays the overlay over the textarea and keeps its scrollbar out of the text", () => {
    const textarea = document.createElement("textarea")
    textarea.style.padding = "13px 4px"
    textarea.style.lineHeight = "22px"
    textarea.style.fontSize = "16px"
    document.body.append(textarea)
    // jsdom has no layout: a 564px textarea whose classic scrollbar takes 15px.
    for (const [name, value] of Object.entries({
      offsetWidth: 564,
      clientWidth: 549,
      offsetHeight: 200,
      offsetTop: 12,
      offsetLeft: 0,
    }))
      Object.defineProperty(textarea, name, { configurable: true, value })
    const overlay = document.createElement("div")

    syncTextareaOverlay(textarea, overlay)

    expect(overlay.style.paddingTop).toBe("13px")
    expect(overlay.style.paddingLeft).toBe("4px")
    expect(overlay.style.paddingRight).toBe("19px")
    expect(overlay.style.lineHeight).toBe("22px")
    expect(overlay.style.fontSize).toBe("16px")
    expect(overlay.style.width).toBe("564px")
    expect(overlay.style.height).toBe("200px")
    expect(overlay.style.top).toBe("12px")
    textarea.remove()
  })
})
