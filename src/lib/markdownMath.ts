import type { MarkedExtension, Tokens } from "marked"
import { createSignal } from "solid-js"

// Math in rendered markdown (DITTO-1496). Models write \(…\), $…$, \[…\] and
// $$…$$; without these extensions marked treats the backslash delimiters as
// escaped punctuation and drops them, so the TeX arrived as garbled text.
//
// The tokenizers run before marked's escape and text rules, so delimiters
// survive. Only CLOSED math is typeset: while a reply streams, an unclosed
// \( or \[ keeps its backslash and reads as source until the delimiter
// arrives. Code spans and fenced code are their own tokens and never reach
// these tokenizers. A dollar sign opens inline math only when the next
// character is not a space and the closing one is not preceded by a space or
// followed by a digit (pandoc's rule), so "$5 and $10" stays prose.
//
// Math is opt-in per parse (withMath): chat replies use \( and \[ as
// delimiters, but in CommonMark documents (the artifact editor writes them)
// "\(" is an escaped parenthesis, so everywhere else these tokenizers are inert.
//
// KaTeX is loaded on first use, so messages without math pay nothing. Until
// it has loaded, math renders as its TeX source; `mathRendererReady` then
// flips and the markdown re-renders typeset. Every math node carries its TeX
// source in data-tex, which plain-text copy uses instead of the typeset glyphs.

type Katex = typeof import("katex").default

let katex: Katex | undefined
let enabled = false

/** Run a marked parse with math tokenization switched on (chat replies). */
export const withMath = <T>(parse: () => T): T => {
  const previous = enabled
  enabled = true
  try {
    return parse()
  } finally {
    enabled = previous
  }
}

// First \(, \[ or unescaped $ (no regex lookbehind: older iOS lacks it).
const firstInlineDelimiter = (src: string): number | undefined => {
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === "\\") {
      const next = src[i + 1]
      if (next === "(" || next === "[") return i
      i++ // an escaped character, including an escaped $
    } else if (c === "$") {
      return i
    }
  }
  return undefined
}
let loading: Promise<void> | undefined
const [ready, setReady] = createSignal(false)

/** True once KaTeX has loaded; read it to re-render when math becomes typesettable. */
export const mathRendererReady = ready

export const loadMathRenderer = (): Promise<void> => {
  loading ??= Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
    import("@/styles/math.css"),
  ])
    .then(([module]) => {
      katex = module.default
      setReady(true)
    })
    .catch((error: unknown) => {
      // Forget the failure so a later render retries (a dropped chunk fetch
      // would otherwise leave math as source for the rest of the session).
      loading = undefined
      throw error
    })
  return loading
}

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const escapeAttribute = (text: string) =>
  escapeText(text).replace(/"/g, "&quot;").replace(/'/g, "&#39;")

interface MathToken extends Tokens.Generic {
  type: "math"
  raw: string
  tex: string
  display: boolean
}

interface MathDelimiterToken extends Tokens.Generic {
  type: "mathDelimiter"
  raw: string
}

const renderMath = ({ raw, tex, display }: MathToken) => {
  const classes = display ? "math-tex math-display" : "math-tex"
  const source = escapeAttribute(raw.trim())
  if (!katex) {
    loadMathRenderer().catch((error: unknown) =>
      console.error("Failed to load KaTeX", error)
    )
    return `<span class="${classes} math-pending" data-tex="${source}">${escapeText(raw.trim())}</span>`
  }
  const html = katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: "ignore",
    output: "htmlAndMathml",
  })
  return `<span class="${classes}" data-tex="${source}">${html}</span>`
}

/**
 * Typeset TeX that another parser found (the Words experiment, DITTO-3034):
 * KaTeX once loaded, `fallbackHtml` (Words' own SVG) until then. `source` is
 * the formula as written, delimiters included, when the caller knows it.
 */
export const renderTexHtml = (
  tex: string,
  display: boolean,
  fallbackHtml: string,
  source?: string
) => {
  const raw = source ?? (display ? `$$${tex}$$` : `$${tex}$`)
  if (!katex) {
    loadMathRenderer().catch((error: unknown) =>
      console.error("Failed to load KaTeX", error)
    )
    const classes = display ? "math-tex math-display" : "math-tex"
    return `<span class="${classes} math-pending" data-tex="${escapeAttribute(raw)}">${fallbackHtml}</span>`
  }
  return renderMath({ type: "math", raw, tex, display })
}

const blockMath = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/
const inlineMath: Array<[RegExp, boolean]> = [
  [/^\\\(([\s\S]+?)\\\)/, false],
  [/^\\\[([\s\S]+?)\\\]/, true],
  [/^\$\$([\s\S]+?)\$\$/, true],
  [/^\$(?=[^\s$])((?:\\.|[^\\$\n])*?[^\s\\])\$(?!\d)/, false],
]

/** marked extensions that typeset closed math and protect its delimiters. */
export const markdownMath = (): MarkedExtension => ({
  extensions: [
    {
      name: "math",
      level: "block",
      start: (src) =>
        enabled ? src.match(/^(?:\$\$|\\\[)/m)?.index : undefined,
      tokenizer(src): MathToken | undefined {
        if (!enabled) return undefined
        const match = blockMath.exec(src)
        if (!match) return undefined
        const tex = (match[1] ?? match[2] ?? "").trim()
        if (!tex) return undefined
        return { type: "math", raw: match[0], tex, display: true }
      },
      renderer: (token) => renderMath(token as MathToken),
    },
    {
      name: "math",
      level: "inline",
      start: (src) => (enabled ? firstInlineDelimiter(src) : undefined),
      tokenizer(src): MathToken | MathDelimiterToken | undefined {
        if (!enabled) return undefined
        for (const [pattern, display] of inlineMath) {
          const match = pattern.exec(src)
          const tex = match?.[1]?.trim()
          if (match && tex) return { type: "math", raw: match[0], tex, display }
        }
        // An opening delimiter whose close has not arrived (yet): keep the
        // backslash instead of letting marked drop it as an escape.
        const open = /^\\[([]/.exec(src)
        return open ? { type: "mathDelimiter", raw: open[0] } : undefined
      },
      renderer: (token) => renderMath(token as MathToken),
    },
    {
      name: "mathDelimiter",
      level: "inline",
      renderer: (token) => escapeText((token as MathDelimiterToken).raw),
    },
  ],
})

/** Replace typeset math with its TeX source, for plain-text copies. */
export const restoreMathSource = (root: ParentNode) => {
  root.querySelectorAll<HTMLElement>(".math-tex[data-tex]").forEach((node) => {
    node.replaceWith(node.ownerDocument.createTextNode(node.dataset.tex ?? ""))
  })
}
