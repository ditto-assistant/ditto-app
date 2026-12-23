import { z } from "zod"
import type { Accessor } from "solid-js"
import { ComposioAppSchema } from "@/api/composio"
import { useDittoQuery } from "@/lib/useDittoQuery"

import { APP_RECOMMENDATIONS_QUERY_KEY } from "@/lib/appRecommendationKeys"
export const AppRecommendationsSchema = z.object({
  apps: z.array(ComposioAppSchema),
  basis: z.enum(["personalized", "popular"]),
})

/** Account ID is appended by useDittoQuery; no previous-account placeholder.
 * Fetch only after the person chooses Suggested, never from other catalogs. */
export function useAppRecommendations(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: [APP_RECOMMENDATIONS_QUERY_KEY],
    url: (uid) =>
      `/api/v2/users/${encodeURIComponent(uid)}/composio/recommendations`,
    schema: AppRecommendationsSchema,
    enabled,
    staleTime: 60_000,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
}
