/**
 * English-only stand-in for `virtual:solid-translate/lazy` in the embeddable
 * simulator island build.
 *
 * vite.config.simulator.ts inlines all dynamic imports
 * (`inlineDynamicImports: true`), so the real lazy manifest would pull every
 * locale dictionary (~2 MB of JSON) into the single bundle the landing page
 * loads. The island is English-only, so we alias the virtual module to this
 * empty manifest instead: no loaders registered means solid-translate renders
 * source text everywhere and no dictionary bytes ship.
 */
export const sourceLocale = "en"
export const locales = [sourceLocale]
export const loaders: Record<string, () => Promise<Record<string, string>>> = {}

export default { sourceLocale, locales, loaders }
