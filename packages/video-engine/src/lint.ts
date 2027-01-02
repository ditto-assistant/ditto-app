/**
 * Pre-render clip, caption-safe, overlap, strobe/pacing, and asset/manifest
 * linter for `@heyditto/video-engine` launch films.
 *
 * Runs in milliseconds without launching a browser by statically parsing
 * `film.html`, `<style>` rules, `video.json`, and `<work>/lifts/*.json`, then
 * simulating the exact `src/film/film.js` timeline and layout transforms.
 * Pass `{ dom: true }` (`--dom`) to also sample live rendered DOM geometry in
 * headless Chromium before full frame capture.
 */
import { createServer } from "node:http"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

export type LintSeverity = "error" | "warning" | "info"

export type LintCode =
  | "clip_violation"
  | "caption_safe"
  | "overlap_violation"
  | "strobe_risk"
  | "missing_asset"
  | "asset_budget"
  | "unreferenced_scene"
  | "manifest_mismatch"
  | "invalid_attribute"

export interface LintFinding {
  code: LintCode
  severity: LintSeverity
  scene: string | null
  element?: string
  t?: number
  message: string
  details?: Record<string, unknown>
}

export interface LintSceneSummary {
  name: string
  start: number
  dur: number
  beats: number
  transition: string
  luminance: number | null
  elements: number
}

export interface Viewport {
  width: number
  height: number
}

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface LintReport {
  pass: boolean
  warnOnly: boolean
  mode: "static" | "dom" | "manifest"
  viewport: { width: number; height: number; captionSafeY: number }
  fps: number
  durationSec: number
  elapsedMs: number
  counts: {
    errors: number
    warnings: number
    info: number
    scenes: number
    assets: number
    assetFrames: number
  }
  scenes: LintSceneSummary[]
  findings: LintFinding[]
}

export interface LintOptions {
  manifestPath: string
  workDir: string
  warnOnly?: boolean
  dom?: boolean
  viewport?: Viewport
  fps?: number
}

export const LINT_THRESHOLDS = {
  captionSafeRatio: 0.8,
  clipTolerancePx: 1,
  minOverlapPx: 4,
  minOverlapAreaPx2: 25,
  minCardOverlapRatio: 0.05,
  minSceneDurSec: 1.2,
  minReadableHoldSec: 0.8,
  flashWindowSec: 0.5,
  flashLuminanceDelta: 0.45,
  maxFlashesPerSec: 3,
  maxFrameDisplacementPx: 180,
  maxFrameScaleDelta: 0.12,
  maxFrameRotationDeg: 8,
  maxDriftWarn: 1.25,
  maxDriftError: 1.5,
  maxSceneImagesWarn: 8,
  maxStaticImagesWarn: 24,
  maxStaticImagesError: 60,
  maxAssetFramesWarn: 200,
  maxAssetFramesError: 500,
  maxSingleLiftStatesWarn: 150,
  maxSingleLiftStatesError: 300,
  maxSingleAssetBytesWarn: 15 * 1024 * 1024,
  maxSingleAssetBytesError: 50 * 1024 * 1024,
} as const

const IN_SEC = 0.5
const RISE_SEC = 0.55
const DEFAULT_FPS = 30
const DEFAULT_VIEWPORT: Viewport = { width: 1920, height: 1080 }
const VALID_TRANSITIONS = new Set(["cut", "iris", "push", "wipe", "fade"])

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
])

const TEXT_TAGS = new Set(["h1", "h2", "h3", "p", "a", "button"])

const THEME_CANVAS_LUMINANCE: Record<string, number> = {
  "carbon:light": 0.96,
  "carbon:dark": 0.14,
  "parchment:light": 0.95,
  "parchment:dark": 0.17,
  "signal:light": 0.94,
  "signal:dark": 0.14,
  "vermilion:light": 0.95,
  "vermilion:dark": 0.16,
  "tide:light": 0.94,
  "tide:dark": 0.18,
}

const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  navy: "#000080",
  teal: "#008080",
  orange: "#ffa500",
  purple: "#800080",
}

const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
}

// ---------------------------------------------------------------- easing math

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const easeOut = (x: number) => 1 - (1 - clamp(x)) ** 4
const easeInOut = (x: number) => {
  const k = clamp(x)
  return k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2
}

const round2 = (n: number) => Math.round(n * 100) / 100
const round3 = (n: number) => Math.round(n * 1000) / 1000

// ---------------------------------------------------------------- mounts

/** Resolves a URL pathname against the longest matching mount prefix without escaping it. */
export function resolveFilmMount(
  pathname: string,
  mounts: Record<string, string>
): string | null {
  const prefix = Object.keys(mounts)
    .filter((p) => pathname.startsWith(p))
    .sort((a, b) => b.length - a.length)[0]
  if (!prefix) return null
  const root = resolve(mounts[prefix]!)
  const file = resolve(root, `./${pathname.slice(prefix.length)}`)
  return file === root || file.startsWith(root + sep) ? file : null
}

// ---------------------------------------------------------------- color / luminance

function srgbChannelToLinear(c: number): number {
  const s = clamp(c / 255, 0, 1)
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** Perceptual lightness in [0, 1] (cube-root of relative luminance, aligned with OKLCH L). */
function rgbToLightness(r: number, g: number, b: number): number {
  const y =
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  return Math.cbrt(clamp(y, 0, 1))
}

export function parseColorLightness(raw: string | undefined): number | null {
  if (!raw) return null
  const text = raw.trim().toLowerCase()
  if (!text || text === "transparent" || text === "none" || text === "inherit")
    return null

  const oklch = /oklch\(\s*([\d.]+)(%?)/.exec(text)
  if (oklch) {
    const v = Number(oklch[1])
    if (Number.isFinite(v)) return clamp(oklch[2] === "%" ? v / 100 : v, 0, 1)
  }

  const hex = /#([0-9a-f]{3,8})\b/.exec(text)
  if (hex) {
    const h = hex[1]!
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0]! + h[0]!, 16)
      const g = parseInt(h[1]! + h[1]!, 16)
      const b = parseInt(h[2]! + h[2]!, 16)
      return rgbToLightness(r, g, b)
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16)
      const g = parseInt(h.slice(2, 4), 16)
      const b = parseInt(h.slice(4, 6), 16)
      return rgbToLightness(r, g, b)
    }
  }

  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(text)
  if (rgb) {
    return rgbToLightness(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]))
  }

  const hsl = /hsla?\(\s*[\d.]+(?:deg)?[,\s]+[\d.]+%[,\s]+([\d.]+)%/.exec(text)
  if (hsl) {
    const l = Number(hsl[1])
    if (Number.isFinite(l)) return clamp(l / 100, 0, 1)
  }

  for (const token of text.split(/\s+/)) {
    const named = NAMED_COLORS[token]
    if (named) return parseColorLightness(named)
  }
  return null
}

// ---------------------------------------------------------------- image headers

/** Reads natural width/height from PNG, JPEG, or SVG headers without decoding pixels. */
export function readImageDimensions(
  filePath: string
): { width: number; height: number } | null {
  try {
    const ext = extname(filePath).toLowerCase()
    const buf = readFileSync(filePath)
    if (ext === ".png" && buf.length >= 24) {
      if (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      ) {
        const width = buf.readUInt32BE(16)
        const height = buf.readUInt32BE(20)
        if (width > 0 && height > 0) return { width, height }
      }
    }
    if ((ext === ".jpg" || ext === ".jpeg") && buf.length >= 4) {
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        let off = 2
        while (off + 9 < buf.length) {
          if (buf[off] !== 0xff) {
            off++
            continue
          }
          const marker = buf[off + 1]!
          if (marker === 0xd9 || marker === 0xda) break
          const len = buf.readUInt16BE(off + 2)
          if (
            (marker >= 0xc0 && marker <= 0xc3) ||
            (marker >= 0xc5 && marker <= 0xc7) ||
            (marker >= 0xc9 && marker <= 0xcb) ||
            (marker >= 0xcd && marker <= 0xcf)
          ) {
            const height = buf.readUInt16BE(off + 5)
            const width = buf.readUInt16BE(off + 7)
            if (width > 0 && height > 0) return { width, height }
            break
          }
          if (len < 2) break
          off += 2 + len
        }
      }
    }
    if (ext === ".svg") {
      const head = buf.subarray(0, 4096).toString("utf8")
      const tag = /<svg\b[^>]*>/i.exec(head)?.[0]
      if (tag) {
        const vb = /viewBox\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
        if (vb) {
          const parts = vb
            .trim()
            .split(/[\s,]+/)
            .map(Number)
          if (parts.length === 4 && parts[2]! > 0 && parts[3]! > 0) {
            return { width: parts[2]!, height: parts[3]! }
          }
        }
        const w = /\bwidth\s*=\s*["']([\d.]+)/i.exec(tag)?.[1]
        const h = /\bheight\s*=\s*["']([\d.]+)/i.exec(tag)?.[1]
        if (w && h && Number(w) > 0 && Number(h) > 0) {
          return { width: Number(w), height: Number(h) }
        }
      }
    }
  } catch {
    return null
  }
  return null
}

// ---------------------------------------------------------------- lightweight HTML/CSS parser

interface HtmlNode {
  tag: string
  attrs: Record<string, string>
  children: HtmlNode[]
  parent: HtmlNode | null
  rawInnerHtml: string
  text: string
  classes: string[]
}

interface CssDecl {
  prop: string
  value: string
  important: boolean
}

interface CssRule {
  selector: string
  specificity: [number, number, number]
  order: number
  decls: CssDecl[]
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ldquo;/gi, "“")
    .replace(/&rdquo;/gi, "”")
    .replace(/&lsquo;/gi, "‘")
    .replace(/&rsquo;/gi, "’")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    )
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re =
    /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const key = m[1]!.toLowerCase()
    const val = m[2] ?? m[3] ?? m[4] ?? ""
    attrs[key] = decodeHtmlEntities(val)
  }
  return attrs
}

function parseStyleDeclarations(raw: string): CssDecl[] {
  const decls: CssDecl[] = []
  for (const part of raw.split(";")) {
    const idx = part.indexOf(":")
    if (idx === -1) continue
    const prop = part.slice(0, idx).trim().toLowerCase()
    let val = part.slice(idx + 1).trim()
    if (!prop || !val) continue
    let important = false
    if (/\s*!important\s*$/i.test(val)) {
      important = true
      val = val.replace(/\s*!important\s*$/i, "").trim()
    }
    decls.push({ prop, value: val, important })
  }
  return decls
}

function selectorSpecificity(sel: string): [number, number, number] {
  const ids = (sel.match(/#[A-Za-z0-9_-]+/g) ?? []).length
  const classes =
    (sel.match(/\.[A-Za-z0-9_-]+/g) ?? []).length +
    (sel.match(/\[[^\]]+\]/g) ?? []).length
  const stripped = sel
    .replace(/#[A-Za-z0-9_-]+/g, "")
    .replace(/\.[A-Za-z0-9_-]+/g, "")
    .replace(/\[[^\]]+\]/g, "")
  const tags = (stripped.match(/\b[A-Za-z][A-Za-z0-9-]*\b/g) ?? []).length
  return [ids, classes, tags]
}

function parseStylesheet(css: string, startOrder = 0): CssRule[] {
  const clean = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(
      /@(?:font-face|keyframes|charset|import)[^{;]*(?:\{[\s\S]*?\}|;)/gi,
      ""
    )
  const rules: CssRule[] = []
  let order = startOrder
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean)) !== null) {
    const selList = m[1]!.trim()
    if (!selList || selList.startsWith("@")) continue
    const decls = parseStyleDeclarations(m[2]!)
    if (!decls.length) continue
    for (const rawSel of selList.split(",")) {
      const selector = rawSel.trim()
      if (!selector) continue
      rules.push({
        selector,
        specificity: selectorSpecificity(selector),
        order: order++,
        decls,
      })
    }
  }
  return rules
}

function matchesSimpleSelector(node: HtmlNode, simple: string): boolean {
  if (!simple || simple === "*") return true
  const tagMatch = /^([A-Za-z][A-Za-z0-9-]*)/.exec(simple)
  if (tagMatch && tagMatch[1]!.toLowerCase() !== node.tag) return false
  for (const idMatch of simple.matchAll(/#([A-Za-z0-9_-]+)/g)) {
    if (node.attrs.id !== idMatch[1]) return false
  }
  for (const clsMatch of simple.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
    if (!node.classes.includes(clsMatch[1]!)) return false
  }
  for (const attrMatch of simple.matchAll(
    /\[([A-Za-z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g
  )) {
    const name = attrMatch[1]!.toLowerCase()
    if (!(name in node.attrs)) return false
    const expected = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4]
    if (expected !== undefined && node.attrs[name] !== expected.trim())
      return false
  }
  return true
}

function matchesSelector(node: HtmlNode, selector: string): boolean {
  const parts = selector
    .replace(/\s*>\s*/g, " > ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!parts.length) return false

  let idx = parts.length - 1
  if (!matchesSimpleSelector(node, parts[idx]!)) return false
  idx--

  let cur: HtmlNode | null = node.parent
  while (idx >= 0) {
    if (parts[idx] === ">") {
      idx--
      if (idx < 0 || !cur || !matchesSimpleSelector(cur, parts[idx]!))
        return false
      cur = cur.parent
      idx--
      continue
    }
    while (cur && !matchesSimpleSelector(cur, parts[idx]!)) {
      cur = cur.parent
    }
    if (!cur) return false
    cur = cur.parent
    idx--
  }
  return true
}

function computeStyle(
  node: HtmlNode,
  rules: CssRule[]
): Record<string, string> {
  const matched: CssRule[] = []
  for (const r of rules) {
    if (matchesSelector(node, r.selector)) matched.push(r)
  }
  matched.sort((a, b) => {
    for (let i = 0; i < 3; i++) {
      if (a.specificity[i]! !== b.specificity[i]!)
        return a.specificity[i]! - b.specificity[i]!
    }
    return a.order - b.order
  })

  const out: Record<string, { value: string; important: boolean }> = {}
  const apply = (decls: CssDecl[], isInline: boolean) => {
    for (const d of decls) {
      const prev = out[d.prop]
      if (prev?.important && !d.important && !isInline) continue
      if (prev?.important && !d.important && isInline) continue
      if (d.prop === "inset") {
        const parts = d.value.split(/\s+/)
        const top = parts[0]!
        const right = parts[1] ?? top
        const bottom = parts[2] ?? top
        const left = parts[3] ?? right
        for (const [k, v] of [
          ["top", top],
          ["right", right],
          ["bottom", bottom],
          ["left", left],
        ] as const) {
          out[k] = { value: v, important: d.important }
        }
      } else {
        out[d.prop] = { value: d.value, important: d.important }
      }
    }
  }
  for (const r of matched) apply(r.decls, false)
  if (node.attrs.style) apply(parseStyleDeclarations(node.attrs.style), true)

  const flat: Record<string, string> = {}
  for (const [k, v] of Object.entries(out)) flat[k] = v.value
  return flat
}

function parseFilmHtml(html: string): {
  root: HtmlNode
  styles: CssRule[]
  cssUrls: string[]
} {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "")
  const styleBlocks: string[] = []
  const cleaned = withoutComments.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (_, body: string) => {
      styleBlocks.push(body)
      return ""
    }
  )
  const noScripts = cleaned.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")

  // Seed defaults from src/film/film.css before page <style> rules.
  const defaultCss = `
    #film { width: 1920px; height: 1080px; }
    [data-scene] h1 { font-size: 124px; font-weight: 800; line-height: 1.04; letter-spacing: -0.025em; }
    [data-scene] h2 { font-size: 72px; font-weight: 700; line-height: 1.1; }
    [data-scene] p { font-size: 40px; font-weight: 400; line-height: 1.4; }
  `
  const styles = parseStylesheet(defaultCss, 0)
  const cssUrls: string[] = []
  let order = styles.length
  for (const block of styleBlocks) {
    const parsed = parseStylesheet(block, order)
    styles.push(...parsed)
    order += parsed.length
    for (const u of block.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      const val = u[1]!.trim()
      if (val && !val.startsWith("data:")) cssUrls.push(val)
    }
  }

  const root: HtmlNode = {
    tag: "#document",
    attrs: {},
    children: [],
    parent: null,
    rawInnerHtml: noScripts,
    text: "",
    classes: [],
  }
  const stack: { node: HtmlNode; contentStart: number }[] = [
    { node: root, contentStart: 0 },
  ]

  const tagRe =
    /<\/?([A-Za-z][A-Za-z0-9-]*)(\s+(?:[^>"']|"[^"]*"|'[^']*')*)?\s*(\/?)>/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(noScripts)) !== null) {
    const full = m[0]!
    const isClose = full.startsWith("</")
    const tag = m[1]!.toLowerCase()
    const rawAttrs = m[2] ?? ""
    const selfClosing = m[3] === "/" || VOID_TAGS.has(tag)

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i]!.node.tag === tag) {
          const popped = stack[i]!
          popped.node.rawInnerHtml = noScripts.slice(
            popped.contentStart,
            m.index
          )
          popped.node.text = decodeHtmlEntities(
            popped.node.rawInnerHtml.replace(/<[^>]+>/g, " ")
          )
            .replace(/\s+/g, " ")
            .trim()
          stack.length = i
          break
        }
      }
      continue
    }

    const attrs = parseAttributes(rawAttrs)
    const parent = stack[stack.length - 1]!.node
    const node: HtmlNode = {
      tag,
      attrs,
      children: [],
      parent,
      rawInnerHtml: "",
      text: "",
      classes: (attrs.class ?? "").split(/\s+/).filter(Boolean),
    }
    parent.children.push(node)
    if (!selfClosing) {
      stack.push({ node, contentStart: m.index + full.length })
    }
  }

  return { root, styles, cssUrls }
}

function queryAll(
  node: HtmlNode,
  predicate: (n: HtmlNode) => boolean,
  out: HtmlNode[] = []
): HtmlNode[] {
  for (const child of node.children) {
    if (predicate(child)) out.push(child)
    queryAll(child, predicate, out)
  }
  return out
}

// ---------------------------------------------------------------- text width estimation

/** Proportional sans-serif display advance width in em units. */
function charAdvanceEm(ch: string, bold: boolean): number {
  const boost = bold ? 1.03 : 1.0
  if (ch === " ") return 0.26
  if ("ilIj!|.,;:'’‘".includes(ch)) return 0.28 * boost
  if ("ftfr()[]{}".includes(ch)) return 0.36 * boost
  if ('“”"-–'.includes(ch)) return 0.42 * boost
  if ("mwMW@".includes(ch)) return 0.82 * boost
  if (ch >= "A" && ch <= "Z") return 0.67 * boost
  if (ch >= "0" && ch <= "9") return 0.56 * boost
  if (ch >= "a" && ch <= "z") return 0.54 * boost
  return 0.56 * boost
}

function measureTextWidth(
  text: string,
  fontSize: number,
  letterSpacingPx: number,
  bold: boolean
): number {
  let em = 0
  let count = 0
  for (const ch of text) {
    em += charAdvanceEm(ch, bold)
    count++
  }
  return Math.max(0, em * fontSize + Math.max(0, count - 1) * letterSpacingPx)
}

function parseLengthPx(
  raw: string | undefined,
  base: number,
  fontSize = 16
): number | null {
  if (raw === undefined) return null
  const s = raw.trim().toLowerCase()
  if (!s || s === "auto" || s === "none") return null
  if (s === "0") return 0
  const px = /^(-?[\d.]+)px$/.exec(s)
  if (px) return Number(px[1])
  const pct = /^(-?[\d.]+)%$/.exec(s)
  if (pct) return (Number(pct[1]) / 100) * base
  const em = /^(-?[\d.]+)em$/.exec(s)
  if (em) return Number(em[1]) * fontSize
  const rem = /^(-?[\d.]+)rem$/.exec(s)
  if (rem) return Number(rem[1]) * 16
  const bare = /^(-?[\d.]+)$/.exec(s)
  if (bare) return Number(bare[1])
  return null
}

function parseRotateDeg(style: Record<string, string>): number {
  let deg = 0
  if (style.rotate) {
    const m = /(-?[\d.]+)deg/i.exec(style.rotate)
    if (m) deg += Number(m[1])
  }
  if (style.transform) {
    const m = /rotate\(\s*(-?[\d.]+)deg\s*\)/i.exec(style.transform)
    if (m) deg += Number(m[1])
  }
  return deg
}

function parseBorderWidthPx(style: Record<string, string>): number {
  if (style["border-width"]) {
    const n = parseLengthPx(style["border-width"], 0)
    if (n !== null) return n
  }
  if (style.border) {
    const m = /([\d.]+)px/.exec(style.border)
    if (m) return Number(m[1])
  }
  return 0
}

// ---------------------------------------------------------------- geometry helpers

function makeRect(
  left: number,
  top: number,
  width: number,
  height: number
): Rect {
  return {
    left: round2(left),
    top: round2(top),
    right: round2(left + width),
    bottom: round2(top + height),
    width: round2(width),
    height: round2(height),
  }
}

function rotatedAabb(
  left: number,
  top: number,
  width: number,
  height: number,
  angleDeg: number
): Rect {
  if (Math.abs(angleDeg) < 1e-4) return makeRect(left, top, width, height)
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const cx = left + width / 2
  const cy = top + height / 2
  const rw = width * cos + height * sin
  const rh = width * sin + height * cos
  return makeRect(cx - rw / 2, cy - rh / 2, rw, rh)
}

function applyCenterScale(rect: Rect, scale: number, vp: Viewport): Rect {
  if (Math.abs(scale - 1) < 1e-5) return rect
  const cx = vp.width / 2
  const cy = vp.height / 2
  const left = cx + (rect.left - cx) * scale
  const top = cy + (rect.top - cy) * scale
  const right = cx + (rect.right - cx) * scale
  const bottom = cy + (rect.bottom - cy) * scale
  return makeRect(left, top, right - left, bottom - top)
}

function intersectRects(
  a: Rect,
  b: Rect
): { x: number; y: number; w: number; h: number; area: number } | null {
  const x1 = Math.max(a.left, b.left)
  const y1 = Math.max(a.top, b.top)
  const x2 = Math.min(a.right, b.right)
  const y2 = Math.min(a.bottom, b.bottom)
  const w = x2 - x1
  const h = y2 - y1
  if (w <= 0 || h <= 0) return null
  return {
    x: round2(x1),
    y: round2(y1),
    w: round2(w),
    h: round2(h),
    area: round2(w * h),
  }
}

// ---------------------------------------------------------------- lift & manifest types

interface LiftMeta {
  w: number
  h: number
  bg?: string
  radius?: number
  parts?: Record<string, { x: number; y: number; w: number; h: number }>
  states?: number
}

interface ManifestShape {
  output?: string
  slug?: string
  intro?: string
  outro?: string
  outroVo?: string
  vo?: Record<string, string>
  music?: { file?: string; stems?: Record<string, unknown> }
  film?: {
    html?: string
    bpm?: number
    mounts?: Record<string, string>
    viewport?: { width?: number; height?: number }
  }
  scenes?: { name: string; vo?: string; voOffset?: number }[]
}

// ---------------------------------------------------------------- element simulation model

type ElementRole = "text" | "lift" | "media" | "container"

interface MeasuredItem {
  id: string
  label: string
  role: ElementRole
  bleed: boolean
  captionUnsafeOk: boolean
  panBottomBleed: boolean
  heightKnown: boolean
  opacityAt: (t: number) => number
  rectAt: (t: number, driftScale: number) => Rect
  lineRectsAt?: (t: number, driftScale: number) => Rect[]
  motionAt?: (t: number) => {
    x: number
    y: number
    scale: number
    rotDeg: number
    visible: boolean
  }
  settleTime: number
  parentGroupId?: string
}

function parseDataNum(
  node: HtmlNode,
  attr: string,
  fallback: number,
  sceneName: string,
  findings: LintFinding[]
): number {
  const raw = node.attrs[attr]
  if (raw === undefined || raw === "") return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) {
    findings.push({
      code: "invalid_attribute",
      severity: "error",
      scene: sceneName,
      element: `<${node.tag}>`,
      message: `${attr}="${raw}" is not a valid finite number`,
    })
    return fallback
  }
  return n
}

function parseDataPair(
  node: HtmlNode,
  attr: string,
  sceneName: string,
  findings: LintFinding[]
): [number, number] | null {
  const raw = node.attrs[attr]
  if (raw === undefined) return null
  const parts = raw.split(",").map(Number)
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    findings.push({
      code: "invalid_attribute",
      severity: "error",
      scene: sceneName,
      element: `<${node.tag}>`,
      message: `${attr}="${raw}" must be two comma-separated numbers`,
    })
    return null
  }
  return [parts[0]!, parts[1]!]
}

function shortText(text: string): string {
  const t = text.replace(/\s+/g, " ").trim()
  return t.length > 36 ? `${t.slice(0, 33)}...` : t
}

function evaluateGeometryAt(
  sceneName: string,
  t: number,
  driftScale: number,
  items: MeasuredItem[],
  vp: Viewport,
  captionSafeY: number,
  findings: LintFinding[],
  seenKeys: Set<string>
) {
  const tol = LINT_THRESHOLDS.clipTolerancePx
  const active: { item: MeasuredItem; rect: Rect; lines?: Rect[] }[] = []

  for (const item of items) {
    if (item.opacityAt(t) < 0.5) continue
    const rect = item.rectAt(t, driftScale)
    const lines = item.lineRectsAt?.(t, driftScale)
    active.push({ item, rect, lines })

    // 1. Viewport clipping
    if (!item.bleed) {
      const overflowLeft = Math.max(0, -rect.left)
      const overflowTop = Math.max(0, -rect.top)
      const overflowRight = Math.max(0, rect.right - vp.width)
      const overflowBottom =
        item.heightKnown && !item.panBottomBleed
          ? Math.max(0, rect.bottom - vp.height)
          : 0
      if (
        overflowLeft > tol ||
        overflowTop > tol ||
        overflowRight > tol ||
        overflowBottom > tol
      ) {
        const key = `clip:${sceneName}:${item.id}`
        if (!seenKeys.has(key)) {
          seenKeys.add(key)
          const edges: string[] = []
          if (overflowLeft > tol)
            edges.push(`${Math.round(overflowLeft)}px past left edge`)
          if (overflowRight > tol)
            edges.push(
              `${Math.round(overflowRight)}px past right edge (${vp.width}px)`
            )
          if (overflowTop > tol)
            edges.push(`${Math.round(overflowTop)}px past top edge`)
          if (overflowBottom > tol)
            edges.push(
              `${Math.round(overflowBottom)}px past bottom edge (${vp.height}px)`
            )
          findings.push({
            code: "clip_violation",
            severity: "error",
            scene: sceneName,
            element: item.label,
            t: round2(t),
            message: `${item.label} clips outside ${vp.width}x${vp.height} frame (${edges.join(", ")})`,
            details: {
              box: rect,
              viewport: vp,
              overflow: {
                left: round2(overflowLeft),
                right: round2(overflowRight),
                top: round2(overflowTop),
                bottom: round2(overflowBottom),
              },
            },
          })
        }
      }
    }

    // 2. Caption-safe zone (text / CTA elements only)
    if (item.role === "text" && !item.bleed && !item.captionUnsafeOk) {
      const bottom = rect.bottom
      if (bottom > captionSafeY + tol) {
        const key = `caption:${sceneName}:${item.id}`
        if (!seenKeys.has(key)) {
          seenKeys.add(key)
          const intrusionPx = round2(bottom - captionSafeY)
          findings.push({
            code: "caption_safe",
            severity: "error",
            scene: sceneName,
            element: item.label,
            t: round2(t),
            message: `${item.label} bottom (${Math.round(bottom)}px) intrudes ${Math.round(intrusionPx)}px into caption-safe zone (<= ${captionSafeY}px)`,
            details: {
              box: rect,
              bottom: round2(bottom),
              safeBottom: captionSafeY,
              intrusionPx,
            },
          })
        }
      }
    }
  }

  // 3. Element overlap during hold periods
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]!
      const b = active[j]!
      if (a.item.parentGroupId && a.item.parentGroupId === b.item.parentGroupId)
        continue
      if (!a.item.heightKnown || !b.item.heightKnown) continue
      // Require meaningful overlap ratio for card-vs-card collisions; text overlaps always fail.
      const involvesText = a.item.role === "text" || b.item.role === "text"
      const boxesA = a.lines?.length ? a.lines : [a.rect]
      const boxesB = b.lines?.length ? b.lines : [b.rect]

      let worst: {
        x: number
        y: number
        w: number
        h: number
        area: number
      } | null = null
      for (const ra of boxesA) {
        for (const rb of boxesB) {
          const hit = intersectRects(ra, rb)
          if (hit && (!worst || hit.area > worst.area)) worst = hit
        }
      }
      if (!worst) continue
      if (
        worst.w < LINT_THRESHOLDS.minOverlapPx ||
        worst.h < LINT_THRESHOLDS.minOverlapPx ||
        worst.area < LINT_THRESHOLDS.minOverlapAreaPx2
      ) {
        continue
      }
      const minArea = Math.min(
        Math.max(1, a.rect.width * a.rect.height),
        Math.max(1, b.rect.width * b.rect.height)
      )
      const ratio = worst.area / minArea
      if (!involvesText && ratio < LINT_THRESHOLDS.minCardOverlapRatio) continue

      const key = `overlap:${sceneName}:${a.item.id}:${b.item.id}`
      if (!seenKeys.has(key)) {
        seenKeys.add(key)
        findings.push({
          code: "overlap_violation",
          severity: "error",
          scene: sceneName,
          element: `${a.item.label} <-> ${b.item.label}`,
          t: round2(t),
          message: `${a.item.label} overlaps ${b.item.label} by ${Math.round(worst.w)}x${Math.round(worst.h)}px`,
          details: {
            a: a.item.label,
            b: b.item.label,
            boxA: a.rect,
            boxB: b.rect,
            intersection: worst,
            overlapRatio: round3(ratio),
          },
        })
      }
    }
  }
}

// ---------------------------------------------------------------- optional DOM verification

interface DomSampledElement {
  id: string
  label: string
  role: ElementRole
  bleed: boolean
  captionUnsafeOk: boolean
  panBottomBleed: boolean
  opacity: number
  rect: Rect
  lines?: Rect[]
}

async function runDomGeometryCheck(
  manifestPath: string,
  workDir: string,
  htmlRel: string,
  bpm: number,
  mounts: Record<string, string>,
  vp: Viewport,
  captionSafeY: number,
  findings: LintFinding[],
  seenKeys: Set<string>
): Promise<boolean> {
  const { chromium } = await import("playwright")
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url ?? "/", "http://x").pathname
    )
    const file = resolveFilmMount(pathname, mounts)
    try {
      if (!file) throw new Error("outside mounts")
      const body = readFileSync(file)
      res
        .writeHead(200, {
          "Content-Type":
            STATIC_MIME[extname(file).toLowerCase()] ??
            "application/octet-stream",
        })
        .end(body)
    } catch {
      res.writeHead(404).end()
    }
  })

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: vp })
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) {
        errors.push(`${r.status()} for ${r.url()}`)
      }
    })
    await page.route("**/*", (r) =>
      r.request().url().startsWith(origin) ? r.continue() : r.abort()
    )
    await page.goto(`${origin}/${htmlRel.replace(/^\/+/, "")}`)
    await page.addScriptTag({
      type: "module",
      content: `import { mount } from "/engine/film.js"
        mount(document.getElementById("film"), { bpm: ${Number(bpm)} })
          .then((f) => { window.launchFilm = f }, (e) => { window.filmError = String(e?.message ?? e) })`,
    })
    await page.waitForFunction("window.launchFilm || window.filmError", null, {
      timeout: 30_000,
    })
    const failed = (await page.evaluate("window.filmError")) as string | null
    if (failed) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: null,
        message: `DOM verification could not mount film.html: ${failed}`,
        details: { manifestPath, workDir },
      })
      return false
    }

    const plan = (await page.evaluate("window.launchFilm.plan")) as {
      name: string
      start: number
      dur: number
    }[]

    for (const s of plan) {
      const sampleTimes = [Math.max(0, s.dur * 0.5), Math.max(0, s.dur - 0.13)]
      for (const localT of sampleTimes) {
        const elems = (await page.evaluate(
          ({ absT, sceneName }) => {
            const lf = (
              window as unknown as { launchFilm: { seek: (x: number) => void } }
            ).launchFilm
            lf.seek(absT)
            const root = document.getElementById("film")
            if (!root) return []
            const base = root.getBoundingClientRect()
            const sec = root.querySelector(
              `[data-scene="${CSS.escape(sceneName)}"]`
            )
            if (!sec) return []
            const inner = sec.querySelector(".film-drift") ?? sec
            const toRect = (r: DOMRect) => ({
              left: Math.round((r.left - base.left) * 100) / 100,
              top: Math.round((r.top - base.top) * 100) / 100,
              right: Math.round((r.right - base.left) * 100) / 100,
              bottom: Math.round((r.bottom - base.top) * 100) / 100,
              width: Math.round(r.width * 100) / 100,
              height: Math.round(r.height * 100) / 100,
            })
            const items: DomSampledElement[] = []
            let idx = 0
            for (const el of inner.querySelectorAll(
              "h1, h2, h3, p, a, button, [data-cta], [data-lift], [data-rise]"
            )) {
              const h = el as HTMLElement
              const tag = h.tagName.toLowerCase()
              const cs = getComputedStyle(h)
              const opacity = parseFloat(cs.opacity || "1")
              if (opacity < 0.5) continue
              const isLift = "lift" in h.dataset
              const isText =
                ["h1", "h2", "h3", "p", "a", "button"].includes(tag) ||
                "cta" in h.dataset
              const isPanContainer =
                !isLift && !isText && !!h.querySelector("[data-pan]")
              if (!isLift && !isText && tag !== "img" && !isPanContainer)
                continue
              if (h.closest("[data-lift]") && !isLift) continue

              let rect: Rect
              let lines: Rect[] | undefined
              if (isText) {
                const lineEls = [...h.querySelectorAll(".film-line")]
                if (lineEls.length) {
                  lines = lineEls.map((ln) => {
                    const range = document.createRange()
                    range.selectNodeContents(ln)
                    return toRect(range.getBoundingClientRect())
                  })
                  const left = Math.min(...lines.map((r) => r.left))
                  const top = Math.min(...lines.map((r) => r.top))
                  const right = Math.max(...lines.map((r) => r.right))
                  const bottom = Math.max(...lines.map((r) => r.bottom))
                  rect = {
                    left,
                    top,
                    right,
                    bottom,
                    width: right - left,
                    height: bottom - top,
                  }
                } else {
                  const range = document.createRange()
                  range.selectNodeContents(h)
                  rect = toRect(range.getBoundingClientRect())
                }
              } else {
                rect = toRect(h.getBoundingClientRect())
              }
              if (rect.width <= 0 || rect.height <= 0) continue
              const txt = (h.textContent ?? "").trim().slice(0, 36)
              const label = isLift
                ? `lift "${h.dataset.lift}"`
                : isText
                  ? `${tag} "${txt}"`
                  : tag === "img"
                    ? `img "${h.getAttribute("src") ?? ""}"`
                    : `${tag}${h.className ? `.${h.className.split(/\s+/)[0]}` : ""}`
              items.push({
                id: `dom-${idx++}`,
                label,
                role: isLift
                  ? "lift"
                  : isText
                    ? "text"
                    : tag === "img"
                      ? "media"
                      : "container",
                bleed: "bleed" in h.dataset,
                captionUnsafeOk: "captionUnsafeOk" in h.dataset,
                panBottomBleed: isPanContainer && cs.overflow === "hidden",
                opacity,
                rect,
                lines,
              })
            }
            return items
          },
          { absT: s.start + localT, sceneName: s.name }
        )) as DomSampledElement[]

        const wrapped: MeasuredItem[] = elems.map((e) => ({
          id: e.id,
          label: e.label,
          role: e.role,
          bleed: e.bleed,
          captionUnsafeOk: e.captionUnsafeOk,
          panBottomBleed: e.panBottomBleed,
          heightKnown: true,
          opacityAt: () => e.opacity,
          rectAt: () => e.rect,
          lineRectsAt: e.lines ? () => e.lines! : undefined,
          settleTime: 0,
        }))
        evaluateGeometryAt(
          s.name,
          localT,
          1,
          wrapped,
          vp,
          captionSafeY,
          findings,
          seenKeys
        )
      }
    }
    return true
  } finally {
    await browser.close()
    server.close()
  }
}

// ---------------------------------------------------------------- main linter

export async function lintProject(options: LintOptions): Promise<LintReport> {
  const startedAt = performance.now()
  const manifestPath = resolve(options.manifestPath)
  const workDir = resolve(options.workDir)
  const projectDir = dirname(manifestPath)
  const warnOnly = options.warnOnly === true
  const fps = options.fps ?? DEFAULT_FPS
  const findings: LintFinding[] = []

  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8")
  ) as ManifestShape
  const engineFilmDir = resolve(dirname(fileURLToPath(import.meta.url)), "film")

  const filmCfg = manifest.film
  const htmlRel = filmCfg?.html ?? "film.html"
  const htmlPath = resolve(projectDir, htmlRel)
  const hasHtml = existsSync(htmlPath)

  // Manifest-level checks shared by launch-film and screen-recorded projects
  const manifestScenes = manifest.scenes ?? []
  const voMap = manifest.vo ?? {}
  const usedVo = new Set<string>()
  const seenManifestScenes = new Set<string>()
  for (const sc of manifestScenes) {
    if (seenManifestScenes.has(sc.name)) {
      findings.push({
        code: "manifest_mismatch",
        severity: "error",
        scene: sc.name,
        message: `duplicate scene "${sc.name}" in video.json`,
      })
    }
    seenManifestScenes.add(sc.name)
    if (sc.vo) {
      usedVo.add(sc.vo)
      if (!(sc.vo in voMap)) {
        findings.push({
          code: "manifest_mismatch",
          severity: "error",
          scene: sc.name,
          message: `scene "${sc.name}" references vo "${sc.vo}" which is missing from video.json.vo`,
        })
      }
    }
  }
  if (manifest.outroVo) usedVo.add(manifest.outroVo)
  for (const key of Object.keys(voMap)) {
    if (!usedVo.has(key)) {
      findings.push({
        code: "manifest_mismatch",
        severity: "warning",
        scene: null,
        message: `vo line "${key}" in video.json is not referenced by any scene`,
      })
    }
  }

  for (const field of ["intro", "outro"] as const) {
    const rel = manifest[field]
    if (
      rel &&
      !existsSync(resolve(projectDir, rel)) &&
      !existsSync(resolve(workDir, rel))
    ) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: null,
        message: `${field} file "${rel}" not found in project or work dir`,
      })
    }
  }
  if (
    manifest.music?.file &&
    !existsSync(resolve(projectDir, manifest.music.file)) &&
    !existsSync(resolve(workDir, manifest.music.file))
  ) {
    findings.push({
      code: "missing_asset",
      severity: "warning",
      scene: null,
      message: `music file "${manifest.music.file}" not found in project or work dir (expected in work dir before build)`,
    })
  }

  // Non-film project or missing film.html
  if (!filmCfg && !hasHtml) {
    const vp = options.viewport ?? DEFAULT_VIEWPORT
    const captionSafeY = Math.round(
      vp.height * LINT_THRESHOLDS.captionSafeRatio
    )
    return finalizeReport(
      "manifest",
      warnOnly,
      vp,
      captionSafeY,
      fps,
      0,
      startedAt,
      [],
      findings,
      0,
      0
    )
  }

  if (!hasHtml) {
    findings.push({
      code: "missing_asset",
      severity: "error",
      scene: null,
      message: `film HTML file "${htmlRel}" not found at ${htmlPath}`,
    })
    const vp = options.viewport ?? DEFAULT_VIEWPORT
    const captionSafeY = Math.round(
      vp.height * LINT_THRESHOLDS.captionSafeRatio
    )
    return finalizeReport(
      "static",
      warnOnly,
      vp,
      captionSafeY,
      fps,
      0,
      startedAt,
      [],
      findings,
      0,
      0
    )
  }

  const bpm = filmCfg?.bpm
  if (!(typeof bpm === "number" && Number.isFinite(bpm) && bpm > 0)) {
    findings.push({
      code: "manifest_mismatch",
      severity: "error",
      scene: null,
      message: "video.json requires film.bpm > 0 for launch-film timing",
    })
  }
  const effectiveBpm =
    typeof bpm === "number" && Number.isFinite(bpm) && bpm > 0 ? bpm : 120

  // Build mounts identical to src/film.ts
  const mounts: Record<string, string> = {
    "/": projectDir,
    "/work/": workDir,
    "/engine/": engineFilmDir,
  }
  for (const [k, v] of Object.entries(filmCfg?.mounts ?? {})) {
    mounts[k] = resolve(projectDir, String(v))
  }

  const htmlText = readFileSync(htmlPath, "utf8")
  const { root, styles, cssUrls } = parseFilmHtml(htmlText)

  // Determine viewport: CLI override > video.json film.viewport > #film CSS > 1920x1080
  const filmRootNode = queryAll(root, (n) => n.attrs.id === "film")[0] ?? null
  const filmRootStyle = filmRootNode ? computeStyle(filmRootNode, styles) : {}
  const cssW = parseLengthPx(filmRootStyle.width, DEFAULT_VIEWPORT.width)
  const cssH = parseLengthPx(filmRootStyle.height, DEFAULT_VIEWPORT.height)
  const vp: Viewport = options.viewport ?? {
    width: Math.round(
      filmCfg?.viewport?.width ?? cssW ?? DEFAULT_VIEWPORT.width
    ),
    height: Math.round(
      filmCfg?.viewport?.height ?? cssH ?? DEFAULT_VIEWPORT.height
    ),
  }
  const captionSafeY = Math.round(vp.height * LINT_THRESHOLDS.captionSafeRatio)

  // Validate CSS url(...) image/font references
  const uniqueAssets = new Set<string>()
  let totalAssetFrames = 0
  const checkMountedUrl = (
    rawUrl: string,
    sceneName: string | null,
    label: string,
    countAsImage: boolean
  ): string | null => {
    if (/^(data|blob|https?):/i.test(rawUrl)) return null
    const pathname = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`
    const resolved = resolveFilmMount(pathname, mounts)
    if (!resolved) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `asset "${rawUrl}" resolves outside configured mounts`,
      })
      return null
    }
    if (countAsImage) {
      uniqueAssets.add(resolved)
      totalAssetFrames++
    }
    if (!existsSync(resolved)) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `missing asset "${rawUrl}" (expected at ${resolved})`,
      })
      return null
    }
    const size = statSync(resolved).size
    if (size > LINT_THRESHOLDS.maxSingleAssetBytesError) {
      findings.push({
        code: "asset_budget",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `asset "${rawUrl}" is ${(size / (1024 * 1024)).toFixed(1)} MB (limit ${LINT_THRESHOLDS.maxSingleAssetBytesError / (1024 * 1024)} MB)`,
      })
    } else if (size > LINT_THRESHOLDS.maxSingleAssetBytesWarn) {
      findings.push({
        code: "asset_budget",
        severity: "warning",
        scene: sceneName,
        element: label,
        message: `asset "${rawUrl}" is ${(size / (1024 * 1024)).toFixed(1)} MB (exceeds ${LINT_THRESHOLDS.maxSingleAssetBytesWarn / (1024 * 1024)} MB warning threshold)`,
      })
    }
    return resolved
  }

  for (const url of new Set(cssUrls)) {
    const ext = extname(url.split("?")[0]!).toLowerCase()
    const isImage = [".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"].includes(
      ext
    )
    checkMountedUrl(url, null, `css url(${url})`, isImage)
  }

  // Extract scenes
  const sectionNodes = queryAll(root, (n) => "data-scene" in n.attrs)
  if (!sectionNodes.length) {
    findings.push({
      code: "manifest_mismatch",
      severity: "error",
      scene: null,
      message: `${htmlRel} contains no [data-scene] sections`,
    })
  }

  // Scene alignment checks: film.html vs video.json
  const htmlSceneNames = sectionNodes.map((n) => n.attrs["data-scene"] ?? "")
  const manifestSceneNames = manifestScenes.map((s) => s.name)
  const htmlSceneSet = new Set<string>()
  for (const name of htmlSceneNames) {
    if (!name) {
      findings.push({
        code: "invalid_attribute",
        severity: "error",
        scene: null,
        message: "found a [data-scene] section with an empty name",
      })
    } else if (htmlSceneSet.has(name)) {
      findings.push({
        code: "manifest_mismatch",
        severity: "error",
        scene: name,
        message: `duplicate data-scene="${name}" in ${htmlRel}`,
      })
    }
    htmlSceneSet.add(name)
  }

  for (const name of htmlSceneSet) {
    if (!seenManifestScenes.has(name)) {
      findings.push({
        code: "unreferenced_scene",
        severity: "error",
        scene: name,
        message: `scene "${name}" in ${htmlRel} is not listed in video.json scenes`,
      })
    }
  }
  for (const name of seenManifestScenes) {
    if (!htmlSceneSet.has(name)) {
      findings.push({
        code: "unreferenced_scene",
        severity: "error",
        scene: name,
        message: `scene "${name}" in video.json is missing from ${htmlRel}`,
      })
    }
  }
  if (
    htmlSceneNames.length === manifestSceneNames.length &&
    htmlSceneNames.every((n) => seenManifestScenes.has(n)) &&
    htmlSceneNames.some((n, i) => n !== manifestSceneNames[i])
  ) {
    findings.push({
      code: "manifest_mismatch",
      severity: "error",
      scene: null,
      message: `scene order mismatch: ${htmlRel} has [${htmlSceneNames.join(", ")}] but video.json has [${manifestSceneNames.join(", ")}]`,
    })
  }

  // Optional recorded VO duration check (if tts has already run)
  let voDurations: Record<string, number> | null = null
  const voDurPath = resolve(workDir, "audio/vo/durations.json")
  if (existsSync(voDurPath)) {
    try {
      voDurations = JSON.parse(readFileSync(voDurPath, "utf8")) as Record<
        string,
        number
      >
    } catch {
      voDurations = null
    }
  }

  const liftMetaCache = new Map<string, LiftMeta | null>()
  const loadLiftMeta = (
    liftName: string,
    sceneName: string,
    label: string
  ): LiftMeta | null => {
    if (liftMetaCache.has(liftName)) return liftMetaCache.get(liftName)!
    const jsonPath = resolve(workDir, "lifts", `${liftName}.json`)
    if (!existsSync(jsonPath)) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `missing lift metadata "${liftName}.json" in ${resolve(workDir, "lifts")} (run record first)`,
      })
      liftMetaCache.set(liftName, null)
      return null
    }
    try {
      const parsed = JSON.parse(readFileSync(jsonPath, "utf8")) as LiftMeta
      if (!(parsed.w > 0 && parsed.h > 0)) {
        findings.push({
          code: "missing_asset",
          severity: "error",
          scene: sceneName,
          element: label,
          message: `lift "${liftName}.json" has invalid dimensions (${parsed.w}x${parsed.h})`,
        })
        liftMetaCache.set(liftName, null)
        return null
      }
      liftMetaCache.set(liftName, parsed)
      return parsed
    } catch {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `lift "${liftName}.json" is not valid JSON`,
      })
      liftMetaCache.set(liftName, null)
      return null
    }
  }

  const checkLiftImage = (
    filePath: string,
    displayName: string,
    sceneName: string,
    label: string,
    countAsStatic = true
  ) => {
    if (countAsStatic) uniqueAssets.add(filePath)
    totalAssetFrames++
    if (!existsSync(filePath)) {
      findings.push({
        code: "missing_asset",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `missing lifted image "${displayName}" (expected at ${filePath})`,
      })
      return
    }
    const size = statSync(filePath).size
    if (size > LINT_THRESHOLDS.maxSingleAssetBytesError) {
      findings.push({
        code: "asset_budget",
        severity: "error",
        scene: sceneName,
        element: label,
        message: `lifted image "${displayName}" is ${(size / (1024 * 1024)).toFixed(1)} MB`,
      })
    } else if (size > LINT_THRESHOLDS.maxSingleAssetBytesWarn) {
      findings.push({
        code: "asset_budget",
        severity: "warning",
        scene: sceneName,
        element: label,
        message: `lifted image "${displayName}" is ${(size / (1024 * 1024)).toFixed(1)} MB`,
      })
    }
  }

  // Simulate every scene
  let cursorTime = 0
  const sceneSummaries: LintSceneSummary[] = []
  const flashTransitions: {
    t: number
    from: string
    to: string
    delta: number
  }[] = []
  const seenGeomKeys = new Set<string>()
  const manifestSceneByName = new Map(manifestScenes.map((s) => [s.name, s]))

  for (let sceneIdx = 0; sceneIdx < sectionNodes.length; sceneIdx++) {
    const sec = sectionNodes[sceneIdx]!
    const sceneName = sec.attrs["data-scene"] || `scene-${sceneIdx + 1}`
    const beats = parseDataNum(sec, "data-beats", 6, sceneName, findings)
    if (beats <= 0) {
      findings.push({
        code: "invalid_attribute",
        severity: "error",
        scene: sceneName,
        message: `data-beats must be > 0 (got ${beats})`,
      })
    }
    const dur = Math.max(0, (Math.max(0, beats) * 60) / effectiveBpm)
    const start = cursorTime
    cursorTime += dur

    const transition = sec.attrs["data-in"] ?? (sceneIdx ? "push" : "cut")
    if (!VALID_TRANSITIONS.has(transition)) {
      findings.push({
        code: "invalid_attribute",
        severity: "error",
        scene: sceneName,
        message: `unknown data-in="${transition}" (expected cut, iris, push, wipe, or fade)`,
      })
    }

    const drift = parseDataNum(sec, "data-drift", 1.03, sceneName, findings)
    if (Math.abs(drift - 1) > LINT_THRESHOLDS.maxDriftError - 1) {
      findings.push({
        code: "strobe_risk",
        severity: "error",
        scene: sceneName,
        t: 0,
        message: `data-drift="${drift}" causes excessive scale zoom (keep within 0.50..${LINT_THRESHOLDS.maxDriftError})`,
        details: { drift },
      })
    } else if (Math.abs(drift - 1) > LINT_THRESHOLDS.maxDriftWarn - 1) {
      findings.push({
        code: "strobe_risk",
        severity: "warning",
        scene: sceneName,
        t: 0,
        message: `data-drift="${drift}" is aggressive (exceeds ${LINT_THRESHOLDS.maxDriftWarn})`,
        details: { drift },
      })
    }

    // Scene luminance for dark/light flash detection
    const secStyle = computeStyle(sec, styles)
    const theme = sec.attrs["data-ditto-theme"] ?? ""
    const mode = sec.attrs["data-ditto-mode"] ?? ""
    let luminance =
      parseColorLightness(secStyle["background-color"]) ??
      parseColorLightness(secStyle.background)
    if (luminance === null) {
      const canvasVar = secStyle["--ditto-canvas"]
      luminance = parseColorLightness(canvasVar)
    }
    if (luminance === null && theme && mode) {
      luminance = THEME_CANVAS_LUMINANCE[`${theme}:${mode}`] ?? null
    }
    if (luminance === null && (mode === "dark" || mode === "light")) {
      luminance = mode === "dark" ? 0.16 : 0.94
    }

    // Scene duration & readable hold checks
    if (dur < LINT_THRESHOLDS.minSceneDurSec) {
      findings.push({
        code: "strobe_risk",
        severity: "error",
        scene: sceneName,
        t: round2(start),
        message: `scene duration ${dur.toFixed(2)}s is below minimum readable hold (${LINT_THRESHOLDS.minSceneDurSec.toFixed(1)}s)`,
        details: { dur: round3(dur), beats, bpm: effectiveBpm },
      })
    }

    // Check stage luminance flash against previous scene
    const prevSummary = sceneSummaries[sceneSummaries.length - 1]
    if (prevSummary && prevSummary.luminance !== null && luminance !== null) {
      const deltaL = Math.abs(luminance - prevSummary.luminance)
      if (deltaL >= LINT_THRESHOLDS.flashLuminanceDelta) {
        flashTransitions.push({
          t: start,
          from: prevSummary.name,
          to: sceneName,
          delta: round3(deltaL),
        })
        if (
          prevSummary.dur < LINT_THRESHOLDS.flashWindowSec ||
          dur < LINT_THRESHOLDS.flashWindowSec
        ) {
          findings.push({
            code: "strobe_risk",
            severity: "error",
            scene: sceneName,
            t: round2(start),
            message: `rapid dark/light stage flash between "${prevSummary.name}" (${prevSummary.dur.toFixed(2)}s) and "${sceneName}" (${dur.toFixed(2)}s) (< ${LINT_THRESHOLDS.flashWindowSec}s, |dL|=${deltaL.toFixed(2)})`,
            details: {
              prevScene: prevSummary.name,
              prevDur: round3(prevSummary.dur),
              dur: round3(dur),
              luminanceDelta: round3(deltaL),
            },
          })
        }
      }
    }

    // Check VO fit if tts durations are present
    const manifestScene = manifestSceneByName.get(sceneName)
    if (manifestScene?.vo && voDurations) {
      const voLen = voDurations[manifestScene.vo]
      if (voLen !== undefined) {
        const need = (manifestScene.voOffset ?? 0.5) + voLen + 0.6
        if (need > dur + 1e-3) {
          findings.push({
            code: "manifest_mismatch",
            severity: "error",
            scene: sceneName,
            message: `voice line "${manifestScene.vo}" needs ${need.toFixed(2)}s but scene is ${dur.toFixed(2)}s (add beats or shorten copy)`,
            details: { need: round2(need), dur: round2(dur) },
          })
        }
      }
    }

    // Build scene elements
    const items: MeasuredItem[] = []
    const liftsInScene = new Map<string, LiftMeta | null>()
    let sceneImageCount = 0
    let elemSeq = 0
    let latestTextSettle = 0

    const descendants = queryAll(sec, () => true)
    for (const node of descendants) {
      const style = computeStyle(node, styles)
      const isLift = "data-lift" in node.attrs
      const isText = TEXT_TAGS.has(node.tag) || "data-cta" in node.attrs
      const isCursor = "data-cursor" in node.attrs
      const isEvent = "data-event" in node.attrs
      const isBleed = "data-bleed" in node.attrs
      const captionUnsafeOk = "data-caption-unsafe-ok" in node.attrs

      if (isEvent) {
        const evAt = parseDataNum(node, "data-at", 0, sceneName, findings)
        if (evAt < -0.5 || evAt > dur + 0.5) {
          findings.push({
            code: "invalid_attribute",
            severity: "warning",
            scene: sceneName,
            element: `event "${node.attrs["data-event"]}"`,
            t: round2(evAt),
            message: `data-event="${node.attrs["data-event"]}" at ${evAt}s falls outside scene duration (${dur.toFixed(2)}s)`,
          })
        }
        continue
      }

      if (isCursor) continue // validated after lifts are collected

      // Inline CSS background url(...) check
      if (style.background) {
        for (const u of style.background.matchAll(
          /url\(\s*["']?([^"')]+)["']?\s*\)/gi
        )) {
          checkMountedUrl(u[1]!.trim(), sceneName, `<${node.tag}>`, true)
        }
      }

      // 1. Lifted UI cards ([data-lift])
      if (isLift) {
        const liftName = node.attrs["data-lift"]!
        const label = `lift "${liftName}"`
        const meta = loadLiftMeta(liftName, sceneName, label)
        liftsInScene.set(liftName, meta)
        sceneImageCount++

        const pad = parseDataNum(node, "data-pad", 0, sceneName, findings)
        const tilt = parseDataNum(node, "data-tilt", 0, sceneName, findings)
        const at = parseDataNum(node, "data-at", 0.2, sceneName, findings)
        const cssWidth = parseLengthPx(style.width, vp.width)
        const width = parseDataNum(
          node,
          "data-width",
          meta?.w ?? cssWidth ?? 800,
          sceneName,
          findings
        )
        const borderPx = parseBorderWidthPx(style)
        const boxSizing = style["box-sizing"] ?? "content-box"
        const extraBorder = boxSizing === "content-box" ? borderPx * 2 : 0

        let height = parseLengthPx(style.height, vp.height)
        let heightKnown = height !== null
        if (meta && meta.w > 0 && meta.h > 0) {
          const k = (width - 2 * pad) / meta.w
          height = meta.h * k + 2 * pad
          heightKnown = true
        }
        const totalW = width + extraBorder
        const totalH = (height ?? 0) + extraBorder

        const rawLeft = parseLengthPx(style.left, vp.width)
        const rawRight = parseLengthPx(style.right, vp.width)
        const rawTop = parseLengthPx(style.top, vp.height)
        const rawBottom = parseLengthPx(style.bottom, vp.height)
        const baseLeft =
          rawLeft ?? (rawRight !== null ? vp.width - rawRight - totalW : 0)
        const baseTop =
          rawTop ?? (rawBottom !== null ? vp.height - rawBottom - totalH : 0)

        // Validate lift image files + typing states + bands + data-then
        if ("data-type" in node.attrs) {
          const pair = parseDataPair(node, "data-type", sceneName, findings)
          if (pair && pair[1] <= 0) {
            findings.push({
              code: "strobe_risk",
              severity: "error",
              scene: sceneName,
              element: label,
              message: `data-type duration must be > 0 (got ${pair[1]}s)`,
            })
          }
          if (meta) {
            const states = meta.states ?? 0
            if (states <= 0) {
              findings.push({
                code: "missing_asset",
                severity: "error",
                scene: sceneName,
                element: label,
                message: `lift "${liftName}" uses data-type but has no typing states in ${liftName}.json`,
              })
            } else {
              if (states > LINT_THRESHOLDS.maxSingleLiftStatesError) {
                findings.push({
                  code: "asset_budget",
                  severity: "error",
                  scene: sceneName,
                  element: label,
                  message: `lift "${liftName}" has ${states} typing state frames (limit ${LINT_THRESHOLDS.maxSingleLiftStatesError})`,
                })
              } else if (states > LINT_THRESHOLDS.maxSingleLiftStatesWarn) {
                findings.push({
                  code: "asset_budget",
                  severity: "warning",
                  scene: sceneName,
                  element: label,
                  message: `lift "${liftName}" has ${states} typing state frames (exceeds ${LINT_THRESHOLDS.maxSingleLiftStatesWarn})`,
                })
              }
              uniqueAssets.add(resolve(workDir, "lifts", `${liftName}.json`))
              const missingStates: string[] = []
              for (let i = 0; i < states; i++) {
                const statePath = resolve(
                  workDir,
                  "lifts",
                  `${liftName}.${i}.png`
                )
                totalAssetFrames++
                if (!existsSync(statePath)) {
                  missingStates.push(`${liftName}.${i}.png`)
                } else {
                  const size = statSync(statePath).size
                  if (size > LINT_THRESHOLDS.maxSingleAssetBytesError) {
                    findings.push({
                      code: "asset_budget",
                      severity: "error",
                      scene: sceneName,
                      element: label,
                      message: `lifted image "${liftName}.${i}.png" is ${(size / (1024 * 1024)).toFixed(1)} MB`,
                    })
                  }
                }
              }
              if (missingStates.length > 0) {
                findings.push({
                  code: "missing_asset",
                  severity: "error",
                  scene: sceneName,
                  element: label,
                  message: `missing ${missingStates.length}/${states} typing state frame(s) for lift "${liftName}" (first missing: ${missingStates[0]})`,
                  details: {
                    missingCount: missingStates.length,
                    expectedStates: states,
                    firstMissing: missingStates[0],
                  },
                })
              }
            }
          }
        } else {
          checkLiftImage(
            resolve(workDir, "lifts", `${liftName}.png`),
            `${liftName}.png`,
            sceneName,
            label
          )
          if (node.attrs["data-bands"] && meta) {
            for (const part of node.attrs["data-bands"]
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)) {
              if (!meta.parts?.[part]) {
                findings.push({
                  code: "missing_asset",
                  severity: "error",
                  scene: sceneName,
                  element: label,
                  message: `data-bands part "${part}" not found in ${liftName}.json`,
                })
              }
            }
          }
        }

        if (node.attrs["data-then"]) {
          const [nextName, whenRaw] = node.attrs["data-then"].split("@")
          const when = Number(whenRaw)
          if (!nextName || !Number.isFinite(when)) {
            findings.push({
              code: "invalid_attribute",
              severity: "error",
              scene: sceneName,
              element: label,
              message: `data-then="${node.attrs["data-then"]}" must be "<lift>@<seconds>"`,
            })
          } else {
            sceneImageCount++
            loadLiftMeta(nextName, sceneName, `${label} data-then`)
            checkLiftImage(
              resolve(workDir, "lifts", `${nextName}.png`),
              `${nextName}.png`,
              sceneName,
              `${label} data-then`
            )
            if (when < 0 || when > dur) {
              findings.push({
                code: "invalid_attribute",
                severity: "warning",
                scene: sceneName,
                element: label,
                t: round2(when),
                message: `data-then swap "${nextName}@${when}" occurs outside scene duration (${dur.toFixed(2)}s)`,
              })
            }
          }
        }

        const cssRot = parseRotateDeg(style)
        const id = `lift-${elemSeq++}`
        items.push({
          id,
          label,
          role: "lift",
          bleed: isBleed,
          captionUnsafeOk,
          panBottomBleed: false,
          heightKnown,
          settleTime: Math.max(0, at + 0.7),
          opacityAt: (t) => clamp((t - at) / 0.18),
          rectAt: (t, driftScale) => {
            const e = easeOut((t - at) / 0.7)
            const dy = (1 - e) * 130
            const angle = cssRot + tilt * (2 - e)
            const aabb = rotatedAabb(
              baseLeft,
              baseTop + dy,
              totalW,
              totalH,
              angle
            )
            return applyCenterScale(aabb, driftScale, vp)
          },
          motionAt: (t) => {
            const e = easeOut((t - at) / 0.7)
            return {
              x: baseLeft,
              y: baseTop + (1 - e) * 130,
              scale: 1,
              rotDeg: cssRot + tilt * (2 - e),
              visible: clamp((t - at) / 0.18) >= 0.25,
            }
          },
        })
        continue
      }

      // 2. Headlines, paragraphs, and CTAs
      if (isText) {
        const rawLines = node.rawInnerHtml
          .split(/<br\s*\/?>/i)
          .map((seg) =>
            decodeHtmlEntities(seg.replace(/<[^>]+>/g, ""))
              .replace(/\s+/g, " ")
              .trim()
          )
          .filter((l) => l.length > 0)
        if (!rawLines.length) continue

        const defaultSize =
          node.tag === "h1" ? 124 : node.tag === "h2" ? 72 : 40
        const fontSize =
          parseLengthPx(style["font-size"], defaultSize, defaultSize) ??
          defaultSize
        const lineHeightRaw = style["line-height"]
        let lineHeightPx =
          fontSize * (node.tag === "h1" ? 1.04 : node.tag === "p" ? 1.4 : 1.15)
        if (lineHeightRaw) {
          const parsedLh = parseLengthPx(lineHeightRaw, fontSize, fontSize)
          if (parsedLh !== null) {
            lineHeightPx =
              lineHeightRaw.endsWith("px") ||
              lineHeightRaw.endsWith("em") ||
              lineHeightRaw.endsWith("rem")
                ? parsedLh
                : parsedLh * fontSize
          }
        }
        const letterSpacingPx =
          parseLengthPx(style["letter-spacing"], fontSize, fontSize) ??
          (node.tag === "h1" ? -0.025 * fontSize : 0)
        const fontWeight = Number(
          style["font-weight"] ?? (node.tag === "h1" ? 800 : 400)
        )
        const isBold = fontWeight >= 600

        // Handle explicit width wrapping if present
        const explicitWidth = parseLengthPx(style.width, vp.width)
        const lines: string[] = []
        if (
          explicitWidth !== null &&
          explicitWidth > 0 &&
          style["white-space"] !== "nowrap"
        ) {
          for (const rawLine of rawLines) {
            const words = rawLine.split(/\s+/)
            let cur = ""
            for (const word of words) {
              const cand = cur ? `${cur} ${word}` : word
              if (
                cur &&
                measureTextWidth(cand, fontSize, letterSpacingPx, isBold) >
                  explicitWidth
              ) {
                lines.push(cur)
                cur = word
              } else {
                cur = cand
              }
            }
            if (cur) lines.push(cur)
          }
        } else {
          lines.push(...rawLines)
        }

        const lineWidths = lines.map((l) =>
          measureTextWidth(l, fontSize, letterSpacingPx, isBold)
        )
        const maxLineW = Math.max(...lineWidths)
        const totalH = lines.length * lineHeightPx

        const rawLeft = parseLengthPx(style.left, vp.width)
        const rawRight = parseLengthPx(style.right, vp.width)
        const rawTop = parseLengthPx(style.top, vp.height)
        const rawBottom = parseLengthPx(style.bottom, vp.height)
        const centered =
          style["text-align"] === "center" || node.classes.includes("center")

        const boxLeft = (lineW: number) => {
          if (centered && rawLeft !== null && rawRight !== null) {
            const spanW = vp.width - rawLeft - rawRight
            return rawLeft + (spanW - lineW) / 2
          }
          if (centered && explicitWidth !== null) {
            const startX =
              rawLeft ??
              (rawRight !== null ? vp.width - rawRight - explicitWidth : 0)
            return startX + (explicitWidth - lineW) / 2
          }
          if (centered && rawLeft === null && rawRight === null) {
            return (vp.width - lineW) / 2
          }
          if (rawLeft !== null) return rawLeft
          if (rawRight !== null) return vp.width - rawRight - lineW
          return 0
        }
        const baseTop =
          rawTop ?? (rawBottom !== null ? vp.height - rawBottom - totalH : 0)

        const isH1 = node.tag === "h1"
        const hasRise = "data-rise" in node.attrs
        const at = parseDataNum(
          node,
          "data-at",
          isH1 ? 0.1 : hasRise ? 0.4 : 0,
          sceneName,
          findings
        )
        const riseBy = isH1 ? 56 : hasRise ? 44 : 0
        const settleTime = isH1
          ? Math.max(0, at + 0.1 * (lines.length - 1) + RISE_SEC)
          : hasRise
            ? Math.max(0, at + RISE_SEC)
            : 0
        if (settleTime > latestTextSettle) latestTextSettle = settleTime

        const cssRot = parseRotateDeg(style)
        const label = `${node.tag} "${shortText(lines.join(" "))}"`
        const id = `text-${elemSeq++}`

        const computeLineRects = (t: number, driftScale: number): Rect[] =>
          lines.map((_, idx) => {
            const dt = isH1 ? t - at - 0.1 * idx : t - at
            const dy =
              isH1 || hasRise ? (1 - easeOut(dt / RISE_SEC)) * riseBy : 0
            const lw = lineWidths[idx]!
            const lx = boxLeft(lw)
            const ly = baseTop + idx * lineHeightPx + dy
            const r = rotatedAabb(lx, ly, lw, lineHeightPx, cssRot)
            return applyCenterScale(r, driftScale, vp)
          })

        items.push({
          id,
          label,
          role: "text",
          bleed: isBleed,
          captionUnsafeOk,
          panBottomBleed: false,
          heightKnown: true,
          settleTime,
          opacityAt: (t) => {
            if (!isH1 && !hasRise) return 1
            const dt = isH1 ? t - at - 0.1 * (lines.length - 1) : t - at
            return clamp(dt / 0.3)
          },
          lineRectsAt: computeLineRects,
          rectAt: (t, driftScale) => {
            const rects = computeLineRects(t, driftScale)
            const left = Math.min(...rects.map((r) => r.left))
            const top = Math.min(...rects.map((r) => r.top))
            const right = Math.max(...rects.map((r) => r.right))
            const bottom = Math.max(...rects.map((r) => r.bottom))
            return makeRect(left, top, right - left, bottom - top)
          },
          motionAt: (t) => {
            const dt = t - at
            const dy =
              isH1 || hasRise ? (1 - easeOut(dt / RISE_SEC)) * riseBy : 0
            return {
              x: boxLeft(maxLineW),
              y: baseTop + dy,
              scale: 1,
              rotDeg: cssRot,
              visible: !isH1 && !hasRise ? true : clamp(dt / 0.3) >= 0.25,
            }
          },
        })
        continue
      }

      // 3. Images (<img src="...">) and panning images ([data-pan])
      if (node.tag === "img") {
        sceneImageCount++
        const src = node.attrs.src ?? ""
        const label = `img "${src || "unnamed"}"`
        const resolved = src
          ? checkMountedUrl(src, sceneName, label, true)
          : null

        // Check [data-pan] motion regardless of whether inside a container
        if ("data-pan" in node.attrs) {
          const pan = parseDataPair(node, "data-pan", sceneName, findings)
          const panAt = parseDataNum(node, "data-at", 0, sceneName, findings)
          const panDur = parseDataNum(
            node,
            "data-dur",
            dur,
            sceneName,
            findings
          )
          if (pan) {
            const dist = Math.abs(pan[1] - pan[0])
            if (panDur <= 0) {
              findings.push({
                code: "strobe_risk",
                severity: "error",
                scene: sceneName,
                element: label,
                t: round2(panAt),
                message: `data-pan="${pan[0]},${pan[1]}" has non-positive data-dur (${panDur}s)`,
              })
            } else if (panDur <= 0.15 && dist >= 100) {
              findings.push({
                code: "strobe_risk",
                severity: "error",
                scene: sceneName,
                element: label,
                t: round2(panAt),
                message: `data-pan moves ${Math.round(dist)}px in ${panDur}s (abrupt jump)`,
              })
            } else {
              // Sample frame-to-frame pan velocity at `fps`
              const steps = Math.max(1, Math.ceil(panDur * fps))
              let maxDelta = 0
              let peakT = panAt
              let prevY = pan[0]
              for (let f = 1; f <= steps; f++) {
                const lt = panAt + (f / steps) * panDur
                const curY =
                  pan[0] + (pan[1] - pan[0]) * easeInOut((lt - panAt) / panDur)
                const dy = Math.abs(curY - prevY)
                if (dy > maxDelta) {
                  maxDelta = dy
                  peakT = lt
                }
                prevY = curY
              }
              if (maxDelta > LINT_THRESHOLDS.maxFrameDisplacementPx) {
                findings.push({
                  code: "strobe_risk",
                  severity: "error",
                  scene: sceneName,
                  element: label,
                  t: round2(peakT),
                  message: `data-pan peaks at ${Math.round(maxDelta)}px/frame at ${fps}fps (limit ${LINT_THRESHOLDS.maxFrameDisplacementPx}px/frame)`,
                  details: {
                    maxFrameDisplacementPx: round2(maxDelta),
                    limitPx: LINT_THRESHOLDS.maxFrameDisplacementPx,
                    pan,
                    panDur,
                  },
                })
              }
            }
          }
        }

        // Only treat standalone positioned images (not inside an overflow-hidden pan container) as scene items
        const insideContainer =
          node.parent &&
          node.parent !== sec &&
          ("data-rise" in node.parent.attrs ||
            "data-lift" in node.parent.attrs ||
            computeStyle(node.parent, styles).overflow === "hidden")
        if (!insideContainer) {
          const dims = resolved ? readImageDimensions(resolved) : null
          const cssW =
            parseLengthPx(style.width, vp.width) ??
            parseLengthPx(node.attrs.width, vp.width)
          const cssH =
            parseLengthPx(style.height, vp.height) ??
            parseLengthPx(node.attrs.height, vp.height)
          let w = cssW ?? dims?.width ?? null
          let h = cssH ?? null
          if (w !== null && h === null && dims) {
            h = (w * dims.height) / dims.width
          } else if (h !== null && w === null && dims) {
            w = (h * dims.width) / dims.height
          }
          if (w !== null) {
            const heightKnown = h !== null
            const effH = h ?? w
            const rawLeft = parseLengthPx(style.left, vp.width)
            const rawRight = parseLengthPx(style.right, vp.width)
            const rawTop = parseLengthPx(style.top, vp.height)
            const rawBottom = parseLengthPx(style.bottom, vp.height)
            const baseLeft =
              rawLeft ?? (rawRight !== null ? vp.width - rawRight - w : 0)
            const baseTop =
              rawTop ?? (rawBottom !== null ? vp.height - rawBottom - effH : 0)
            const hasRise = "data-rise" in node.attrs
            const at = parseDataNum(
              node,
              "data-at",
              hasRise ? 0.4 : 0,
              sceneName,
              findings
            )
            const cssRot = parseRotateDeg(style)
            items.push({
              id: `img-${elemSeq++}`,
              label,
              role: "media",
              bleed: isBleed,
              captionUnsafeOk,
              panBottomBleed: false,
              heightKnown,
              settleTime: hasRise ? Math.max(0, at + RISE_SEC) : 0,
              opacityAt: (t) => (hasRise ? clamp((t - at) / 0.3) : 1),
              rectAt: (t, driftScale) => {
                const dy = hasRise ? (1 - easeOut((t - at) / RISE_SEC)) * 44 : 0
                const r = rotatedAabb(baseLeft, baseTop + dy, w!, effH, cssRot)
                return applyCenterScale(r, driftScale, vp)
              },
            })
          }
        }
        continue
      }

      // 4. Sized foreground containers (e.g. panning page / chat history frames)
      if (
        node.tag === "div" &&
        ("data-rise" in node.attrs ||
          (parseLengthPx(style.width, vp.width) !== null &&
            parseLengthPx(style.height, vp.height) !== null &&
            style.position === "absolute"))
      ) {
        const w = parseLengthPx(style.width, vp.width)
        const h = parseLengthPx(style.height, vp.height)
        // Skip full-bleed background wrappers (like .grid with inset: 0)
        if (w === null || h === null) continue
        if (w >= vp.width && h >= vp.height) continue

        const hasPanChild =
          queryAll(node, (c) => "data-pan" in c.attrs).length > 0
        const rawLeft = parseLengthPx(style.left, vp.width)
        const rawRight = parseLengthPx(style.right, vp.width)
        const rawTop = parseLengthPx(style.top, vp.height)
        const rawBottom = parseLengthPx(style.bottom, vp.height)
        const baseLeft =
          rawLeft ?? (rawRight !== null ? vp.width - rawRight - w : 0)
        const baseTop =
          rawTop ?? (rawBottom !== null ? vp.height - rawBottom - h : 0)
        const hasRise = "data-rise" in node.attrs
        const at = parseDataNum(
          node,
          "data-at",
          hasRise ? 0.4 : 0,
          sceneName,
          findings
        )
        const cssRot = parseRotateDeg(style)
        const cls = node.classes[0] ? `.${node.classes[0]}` : ""
        const label = `div${cls || "[data-rise]"}`
        items.push({
          id: `box-${elemSeq++}`,
          label,
          role: "container",
          bleed: isBleed,
          captionUnsafeOk,
          panBottomBleed: hasPanChild && style.overflow === "hidden",
          heightKnown: true,
          settleTime: hasRise ? Math.max(0, at + RISE_SEC) : 0,
          opacityAt: (t) => (hasRise ? clamp((t - at) / 0.3) : 1),
          rectAt: (t, driftScale) => {
            const dy = hasRise ? (1 - easeOut((t - at) / RISE_SEC)) * 44 : 0
            const r = rotatedAabb(baseLeft, baseTop + dy, w, h, cssRot)
            return applyCenterScale(r, driftScale, vp)
          },
          motionAt: (t) => {
            const dy = hasRise ? (1 - easeOut((t - at) / RISE_SEC)) * 44 : 0
            return {
              x: baseLeft,
              y: baseTop + dy,
              scale: 1,
              rotDeg: cssRot,
              visible: hasRise ? clamp((t - at) / 0.3) >= 0.25 : true,
            }
          },
        })
      }
    }

    // Validate [data-cursor] references against lifts in this scene
    for (const mark of queryAll(sec, (n) => "data-cursor" in n.attrs)) {
      const target = mark.attrs["data-cursor"] ?? ""
      const [liftId, part] = target.split(".")
      if (!liftId || !part) {
        findings.push({
          code: "invalid_attribute",
          severity: "error",
          scene: sceneName,
          element: `cursor "${target}"`,
          message: `data-cursor="${target}" must be "<lift>.<part>"`,
        })
        continue
      }
      if (!liftsInScene.has(liftId)) {
        findings.push({
          code: "missing_asset",
          severity: "error",
          scene: sceneName,
          element: `cursor "${target}"`,
          message: `data-cursor="${target}" references lift "${liftId}" which is not in scene "${sceneName}"`,
        })
        continue
      }
      const meta = liftsInScene.get(liftId)
      if (meta && !meta.parts?.[part]) {
        findings.push({
          code: "missing_asset",
          severity: "error",
          scene: sceneName,
          element: `cursor "${target}"`,
          message: `data-cursor="${target}" part "${part}" not found in ${liftId}.json`,
        })
      }
    }

    // Per-scene image count check
    if (sceneImageCount > LINT_THRESHOLDS.maxSceneImagesWarn) {
      findings.push({
        code: "asset_budget",
        severity: "warning",
        scene: sceneName,
        message: `scene "${sceneName}" references ${sceneImageCount} images/lifts (recommended <= ${LINT_THRESHOLDS.maxSceneImagesWarn})`,
        details: { count: sceneImageCount },
      })
    }

    // Readable hold check for scenes with text (when dur >= minSceneDurSec)
    if (
      dur >= LINT_THRESHOLDS.minSceneDurSec &&
      latestTextSettle > 0 &&
      dur - latestTextSettle < LINT_THRESHOLDS.minReadableHoldSec
    ) {
      const hold = Math.max(0, dur - latestTextSettle)
      findings.push({
        code: "strobe_risk",
        severity: "warning",
        scene: sceneName,
        t: round2(latestTextSettle),
        message: `headline settles at ${latestTextSettle.toFixed(2)}s leaving only ${hold.toFixed(2)}s readable hold before cut (recommended >= ${LINT_THRESHOLDS.minReadableHoldSec.toFixed(1)}s)`,
        details: {
          settleTime: round2(latestTextSettle),
          hold: round2(hold),
          dur: round2(dur),
        },
      })
    }

    // Frame-stepped motion strobe checks (displacement, scale, rotation jumps)
    const totalFrames = Math.max(1, Math.ceil(dur * fps))
    const driftScaleAt = (t: number) =>
      1 + (drift - 1) * clamp(t / (dur + IN_SEC))

    let prevDriftScale = driftScaleAt(0)
    let maxScaleDelta = 0
    let peakScaleT = 0
    for (let f = 1; f <= totalFrames; f++) {
      const t = Math.min(dur, f / fps)
      const s = driftScaleAt(t)
      const ds = Math.abs(s - prevDriftScale)
      if (ds > maxScaleDelta) {
        maxScaleDelta = ds
        peakScaleT = t
      }
      prevDriftScale = s
    }
    if (maxScaleDelta > LINT_THRESHOLDS.maxFrameScaleDelta) {
      findings.push({
        code: "strobe_risk",
        severity: "error",
        scene: sceneName,
        t: round2(peakScaleT),
        message: `scene scale jumps ${maxScaleDelta.toFixed(3)}/frame at ${fps}fps (limit ${LINT_THRESHOLDS.maxFrameScaleDelta})`,
        details: { maxScaleDelta: round3(maxScaleDelta) },
      })
    }

    for (const item of items) {
      if (!item.motionAt) continue
      let prev = item.motionAt(0)
      let maxDisp = 0
      let maxRot = 0
      let peakDispT = 0
      let peakRotT = 0
      for (let f = 1; f <= totalFrames; f++) {
        const t = Math.min(dur, f / fps)
        const cur = item.motionAt(t)
        if (prev.visible && cur.visible) {
          const disp = Math.hypot(cur.x - prev.x, cur.y - prev.y)
          const drot = Math.abs(cur.rotDeg - prev.rotDeg)
          if (disp > maxDisp) {
            maxDisp = disp
            peakDispT = t
          }
          if (drot > maxRot) {
            maxRot = drot
            peakRotT = t
          }
        }
        prev = cur
      }
      if (maxDisp > LINT_THRESHOLDS.maxFrameDisplacementPx) {
        findings.push({
          code: "strobe_risk",
          severity: "error",
          scene: sceneName,
          element: item.label,
          t: round2(peakDispT),
          message: `${item.label} displacement peaks at ${Math.round(maxDisp)}px/frame at ${fps}fps (limit ${LINT_THRESHOLDS.maxFrameDisplacementPx}px/frame)`,
          details: { maxFrameDisplacementPx: round2(maxDisp) },
        })
      }
      if (maxRot > LINT_THRESHOLDS.maxFrameRotationDeg) {
        findings.push({
          code: "strobe_risk",
          severity: "error",
          scene: sceneName,
          element: item.label,
          t: round2(peakRotT),
          message: `${item.label} rotation peaks at ${maxRot.toFixed(1)}deg/frame at ${fps}fps (limit ${LINT_THRESHOLDS.maxFrameRotationDeg}deg/frame)`,
          details: { maxFrameRotationDeg: round2(maxRot) },
        })
      }
    }

    // Geometry checks at hold timestamps (settled hold start, mid-hold, pre-cut)
    const preCut = Math.max(0, dur - 0.13)
    const maxSettle = items.reduce((m, it) => Math.max(m, it.settleTime), 0)
    const holdStart = Math.min(preCut, Math.max(0, maxSettle))
    const sampleTimes = [
      ...new Set([
        round3(holdStart),
        round3((holdStart + preCut) / 2),
        round3(preCut),
      ]),
    ]
    for (const t of sampleTimes) {
      evaluateGeometryAt(
        sceneName,
        t,
        driftScaleAt(t),
        items,
        vp,
        captionSafeY,
        findings,
        seenGeomKeys
      )
    }

    sceneSummaries.push({
      name: sceneName,
      start: round3(start),
      dur: round3(dur),
      beats,
      transition,
      luminance: luminance !== null ? round3(luminance) : null,
      elements: items.length,
    })
  }

  // WCAG 2.3.1 sliding-window check: >= 3 high-contrast flashes within any 1.0s window
  for (let i = 0; i < flashTransitions.length; i++) {
    let count = 1
    for (let j = i + 1; j < flashTransitions.length; j++) {
      if (flashTransitions[j]!.t - flashTransitions[i]!.t <= 1.0 + 1e-6) {
        count++
      }
    }
    if (count >= LINT_THRESHOLDS.maxFlashesPerSec) {
      findings.push({
        code: "strobe_risk",
        severity: "error",
        scene: flashTransitions[i]!.to,
        t: round2(flashTransitions[i]!.t),
        message: `${count} high-contrast dark/light stage flashes within 1.0s starting at ${flashTransitions[i]!.t.toFixed(2)}s (WCAG limit < ${LINT_THRESHOLDS.maxFlashesPerSec}/s)`,
        details: {
          flashesInWindow: count,
          windowStartSec: round2(flashTransitions[i]!.t),
        },
      })
      break
    }
  }

  // Film-wide asset count budgets
  const staticCount = uniqueAssets.size
  if (staticCount > LINT_THRESHOLDS.maxStaticImagesError) {
    findings.push({
      code: "asset_budget",
      severity: "error",
      scene: null,
      message: `film references ${staticCount} distinct image assets (limit ${LINT_THRESHOLDS.maxStaticImagesError})`,
      details: { uniqueAssets: staticCount, totalAssetFrames },
    })
  } else if (staticCount > LINT_THRESHOLDS.maxStaticImagesWarn) {
    findings.push({
      code: "asset_budget",
      severity: "warning",
      scene: null,
      message: `film references ${staticCount} distinct image assets (exceeds warning threshold ${LINT_THRESHOLDS.maxStaticImagesWarn})`,
      details: { uniqueAssets: staticCount, totalAssetFrames },
    })
  }
  if (totalAssetFrames > LINT_THRESHOLDS.maxAssetFramesError) {
    findings.push({
      code: "asset_budget",
      severity: "error",
      scene: null,
      message: `film loads ${totalAssetFrames} total image frames (limit ${LINT_THRESHOLDS.maxAssetFramesError})`,
      details: { totalAssetFrames },
    })
  } else if (totalAssetFrames > LINT_THRESHOLDS.maxAssetFramesWarn) {
    findings.push({
      code: "asset_budget",
      severity: "warning",
      scene: null,
      message: `film loads ${totalAssetFrames} total image frames (exceeds warning threshold ${LINT_THRESHOLDS.maxAssetFramesWarn})`,
      details: { totalAssetFrames },
    })
  }

  // Optional live DOM verification in Chromium (--dom)
  let mode: "static" | "dom" = "static"
  if (options.dom) {
    const domOk = await runDomGeometryCheck(
      manifestPath,
      workDir,
      htmlRel,
      effectiveBpm,
      mounts,
      vp,
      captionSafeY,
      findings,
      seenGeomKeys
    )
    if (domOk) mode = "dom"
  }

  return finalizeReport(
    mode,
    warnOnly,
    vp,
    captionSafeY,
    fps,
    cursorTime,
    startedAt,
    sceneSummaries,
    findings,
    uniqueAssets.size,
    totalAssetFrames
  )
}

function finalizeReport(
  mode: "static" | "dom" | "manifest",
  warnOnly: boolean,
  vp: Viewport,
  captionSafeY: number,
  fps: number,
  durationSec: number,
  startedAt: number,
  scenes: LintSceneSummary[],
  findings: LintFinding[],
  assets: number,
  assetFrames: number
): LintReport {
  const errors = findings.filter((f) => f.severity === "error").length
  const warnings = findings.filter((f) => f.severity === "warning").length
  const info = findings.filter((f) => f.severity === "info").length
  return {
    pass: errors === 0,
    warnOnly,
    mode,
    viewport: { width: vp.width, height: vp.height, captionSafeY },
    fps,
    durationSec: round2(durationSec),
    elapsedMs: round2(performance.now() - startedAt),
    counts: {
      errors,
      warnings,
      info,
      scenes: scenes.length,
      assets,
      assetFrames,
    },
    scenes,
    findings,
  }
}

/** Human-readable CLI output for `video-engine lint`. */
export function formatLintReport(report: LintReport): string {
  const lines: string[] = [
    `lint (${report.mode}, ${report.viewport.width}x${report.viewport.height}, caption-safe <= ${report.viewport.captionSafeY}px, ${report.counts.scenes} scene(s), ${report.durationSec.toFixed(2)}s) in ${report.elapsedMs.toFixed(1)}ms`,
  ]
  for (const f of report.findings) {
    const sev = f.severity.toUpperCase().padEnd(5)
    const where = f.scene ? `scene "${f.scene}"` : "manifest"
    const at = f.t !== undefined ? ` @ ${f.t.toFixed(2)}s` : ""
    lines.push(`  ${sev} [${f.code}] ${where}${at}: ${f.message}`)
  }
  const status = report.pass
    ? "PASS"
    : report.warnOnly
      ? "WARN-ONLY (errors ignored)"
      : "FAIL"
  lines.push(
    `  ${status}: ${report.counts.errors} error(s), ${report.counts.warnings} warning(s)`
  )
  return lines.join("\n")
}
