import { z } from "zod"

export const WelcomeSuggestionSchema = z.object({
  label: z.string().trim().min(1).max(52),
  prompt: z.string().trim().min(1).max(140),
})

export const WelcomeSuggestionsResponseSchema = z.object({
  suggestions: z.array(WelcomeSuggestionSchema).length(3),
})

export type WelcomeSuggestion = z.infer<typeof WelcomeSuggestionSchema>

export const WELCOME_SUGGESTION_FALLBACKS: readonly WelcomeSuggestion[] = [
  {
    label: "Make a clear decision",
    prompt:
      "Help me compare my options, surface the tradeoffs, and recommend the best next decision.",
  },
  {
    label: "Build a short action plan",
    prompt:
      "Help me choose one priority and turn it into three concrete next actions.",
  },
  {
    label: "Pressure-test my thinking",
    prompt:
      "Review what I am working through for gaps and risks, then suggest one useful improvement.",
  },
]
