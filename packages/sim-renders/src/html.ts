/**
 * HTML helpers shared by every render: escaping, a tiny inline-markup
 * subset, the page shell (theme tokens, CSP, the "Illustration" label) and
 * neutral glyphs. Everything is a pure string function: no DOM, no clock,
 * no randomness, so the same input always gives the same bytes.
 */

export type Theme = "light" | "dark" | "auto"

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

/** Escapes text for an HTML text node or a quoted attribute. */
export function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)
}

/**
 * Inline markup on escaped text: `code`, **bold**, and (with `star`) Slack's
 * single-star *bold*. Nothing else, and never links or images.
 */
export function inline(text: unknown, opts: { star?: boolean } = {}): string {
  let out = esc(text)
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>")
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  if (opts.star) out = out.replace(/\*([^*\s][^*]*)\*/g, "<strong>$1</strong>")
  return out
}

/**
 * Paragraphs (split on blank lines) and `- ` bullet lists, each line through
 * `inline`.
 */
export function blocks(text: unknown, opts: { star?: boolean } = {}): string {
  return String(text ?? "")
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => {
      const lines = para.split("\n")
      if (lines.every((l) => /^\s*[-*] /.test(l))) {
        const items = lines.map(
          (l) => `<li>${inline(l.replace(/^\s*[-*] /, ""), opts)}</li>`
        )
        return `<ul>${items.join("")}</ul>`
      }
      return `<p>${lines.map((l) => inline(l, opts)).join("<br>")}</p>`
    })
    .join("")
}

/** Initials for an avatar: "Mara Quill" -> "MQ", "ledgerly-bot" -> "LB". */
export function initials(name: unknown): string {
  const parts = String(name ?? "")
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
  const letters = parts.length > 1 ? [parts[0], parts[1]] : [parts[0] ?? "?"]
  return letters
    .map((p) => (p ?? "").slice(0, parts.length > 1 ? 1 : 2))
    .join("")
    .toUpperCase()
}

/**
 * A stable avatar hue from a name (a string hash, not a random number), so
 * the same person always gets the same color.
 */
export function hue(name: unknown): number {
  let h = 0
  for (const ch of String(name ?? "")) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

export function avatar(name: unknown, size = 36, square = false): string {
  return `<span class="avatar${square ? " square" : ""}" style="--h:${hue(name)};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px" aria-hidden="true">${esc(initials(name))}</span>`
}

/** Neutral line glyphs (inline SVG, no third-party marks). */
export const GLYPHS = {
  card: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 9.5h19M6 15h4"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v10H9l-5 4z"/></svg>',
  hash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 7 20M17 4l-2 16M4.5 9h16M3.5 15h16"/></svg>',
  branch:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-6 4-11 8"/></svg>',
  merge:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="15" r="2"/><path d="M6 7v10M6 7c0 5 6 8 10 8"/></svg>',
  review:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4 3 12l5 8M16 4l5 8-5 8"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
  inbox:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 13.5 6 5h12l2.5 8.5v5h-17z"/><path d="M3.5 13.5H9a3 3 0 0 0 6 0h5.5"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6 1.1-5.3-4-3.7 5.4-.6z"/></svg>',
  clip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4L15 6.9"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  dot: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/></svg>',
  cross:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
  search:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
} as const

export type Glyph = keyof typeof GLYPHS

export function glyph(name: Glyph, cls = "glyph"): string {
  return GLYPHS[name].replace("<svg ", `<svg class="${cls}" `)
}

/**
 * The page's Content-Security-Policy. Nothing may load from anywhere:
 * styles are inline, images are `data:` URIs, there are no scripts, and
 * forms post back to the simulator's own origin.
 */
export const RENDER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'"

/** Theme tokens every render's CSS builds on. */
const TOKENS_LIGHT = `--bg:#f6f6f4;--surface:#ffffff;--surface-2:#f1f1ee;--border:#e3e2de;--text:#1d1d1b;--muted:#6b6a66;--subtle:#8f8e89;--accent:#2f6f62;--accent-text:#ffffff;--accent-soft:#e3efeb;--ok:#2e7d4f;--ok-soft:#e2f2e8;--warn:#9a6212;--warn-soft:#f8ecd8;--bad:#b03a35;--bad-soft:#f7e2e0;--code:#efeeea;--merged:#6e4fae;--shadow:0 1px 2px rgba(20,20,18,.06),0 8px 24px rgba(20,20,18,.06);color-scheme:light;`
const TOKENS_DARK = `--bg:#151615;--surface:#1d1e1d;--surface-2:#252725;--border:#333532;--text:#ecebe7;--muted:#a3a29c;--subtle:#7d7c77;--accent:#5fb3a1;--accent-text:#0e1513;--accent-soft:#203330;--ok:#62c28a;--ok-soft:#1d3226;--warn:#e0a54b;--warn-soft:#3a2d18;--bad:#e77b74;--bad-soft:#3b201e;--code:#2a2c2a;--merged:#b49be0;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.3);color-scheme:dark;`

function themeCSS(theme: Theme): string {
  if (theme === "light") return `:root{${TOKENS_LIGHT}}`
  if (theme === "dark") return `:root{${TOKENS_DARK}}`
  return `:root{${TOKENS_LIGHT}}@media (prefers-color-scheme: dark){:root{${TOKENS_DARK}}}`
}

const BASE_CSS = `*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--text);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
code{font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code);border-radius:4px;padding:1px 5px}
p{margin:0 0 10px}p:last-child{margin-bottom:0}ul{margin:0 0 10px;padding-left:20px}
a{color:var(--accent)}button{font:inherit}
.glyph{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}
.avatar{display:inline-grid;place-items:center;flex:none;border-radius:50%;font-weight:600;letter-spacing:.02em;color:hsl(var(--h) 45% 28%);background:hsl(var(--h) 55% 86%)}
.avatar.square{border-radius:8px}
.mark{display:inline-flex;align-items:center;gap:8px;font-weight:600}.mark img{height:22px;width:auto;display:block}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ditto-illustration{position:fixed;right:14px;bottom:12px;z-index:2147483647;font:500 11px/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);background:var(--surface);border:1px solid var(--border);border-radius:999px;padding:5px 9px;opacity:.78;pointer-events:none}`

const DARK_AVATAR = `@media (prefers-color-scheme: dark){:root:not([data-theme=light]) .avatar{color:hsl(var(--h) 55% 86%);background:hsl(var(--h) 30% 26%)}}[data-theme=dark] .avatar{color:hsl(var(--h) 55% 86%);background:hsl(var(--h) 30% 26%)}`

export interface PageOptions {
  title: string
  lang?: string
  theme: Theme
  css: string
  body: string
  /** `data-*` attributes on `<html>` (the render's brand flag). */
  data: Record<string, string>
  /** Shows the "Illustration" label (default true). */
  illustrationLabel: boolean
}

export const ILLUSTRATION_LABEL = `<div class="ditto-illustration" role="note" aria-label="Illustration with fictional data, not a live page">Illustration</div>`

/** A complete, self-contained HTML document. */
export function page(o: PageOptions): string {
  const attrs = Object.entries(o.data)
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join("")
  const theme = o.theme === "auto" ? "" : ` data-theme="${o.theme}"`
  return `<!doctype html>
<html lang="${esc(o.lang ?? "en")}"${theme}${attrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${RENDER_CSP}">
<meta name="robots" content="noindex">
<meta name="ditto-sim-render" content="${esc(
    Object.entries(o.data)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ")
  )}">
<title>${esc(o.title)}</title>
<style>${themeCSS(o.theme)}
${BASE_CSS}
${DARK_AVATAR}
${o.css}</style>
</head>
<body>
${o.body}
${o.illustrationLabel ? ILLUSTRATION_LABEL : ""}
</body>
</html>
`
}
