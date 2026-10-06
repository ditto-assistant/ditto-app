import { useAskDitto } from "@/components/recipes/NextSteps"

/**
 * Starts a guide (a workflow that runs as a conversation) from outside a
 * chat: opens the chat with the request to start it filled in, for the person
 * to send. A guide has no run to start; the conversation is the run.
 */
export function useStartGuide(): (name: string) => void {
  const ask = useAskDitto({ inChat: false })
  return (name) => ask(startGuidePrompt(name))
}

/** What is sent to start a guide by name. Not translated: Ditto reads it. */
export const startGuidePrompt = (name: string): string =>
  `Start my guide "${name.trim()}".`
