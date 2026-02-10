import { createEffect, createSignal, on } from "solid-js"
import type { Memory } from "@/api/memories"
import { useAuth } from "./useAuth"

/**
 * Hook to detect first-time users and provide a welcome message
 *
 * This is a temporary client-side solution for issue #681 until the full
 * backend onboarding checklist system is implemented (issues #438-440).
 *
 * When a user has no conversation history, we show a welcoming first message
 * from Ditto to prevent the "empty chat → bounce" problem.
 */
export function useFirstLoginWelcome(hasMessages: () => boolean) {
  const { user } = useAuth()
  const [welcomeMessage, setWelcomeMessage] = createSignal<Memory | null>(null)

  // Generate a welcome message object that looks like a real Memory
  const createWelcomeMessage = (): Memory => {
    const timestamp = new Date().toISOString()
    const firstName = user()?.displayName?.split(" ")[0] || "there"

    return {
      pairID: "welcome-message-temp",
      timestamp,
      user: "", // Empty user message for this special case
      userImages: [],
      userDocuments: [],
      userAudios: [],
      assistant: `Hey ${firstName}! 👋 I'm Ditto, your AI assistant.

I'm here to help you with anything you need - whether that's research, creative projects, coding, planning, or just having a conversation.

To get started, I'd love to get to know you a bit! What should I call you, and what brings you here today?`,
      assistantImages: [],
      model: "claude-sonnet-4-20250514",
      seedMemories: [],
      toolCalls: [],
      toolResults: [],
      reasoning: [],
    }
  }

  // Check if we should show welcome message
  createEffect(
    on(
      [hasMessages, () => user()?.uid],
      ([messages, uid]) => {
        // Only show welcome if:
        // 1. User is logged in
        // 2. No conversation history exists
        // 3. Haven't already shown the welcome
        if (uid && !messages && !welcomeMessage()) {
          setWelcomeMessage(createWelcomeMessage())
        } else if (messages && welcomeMessage()) {
          // Clear welcome message once real messages exist
          setWelcomeMessage(null)
        }
      },
      { defer: true }
    )
  )

  return { welcomeMessage }
}
