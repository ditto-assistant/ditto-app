/**
 * Brand rules. Every render names the third-party service it stands in for
 * (its brand flag) and how it is styled:
 *
 * - `"none"` (default): neutral, fictional styling. No third-party name,
 *   logo, wordmark or trade dress appears on the page.
 * - `"official"`: real marks, only from `REVIEWED_BRAND_ASSETS`, which holds
 *   only assets that passed legal review (see `brand-assets/README.md`). A
 *   service with no reviewed asset cannot render officially.
 *
 * `video-engine qa` flags every cut that shows an official render, so a
 * person reviews it.
 */

import { esc, type Glyph, glyph } from "./html"

export type BrandService = "stripe" | "slack" | "github" | "gmail"

export type BrandAssets = "none" | "official"

export interface BrandAsset {
  /** The service's name as the mark shows it. */
  name: string
  /** A `data:image/…` URI. Renders never load anything from the network. */
  logo: string
}

export type BrandAssetRegistry = Partial<Record<BrandService, BrandAsset>>

/**
 * Logos and marks that passed legal review. Empty until one does: add the
 * file to `brand-assets/` and register it here as a `data:` URI.
 */
export const REVIEWED_BRAND_ASSETS: BrandAssetRegistry = {}

/** The brand flag a render carries (on `<html>` and in `RenderResult`). */
export interface BrandFlag {
  service: BrandService
  assets: BrandAssets
  /** True for official renders: a person must review the cut. */
  reviewRequired: boolean
}

export class BrandAssetsUnavailableError extends Error {
  readonly service: BrandService
  constructor(service: BrandService) {
    super(
      `No reviewed brand assets for "${service}". Official renders need an asset in brand-assets/ that passed legal review; use brandAssets: "none".`
    )
    this.name = "BrandAssetsUnavailableError"
    this.service = service
  }
}

export interface BrandContext {
  flag: BrandFlag
  /**
   * The product mark for a header: the reviewed logo and name when official,
   * else a neutral glyph and a generic label.
   */
  mark(neutralGlyph: Glyph, neutralLabel: string): string
}

export function brandContext(
  service: BrandService,
  assets: BrandAssets,
  registry: BrandAssetRegistry
): BrandContext {
  if (assets !== "none" && assets !== "official") {
    throw new TypeError(`brandAssets must be "none" or "official"`)
  }
  const asset = assets === "official" ? registry[service] : undefined
  if (assets === "official") {
    if (!asset) throw new BrandAssetsUnavailableError(service)
    if (!/^data:image\/(svg\+xml|png|webp);/.test(asset.logo)) {
      throw new TypeError(
        `brand asset for "${service}" must be a data:image URI (svg, png or webp)`
      )
    }
  }
  return {
    flag: { service, assets, reviewRequired: assets === "official" },
    mark(neutralGlyph, neutralLabel) {
      if (asset) {
        return `<span class="mark"><img src="${esc(asset.logo)}" alt="${esc(asset.name)}"></span>`
      }
      return `<span class="mark">${glyph(neutralGlyph)}<span>${esc(neutralLabel)}</span></span>`
    },
  }
}
