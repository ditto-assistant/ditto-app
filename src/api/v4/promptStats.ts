import { z } from "zod"

export const PromptStatsSchema = z.object({
  medianInputTokens: z.number(),
  medianOutputTokens: z.number(),
  source: z.enum(["global", "personal"]),
})
