import { keepPreviousData, useQuery } from "@tanstack/solid-query"
import { Accessor, createMemo } from "solid-js"
import {
  cheapestQuote,
  fetchModelProviderQuotes,
  ModelProviderQuote,
} from "@/api/modelPolicy"
import { useAuth } from "@/hooks/useAuth"

export const MODEL_PROVIDER_QUOTES_QUERY_KEY = "model-provider-quotes"

/** Keep the request bounded; the list only shows a hint per row anyway. */
export const MAX_QUOTED_SLUGS = 120

const EMPTY_QUOTES: ModelProviderQuote[] = []

export interface UseModelProviderQuotesResult {
  /** Quotes for one slug (empty until loaded — never suspends). */
  quotesFor: (slug: string) => ModelProviderQuote[]
  /** Cheapest priced quote for a slug, if any. */
  bestQuoteFor: (slug: string) => ModelProviderQuote | undefined
  isPending: Accessor<boolean>
  isError: Accessor<boolean>
}

function arraysEqual(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * Provider price/speed quotes for the model slugs currently on screen
 * (CONTRACT §3, `GET /api/v5/models/providers?model=…`). The slug list is
 * deduped and sorted so scrolling/reordering does not re-key the query, and
 * the previous answer is kept while a new page of slugs loads.
 */
export function useModelProviderQuotes(
  slugs: Accessor<readonly string[]>
): UseModelProviderQuotesResult {
  const { user } = useAuth()

  const normalizedSlugs = createMemo<string[]>(
    () =>
      Array.from(
        new Set(
          slugs()
            .map((slug) => slug.trim())
            .filter(Boolean)
        )
      )
        .sort()
        .slice(0, MAX_QUOTED_SLUGS),
    [],
    { equals: arraysEqual }
  )

  const query = useQuery(() => ({
    queryKey: [
      MODEL_PROVIDER_QUOTES_QUERY_KEY,
      user()?.uid ?? "",
      normalizedSlugs().join(","),
    ],
    queryFn: () => fetchModelProviderQuotes(normalizedSlugs()),
    enabled: !!user()?.uid && normalizedSlugs().length > 0,
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
    retry: 1,
  }))

  const quotesFor = (slug: string): ModelProviderQuote[] => {
    if (!query.isSuccess) return EMPTY_QUOTES
    return query.data?.models[slug] ?? EMPTY_QUOTES
  }

  return {
    quotesFor,
    bestQuoteFor: (slug: string) => cheapestQuote(quotesFor(slug)),
    isPending: () => query.isPending,
    isError: () => query.isError,
  }
}
