/**
 * EXPERIMENT (DITTO-3034, do not merge): render chat markdown with
 * @pierre/words, a streaming markdown renderer whose parser is WebAssembly,
 * instead of marked. Off by default. In non-production builds,
 * `?markdownEngine=words` turns it on for this browser (remembered in
 * localStorage) and `?markdownEngine=marked` turns it off again. Production
 * and Capacitor builds always use marked.
 *
 * Words has no Solid binding; its framework-free `createDomRenderer` owns the
 * markdown container and patches it as the source grows. Everything ditto
 * draws on top of plain markdown (copy buttons, Ditto links, mentions, KaTeX,
 * styled HTML) is attached through its HTML hooks, and every chunk of HTML it
 * emits goes through the same DOMPurify pass as the marked renderer.
 */
import { createSignal } from "solid-js"
import { holdPartialTable } from "@/lib/streamingMarkdown"

export type WordsHtmlModule = typeof import("@pierre/words/html")
export type WordsHtmlOptions = import("@pierre/words/html").HtmlOptions
type WordsFormatter = ReturnType<WordsHtmlModule["createHtmlRenderer"]>
type WordsUpdate = ReturnType<WordsFormatter["render"]>

// ---------------------------------------------------------------------------
// Toggle

export type MarkdownEngine = "marked" | "words"

const ENGINE_STORAGE_KEY = "ditto.markdownEngine"

const toggleAllowed =
  import.meta.env.DEV ||
  ["development", "staging", "simulator", "test"].includes(
    import.meta.env.MODE
  ) ||
  import.meta.env.VITE_MARKDOWN_ENGINE_TOGGLE === "true"

const readMarkdownEngine = (): MarkdownEngine => {
  if (!toggleAllowed || typeof window === "undefined") return "marked"
  // Test runs pick the engine for the whole suite.
  if (import.meta.env.VITE_MARKDOWN_ENGINE === "words") return "words"
  try {
    const requested = new URLSearchParams(window.location.search).get(
      "markdownEngine"
    )
    if (requested === "words" || requested === "marked")
      window.localStorage.setItem(ENGINE_STORAGE_KEY, requested)
    return window.localStorage.getItem(ENGINE_STORAGE_KEY) === "words"
      ? "words"
      : "marked"
  } catch {
    return "marked"
  }
}

/** Which renderer this page load uses. Read once; reload to switch. */
export const markdownEngine: MarkdownEngine = readMarkdownEngine()

// ---------------------------------------------------------------------------
// Loading

// The Words parser needs WebAssembly SIMD (and bulk memory): Safari/iOS 16.4+,
// Chrome 91+, Firefox 89+. The iOS app still deploys to iOS 15, so check
// before importing; the module compiles its Wasm at import time and would
// throw there. A CSP without 'wasm-unsafe-eval' (the Electron shell's) makes
// that compile throw too. Either way the renderer stays on marked.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
])

export const wordsRuntimeSupported = (): boolean => {
  try {
    return typeof WebAssembly === "object" && WebAssembly.validate(SIMD_PROBE)
  } catch {
    return false
  }
}

export type WordsStatus = "idle" | "loading" | "ready" | "unavailable"

// The first MarkdownRenderer starts the load during its setup, an owned
// scope, and "loading" is written right there; the later writes land from
// promise callbacks.
const [wordsModuleSignal, setWordsModule] = createSignal<
  WordsHtmlModule | undefined
>(undefined, { ownedWrite: true })
const [wordsStatusSignal, setWordsStatus] = createSignal<WordsStatus>("idle", {
  ownedWrite: true,
})

/** The loaded Words module, or undefined (not loaded yet, or unavailable). */
export const wordsModule = wordsModuleSignal
export const wordsStatus = wordsStatusSignal

let loading: Promise<WordsHtmlModule | undefined> | undefined

export const loadWords = (): Promise<WordsHtmlModule | undefined> => {
  loading ??= (async () => {
    setWordsStatus("loading")
    if (!wordsRuntimeSupported())
      throw new Error("WebAssembly SIMD is unavailable")
    return await import("@pierre/words/html")
  })().then(
    (module) => {
      setWordsModule(() => module)
      setWordsStatus("ready")
      return module
    },
    (error: unknown) => {
      console.warn("[markdown] Words is unavailable; using marked", error)
      setWordsStatus("unavailable")
      return undefined
    }
  )
  return loading
}

// ---------------------------------------------------------------------------
// Source preparation

// Fenced code and inline code spans, which every rewrite below leaves alone.
const CODE_SEGMENT = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/g

const mapOutsideCode = (source: string, map: (text: string) => string) => {
  let result = ""
  let from = 0
  for (const match of source.matchAll(CODE_SEGMENT)) {
    result += map(source.slice(from, match.index)) + match[0]
    from = match.index + match[0].length
  }
  return result + map(source.slice(from))
}

// Words reads $…$ and $$…$$ only; models also write \(…\) and \[…\]
// (DITTO-1496). The source each formula was written in is kept for copy.
const BACKSLASH_MATH = /\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g
// An unclosed \( or \[ stays visible as written, as with marked. (Not after
// another backslash: "\\[2pt]" is a TeX line break inside a formula.)
const OPEN_BACKSLASH_MATH = /(^|[^\\])\\([[(])/g

/** Key for the TeX source map: display flag and the TeX Words reports. */
export const mathSourceKey = (tex: string, display: boolean) =>
  (display ? "D" : "I") + "\u0000" + tex

const convertBackslashMath = (text: string, sources: Map<string, string>) =>
  text
    .replace(BACKSLASH_MATH, (match, display?: string, inline?: string) => {
      const tex = (display ?? inline ?? "").trim()
      if (!tex) return match
      sources.set(mathSourceKey(tex, display !== undefined), match.trim())
      return display !== undefined ? "$$" + tex + "$$" : "$" + tex + "$"
    })
    .replace(OPEN_BACKSLASH_MATH, "$1\\\\\\$2")

// Words omits raw HTML (and drops an HTML *block* with its text). The marked
// renderer keeps an allowlisted, re-built subset, so each such element
// becomes an inline-code placeholder that the inlineCode hook swaps back for
// the sanitized HTML. A code span is valid inside link text and table cells,
// where a placeholder link would not be. Static pattern; nothing here builds
// a RegExp from input.
const RAW_HTML_ELEMENT =
  /<(span|div|mark|b|strong|i|em|u|s|del|strike|sub|sup|p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|code|pre|a)\b[^>]*>[\s\S]*?<\/\1>|<(?:br|hr)\s*\/?>/gi

// U+2063 INVISIBLE SEPARATOR, which no reply writes around a number.
const MARK = String.fromCharCode(0x2063)
const PLACEHOLDER_CODE = new RegExp(`^${MARK}(\\d+)${MARK}$`)

/** The raw-HTML index an inline code span stands for, if it is a placeholder. */
export const rawHtmlPlaceholderIndex = (code: string): number | undefined => {
  const match = PLACEHOLDER_CODE.exec(code)
  return match ? Number(match[1]) : undefined
}

// marked runs with `breaks: true` (GitHub comment style): a single newline
// inside a paragraph is a <br>. Words follows CommonMark, so end such lines
// with a hard break. Trailing spaces are ignored at the end of a block, in
// headings and in table rows, so only soft breaks change. A line ending in
// "$$" is left alone: it may close a display formula.
const hardBreaks = (text: string) => {
  const lines = text.split("\n")
  for (let at = 0; at < lines.length - 1; at++) {
    const line = lines[at]
    if (line !== "" && lines[at + 1] !== "" && !line.endsWith("$$"))
      lines[at] = line + "  "
  }
  return lines.join("\n")
}

// A list marker with no item text yet ("2.") would draw an empty bullet.
const TRAILING_LIST_MARKER = /\n\s*(?:\d+[.)]|[-*+])\s*$/

export interface PreparedWordsSource {
  source: string
  /** Sanitized HTML for each placeholder, by index. */
  html: string[]
  /** The source each converted formula was written in (mathSourceKey). */
  math: Map<string, string>
}

export const prepareWordsSource = (
  source: string,
  options: {
    streaming: boolean
    math: boolean
    decorate: (markdown: string) => string
    renderHtml: (html: string) => string
  }
): PreparedWordsSource => {
  const html: string[] = []
  const math = new Map<string, string>()
  let markdown = mapOutsideCode(options.decorate(source), (text) => {
    const withMath = options.math ? convertBackslashMath(text, math) : text
    const withHtml = !withMath.includes("<")
      ? withMath
      : withMath.replace(RAW_HTML_ELEMENT, (element) => {
          html.push(options.renderHtml(element))
          return "`" + MARK + (html.length - 1) + MARK + "`"
        })
    return hardBreaks(withHtml)
  })
  if (options.streaming) {
    // Words renders a table whose delimiter row is still arriving as text;
    // hold it back as the marked renderer does.
    const lastBreak = markdown.lastIndexOf("\n\n")
    const head = lastBreak === -1 ? "" : markdown.slice(0, lastBreak + 2)
    const tail = lastBreak === -1 ? markdown : markdown.slice(lastBreak + 2)
    markdown = head + holdPartialTable(tail).replace(TRAILING_LIST_MARKER, "")
  }
  return { source: markdown, html, math }
}

// ---------------------------------------------------------------------------
// Links: Words drops any URL scheme it does not know, so the Ditto schemes
// travel as in-page fragments and the anchor hook turns them back.

export const WORDS_LINK_PREFIX = "#ditto-link/"
/** An image whose source is not allowed; the image hook shows its alt text. */
export const WORDS_BLOCKED_IMAGE = "#ditto-blocked-image"

export const wordsUrlTransform =
  (
    isSafeLink: (url: string) => boolean,
    isSafeImage: (url: string) => boolean
  ) =>
  (url: string, key: "href" | "src"): string | null => {
    if (key === "src") return isSafeImage(url) ? url : WORDS_BLOCKED_IMAGE
    if (/^ditto(?:-context)?:/i.test(url))
      return WORDS_LINK_PREFIX + encodeURIComponent(url)
    return isSafeLink(url) ? url : null
  }

// ---------------------------------------------------------------------------
// Reading the HTML a hook receives. Words writes every attribute value
// double-quoted and escaped, so a flat scan of the opening tag is exact.

const OPEN_TAG_ATTRIBUTE = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)")?/g

const ENTITY = /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
}

export const decodeAttribute = (value: string) =>
  value.replace(
    ENTITY,
    (match, decimal?: string, hex?: string, named?: string) => {
      if (named) return NAMED_ENTITIES[named.toLowerCase()] ?? match
      const code = decimal ? Number(decimal) : parseInt(hex ?? "", 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
  )

export interface HookElement {
  attributes: Map<string, string>
  /** Inner HTML, as Words wrote it (already escaped). */
  inner: string
}

export const readHookElement = (
  html: string,
  tag: string
): HookElement | null => {
  if (!html.startsWith("<" + tag)) return null
  const open = html.indexOf(">")
  if (open < 0) return null
  const attributes = new Map<string, string>()
  for (const match of html
    .slice(tag.length + 1, open)
    .matchAll(OPEN_TAG_ATTRIBUTE))
    attributes.set(match[1].toLowerCase(), decodeAttribute(match[2] ?? ""))
  const close = "</" + tag + ">"
  const inner = html.endsWith(close) ? html.slice(open + 1, -close.length) : ""
  return { attributes, inner }
}

// Code blocks: Words writes `<div data-markdown="code-block" data-language>`,
// a header `<div>` with its own buttons, then `<pre><code>` whose lines sit
// in 64-line `<span data-markdown="code-lines">` groups.
const CODE_ELEMENT = /<code\b[^>]*>([\s\S]*)<\/code>/
const CODE_LINE_GROUP = /<span data-markdown="code-lines">|<\/span>/g

export const isWordsCodeHeader = (html: string) =>
  html.startsWith('<div data-markdown="code-header"')

/**
 * The escaped code of a Words code block, without its line groups or the
 * line feed that ends its last line (marked's code tokens have none).
 */
export const wordsCodeBlockBody = (inner: string) =>
  (CODE_ELEMENT.exec(inner)?.[1] ?? "")
    .replace(CODE_LINE_GROUP, "")
    .replace(/\n$/, "")

// ---------------------------------------------------------------------------
// Sanitizing formatter: the DOM renderer accepts any formatter with the
// createHtmlRenderer shape. This one passes Words' HTML through `sanitize`
// once per revision (completed blocks once, the changing tail each time).

const BREAK_LINE_FEED = /(<br data-markdown="br">)\n/g

export const createSanitizingFormatter = (
  words: WordsHtmlModule,
  options: WordsHtmlOptions,
  sanitize: (html: string) => string
): WordsFormatter => {
  const base = words.createHtmlRenderer(options)
  // Words writes a line feed after each <br>. marked does not, and the quote
  // copy button turns <br> into a newline, so the pair would copy as two.
  const clean = (html: string) => sanitize(html.replace(BREAK_LINE_FEED, "$1"))
  let last: WordsUpdate | undefined
  let lastRevision = -1
  let stable = ""
  return {
    configure: (next, reset) => base.configure(next, reset),
    dispose: () => base.dispose(),
    render(source, incomplete, active) {
      const update = base.render(source, incomplete, active)
      if (last !== undefined && update.revision === lastRevision) return last
      const continuous = update.revision === lastRevision + 1 && !update.reset
      const addition = update.addition ? clean(update.addition) : ""
      stable = continuous ? stable + addition : clean(update.stable)
      const pending = update.pending ? clean(update.pending) : ""
      const completed = stable
      lastRevision = update.revision
      last = {
        get html() {
          return completed + pending
        },
        stable: completed,
        addition,
        pending,
        reset: update.reset,
        revision: update.revision,
      }
      return last
    },
  }
}
