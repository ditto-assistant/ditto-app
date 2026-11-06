import type { User } from "firebase/auth"
import { requestDocumentAssistant } from "@/api/documentAssistant"
import {
  buildHomePanelsPrompt,
  HOME_PANELS_SYSTEM_PROMPT,
  type HomeMessage,
  type HomePlan,
  type HomeSource,
  HomeSourcesSchema,
  parseHomePlan,
} from "@/lib/homePanels"

/** Temporary transport reuse: /v1/prompt has no chat tools or source writes. */
export async function requestHomePanels(input: {
  user: User
  sources: HomeSource[]
  previousPlan: HomePlan | null
  messages: HomeMessage[]
  instruction: string
  signal: AbortSignal
}): Promise<HomePlan> {
  // Resolve against the exact snapshot sent, even if a caller updates its array.
  const sources = HomeSourcesSchema.parse(input.sources)
  const prompt = buildHomePanelsPrompt({ ...input, sources })
  const text = await requestDocumentAssistant({
    user: input.user,
    systemPrompt: HOME_PANELS_SYSTEM_PROMPT,
    prompt,
    signal: input.signal,
  })
  input.signal.throwIfAborted()
  return parseHomePlan(text, sources)
}
