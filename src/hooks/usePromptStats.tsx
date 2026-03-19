import { useDittoQuery } from "@/lib/useDittoQuery"
import { PromptStatsSchema } from "@/api/v4/promptStats"

/**
 * Fetches median prompt token counts for cost-per-prompt estimation.
 * Returns personal median for power users, global median for new users.
 */
export function usePromptStats() {
  return useDittoQuery({
    queryKey: "promptStats",
    url: (userId) => `/api/v4/users/${userId}/prompt-stats`,
    schema: PromptStatsSchema,
    staleTime: 30 * 60 * 1000,
    fallback: {
      medianInputTokens: 0,
      medianOutputTokens: 0,
      source: "global" as const,
    },
  })
}
