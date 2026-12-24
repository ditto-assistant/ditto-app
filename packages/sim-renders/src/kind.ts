import type { BrandContext, BrandService } from "./brand"

export interface KindContext {
  brand: BrandContext
  /**
   * Hidden `<input>`s that reproduce this render's query (its non-default
   * parameters and render options) with `overrides` applied, for a GET form
   * that moves the render to its next state without any script.
   */
  hiddenInputs(overrides: Record<string, unknown>): string
}

export interface RenderKindDef<P extends object> {
  kind: string
  /** The third-party service this render stands in for (its brand flag). */
  service: BrandService
  /** Fictional defaults; every parameter has one. */
  defaults: P
  title(p: P): string
  css: string
  body(p: P, ctx: KindContext): string
}

export function defineKind<P extends object>(
  def: RenderKindDef<P>
): RenderKindDef<P> {
  return def
}
