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

// Characters that normally separate words in app names ("all-trails",
// "Booking.com", "Google  Calendar", "O'Reilly") stay normalized; semantic
// symbols like "+", "#", "@" (e.g. "c++", "c#", "@#$%") must not be silently
// stripped down to empty or a single letter (DITTO-4021).
const NON_SEPARATOR_SYMBOL_RE = /[^\p{L}\p{N}\s\-_./'’,:]/u
const TOKEN_BEFORE_BOUNDARY_RE = /[\s([{."'/,;:-]/
const TOKEN_AFTER_BOUNDARY_RE = /[\s)\]}"'.,/;:-]/

const collapseWhitespaceLower = (value: string) =>
  value.trim().toLocaleLowerCase().replace(/\s+/g, " ")

const stripTrailingMcpWord = (value: string): string =>
  value.endsWith(" mcp") && value.length > 4 ? value.slice(0, -4).trim() : value

const containsLiteralToken = (text: string, token: string): boolean => {
  let start = 0
  while (start <= text.length - token.length) {
    const index = text.indexOf(token, start)
    if (index === -1) return false
    const before = index === 0 ? " " : text[index - 1]
    const after =
      index + token.length === text.length ? " " : text[index + token.length]
    if (
      TOKEN_BEFORE_BOUNDARY_RE.test(before) &&
      TOKEN_AFTER_BOUNDARY_RE.test(after)
    ) {
      return true
    }
    start = index + 1
  }
  return false
}

const literalCatalogSearchRank = (
  app: SearchableCatalogApp,
  rawLower: string
): number => {
  const vendorNeedle = stripTrailingMcpWord(rawLower)
  let rank = CATALOG_SEARCH_MISS
  for (const field of [app.name, app.slug]) {
    const text = collapseWhitespaceLower(field)
    if (!text) continue
    if (text === rawLower || stripTrailingMcpWord(text) === vendorNeedle) {
      rank = Math.min(rank, 0)
    } else if (text.startsWith(rawLower)) {
      rank = Math.min(rank, 1)
    } else if (containsLiteralToken(text, rawLower)) {
      rank = Math.min(rank, 2)
    }
  }
  if (
    rank === CATALOG_SEARCH_MISS &&
    app.categories?.some((category) =>
      containsLiteralToken(collapseWhitespaceLower(category), rawLower)
    )
  ) {
    return 3
  }
  return rank
}

/**
 * True when no app can match a non-empty query, so it shows the empty state
 * without asking the server. Either it has no letters or digits (e.g. "@#$%",
 * "---"), where the server would return the unfiltered catalog (DITTO-4021), or
 * it has angle brackets, which no app name has. Text like "<script>" is refused
 * before it reaches the server, which looked like a catalog outage (DITTO-4469).
 */
export const isUnmatchableCatalogQuery = (query: string): boolean => {
  const trimmed = query.trim()
  return (
    trimmed.length > 0 &&
    (/[<>]/.test(trimmed) || normalizeCatalogText(trimmed).length === 0)
  )
}

/**
 * True when client-side `catalogSearchRank` filtering must tighten server
 * results so punctuation-only, symbol-bearing, or single-character queries
 * (e.g. "@#$%", "c++", "c") do not surface noisy prefix matches (DITTO-4021).
 */
export const requiresStrictCatalogSearchFilter = (query: string): boolean => {
  const trimmed = query.trim()
  if (!trimmed) return false
  const needle = normalizeCatalogText(trimmed)
  if (!needle) return true
  return NON_SEPARATOR_SYMBOL_RE.test(trimmed) || compact(needle).length < 2
}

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
  const trimmed = query.trim()
  if (!trimmed) return 0
  const needle = normalizeCatalogText(trimmed)
  if (!needle) return CATALOG_SEARCH_MISS
  const rawLower = collapseWhitespaceLower(trimmed)
  const compactNeedle = compact(needle)
  if (
    NON_SEPARATOR_SYMBOL_RE.test(trimmed) ||
    (compactNeedle.length < 2 && rawLower !== compactNeedle)
  ) {
    return literalCatalogSearchRank(app, rawLower)
  }
  const needleVendor = catalogVendorKey(trimmed)
  let rank = CATALOG_SEARCH_MISS
  for (const field of [app.name, app.slug]) {
    const text = normalizeCatalogText(field)
    if (!text) continue
    if (
      compact(text) === compactNeedle ||
      catalogVendorKey(field) === needleVendor
    )
      rank = Math.min(rank, 0)
    else if (
      compactNeedle.length >= 2 &&
      compact(text).startsWith(compactNeedle)
    )
      rank = Math.min(rank, 1)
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
