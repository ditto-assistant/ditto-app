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

type SearchableCatalogApp = Pick<ComposioApp, "slug" | "name" | "description">

const normalize = (value: string) => value.trim().toLocaleLowerCase()

const searchRank = (app: SearchableCatalogApp, query: string): number => {
  const normalizedQuery = normalize(query)
  if (!normalizedQuery) return 0

  const name = normalize(app.name)
  const slug = normalize(app.slug).replaceAll("_", " ")
  const description = normalize(app.description)

  if (name === normalizedQuery || slug === normalizedQuery) return 0
  if (name.startsWith(normalizedQuery) || slug.startsWith(normalizedQuery))
    return 1
  if (name.includes(normalizedQuery) || slug.includes(normalizedQuery)) return 2
  if (description.includes(normalizedQuery)) return 3
  return 4
}

const catalogCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

export const compareCatalogSearchResults = (
  query: string,
  left: SearchableCatalogApp,
  right: SearchableCatalogApp
): number => {
  const rankDifference = searchRank(left, query) - searchRank(right, query)
  if (rankDifference !== 0) return rankDifference
  return catalogCollator.compare(left.name, right.name)
}
