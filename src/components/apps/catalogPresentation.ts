import type { ComposioApp } from "@/api/composio"

type ComposioAppRewrite = Partial<Pick<ComposioApp, "name" | "description">>

// Composio names describe its provider-facing toolkit catalog. Ditto owns the
// customer-facing product vocabulary, especially where a native integration
// and a Composio toolkit would otherwise appear to be the same product.
export const COMPOSIO_APP_REWRITES: Readonly<
  Record<string, ComposioAppRewrite>
> = {
  whatsapp: {
    name: "WhatsApp Business",
    description:
      "Connect a WhatsApp Business account for customer messaging and automation.",
  },
}

export const presentComposioApp = (app: ComposioApp): ComposioApp => ({
  ...app,
  ...COMPOSIO_APP_REWRITES[app.slug.toLocaleLowerCase()],
})

type SearchableCatalogApp = Pick<ComposioApp, "slug" | "name"> & {
  categories?: readonly string[]
}

/** Rank of an app the search does not match. */
export const CATALOG_SEARCH_MISS = 4

/**
 * Lowercases text, treats punctuation and underscores as spaces and collapses
 * whitespace, so "all-trails", "Booking.com" and "Google  Calendar" compare
 * the way people mean them (DITTO-1889).
 */
export const normalizeCatalogText = (value: string): string =>
  value
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")

const compact = (value: string) => value.replaceAll(" ", "")

const containsWords = (text: string, words: string) =>
  ` ${text} `.includes(` ${words} `)

/**
 * The product an entry connects, so variants compare equal: "GitHub MCP" and
 * the native GitHub, or two "Rev AI" toolkits. Only a separate trailing "MCP"
 * word is dropped, so "AcmeMCP" stays its own product. Mirrors the backend's
 * catalogVendorKey.
 */
export const catalogVendorKey = (name: string): string => {
  const words = normalizeCatalogText(name).split(" ").filter(Boolean)
  if (words.length > 1 && words.at(-1) === "mcp") words.pop()
  return words.join("")
}

/**
 * Mirrors the backend's catalogSearchRank. Descriptions are not searched, so
 * "Target" does not list every app that mentions targeting (DITTO-1888).
 *
 * 0 the name or slug is the query; 1 it starts with the query; 2 the query is
 * a whole word or phrase in the name; 3 the query is one of its categories.
 */
export const catalogSearchRank = (
  app: SearchableCatalogApp,
  query: string
): number => {
  const needle = normalizeCatalogText(query)
  if (!needle) return 0
  const compactNeedle = compact(needle)
  const needleVendor = catalogVendorKey(query)
  let rank = CATALOG_SEARCH_MISS
  for (const field of [app.name, app.slug]) {
    const text = normalizeCatalogText(field)
    if (!text) continue
    if (
      compact(text) === compactNeedle ||
      catalogVendorKey(field) === needleVendor
    )
      rank = Math.min(rank, 0)
    else if (compact(text).startsWith(compactNeedle)) rank = Math.min(rank, 1)
    else if (containsWords(text, needle)) rank = Math.min(rank, 2)
  }
  if (
    rank === CATALOG_SEARCH_MISS &&
    app.categories?.some((category) =>
      containsWords(normalizeCatalogText(category), needle)
    )
  )
    return 3
  return rank
}

export const compareCatalogSearchResults = (
  query: string,
  left: SearchableCatalogApp,
  right: SearchableCatalogApp
): number => catalogSearchRank(left, query) - catalogSearchRank(right, query)
