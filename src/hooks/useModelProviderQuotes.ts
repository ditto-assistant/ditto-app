import { keepPreviousData, useQuery } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import {
  fetchModelProviderQuotes,
  type ModelProviderQuote,
} from "@/api/modelPolicy"
import { useAuth } from "@/hooks/useAuth"

const EMPTY_QUOTES: ModelProviderQuote[] = []

export function useModelProviderQuotes(slugs: Accessor<readonly string[]>) {
  const { user } = useAuth()
  const normalized = createMemo(() =>
    Array.from(
      new Set(
        slugs()
          .map((slug) => slug.trim())
          .filter(Boolean)
      )
    )
      .sort()
      .slice(0, 120)
  )
  const query = useQuery(() => ({
    queryKey: [
      "model-provider-quotes",
      user()?.uid ?? "",
      normalized().join(","),
    ],
    queryFn: () => fetchModelProviderQuotes(normalized()),
    enabled: !!user()?.uid && normalized().length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: 1,
  }))
  return {
    quotesFor: (slug: string) => query.data?.models[slug] ?? EMPTY_QUOTES,
    isPending: () => query.isPending,
  }
}
