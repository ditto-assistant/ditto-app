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
    label: "Plan my next step",
    prompt: "Help me choose one meaningful next step and make a short plan.",
  },
  {
    label: "Turn ideas into action",
    prompt: "Help me turn what's on my mind into a clear, actionable outline.",
  },
  {
    label: "Explore a useful idea",
    prompt:
      "Ask me a few focused questions, then help me develop the most useful idea.",
  },
]
