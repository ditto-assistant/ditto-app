import {
  type BrandAssetRegistry,
  type BrandAssets,
  brandContext,
  type BrandFlag,
  REVIEWED_BRAND_ASSETS,
} from "./brand"
import { esc, page, type Theme } from "./html"
import type { RenderKindDef } from "./kind"
import { githubPr, githubPrComment } from "./kinds/github"
import { gmailInbox, gmailMessage } from "./kinds/gmail"
import { slackMessage } from "./kinds/slack-message"
import { stripeCheckout } from "./kinds/stripe-checkout"
import {
  encodeParam,
  paramsFromQuery,
  RenderParamError,
  withDefaults,
} from "./params"

export const RENDER_KINDS = {
  "stripe-checkout": stripeCheckout,
  "slack-message": slackMessage,
  "github-pr": githubPr,
  "github-pr-comment": githubPrComment,
  "gmail-inbox": gmailInbox,
  "gmail-message": gmailMessage,
} as const

export type RenderKind = keyof typeof RENDER_KINDS

export type RenderParams<K extends RenderKind> =
  (typeof RENDER_KINDS)[K] extends RenderKindDef<infer P> ? P : never

export interface RenderOptions {
  /** "auto" (default) follows the viewer's color scheme. */
  theme?: Theme
  /**
   * "none" (default): neutral, fictional styling. "official": real marks
   * from the reviewed registry; the cut then needs human brand review.
   */
  brandAssets?: BrandAssets
  /** The visible "Illustration" label (default true). */
  illustrationLabel?: boolean
  /** Reviewed assets (default `REVIEWED_BRAND_ASSETS`). */
  assets?: BrandAssetRegistry
}

export interface RenderResult {
  kind: RenderKind
  brand: BrandFlag
  html: string
}

export function isRenderKind(kind: string): kind is RenderKind {
  return Object.prototype.hasOwnProperty.call(RENDER_KINDS, kind)
}

const THEMES: readonly Theme[] = ["light", "dark", "auto"]

/**
 * Renders a kind to a complete, self-contained HTML document. Parameters are
 * merged onto the kind's fictional defaults. The same input always gives the
 * same bytes.
 */
export function render<K extends RenderKind>(
  kind: K,
  params: Partial<RenderParams<K>> = {},
  options: RenderOptions = {}
): RenderResult {
  if (!isRenderKind(kind))
    throw new RenderParamError(`unknown render "${kind}"`)
  const def = RENDER_KINDS[kind] as unknown as RenderKindDef<
    Record<string, unknown>
  >
  const theme = options.theme ?? "auto"
  if (!THEMES.includes(theme)) {
    throw new RenderParamError(`theme must be light, dark or auto`)
  }
  const brandAssets = options.brandAssets ?? "none"
  const illustrationLabel = options.illustrationLabel ?? true
  const p = withDefaults(def.defaults, params as Record<string, unknown>)
  const brand = brandContext(
    def.service,
    brandAssets,
    options.assets ?? REVIEWED_BRAND_ASSETS
  )

  const hiddenInputs = (overrides: Record<string, unknown>) => {
    const fields: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(p)) {
      if (encodeParam(value) !== encodeParam(def.defaults[key]))
        fields[key] = value
    }
    Object.assign(fields, overrides)
    if (options.theme) fields.theme = theme
    if (brandAssets !== "none") fields.brandAssets = brandAssets
    if (!illustrationLabel) fields.illustrationLabel = false
    return Object.entries(fields)
      .map(([key, value]) => {
        const encoded = encodeParam(value)
        return encoded === undefined
          ? ""
          : `<input type="hidden" name="${esc(key)}" value="${esc(encoded)}">`
      })
      .join("")
  }

  const body = def.body(p, { brand, hiddenInputs })
  const html = page({
    title: def.title(p),
    theme,
    css: def.css,
    body,
    illustrationLabel,
    data: {
      "ditto-render": kind,
      "brand-service": brand.flag.service,
      "brand-assets": brand.flag.assets,
      "brand-review": brand.flag.reviewRequired ? "required" : "none",
    },
  })
  return { kind, brand: brand.flag, html }
}

/** `render(...).html`. */
export function renderHTML<K extends RenderKind>(
  kind: K,
  params: Partial<RenderParams<K>> = {},
  options: RenderOptions = {}
): string {
  return render(kind, params, options).html
}

/**
 * Renders from a URL query, as served at `/__ditto_sim/render/<kind>?…`:
 * the kind's parameters (scalars as their own keys, arrays and objects as
 * JSON) plus `theme`, `brandAssets` and `illustrationLabel`.
 */
export function renderFromQuery(
  kind: string,
  query: URLSearchParams,
  options: Pick<RenderOptions, "assets"> = {}
): RenderResult {
  if (!isRenderKind(kind))
    throw new RenderParamError(`unknown render "${kind}"`)
  const def = RENDER_KINDS[kind] as unknown as RenderKindDef<
    Record<string, unknown>
  >
  const label = query.get("illustrationLabel")
  if (label !== null && !["0", "1", "true", "false"].includes(label)) {
    throw new RenderParamError("illustrationLabel must be true or false")
  }
  const brandAssets = query.get("brandAssets") ?? "none"
  if (brandAssets !== "none" && brandAssets !== "official") {
    throw new RenderParamError(`brandAssets must be "none" or "official"`)
  }
  return render(kind, paramsFromQuery(def.defaults, query) as never, {
    theme: (query.get("theme") ?? undefined) as Theme | undefined,
    brandAssets,
    illustrationLabel:
      label === null ? true : label === "1" || label === "true",
    assets: options.assets,
  })
}

/**
 * A `RenderHandler` for `@heyditto/sim-runtime`'s `renderResponse`,
 * `renderMiddleware` and the Vite plugin's `renders` option: the page's HTML,
 * or undefined (404) for an unknown kind. Bad parameters throw (400).
 */
export function handleRender(
  kind: string,
  query: URLSearchParams
): string | undefined {
  if (!isRenderKind(kind)) return undefined
  return renderFromQuery(kind, query).html
}
