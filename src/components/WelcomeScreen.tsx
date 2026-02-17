import { Bot, Brain, Star, Zap } from "lucide-solid"
import type { Component } from "solid-js"
import { For } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"

// Suggested prompts to guide new users on their first interaction
const SUGGESTED_PROMPTS = [
  {
    icon: Star,
    label: "Introduce yourself",
    prompt: "Hey Ditto! Tell me a little about yourself and what you can do.",
  },
  {
    icon: Brain,
    label: "Set a goal",
    prompt: "Help me set a goal I want to accomplish this week.",
  },
  {
    icon: Zap,
    label: "Quick task",
    prompt: "Help me brainstorm ideas for something I'm working on.",
  },
  {
    icon: Bot,
    label: "Personalize Ditto",
    prompt:
      "I'd like to tell you a bit about myself so you can get to know me.",
  },
] as const

const WelcomeScreen: Component = () => {
  const compose = useComposeContext()

  const handlePromptClick = (prompt: string) => {
    compose.setMessage(prompt)
    compose.handleSubmit()
  }

  return (
    <div class="empty-chat-message flex-1">
      <div class="welcome-ditto-logo" aria-hidden="true">
        <Bot class="h-14 w-14 text-primary opacity-80" />
      </div>
      <h2 class="welcome-title">Hey, I'm Ditto</h2>
      <p class="welcome-subtitle">
        Your AI assistant that gets to know you over time.
        <br />
        Start a conversation or try one of these:
      </p>
      <div class="welcome-prompts">
        <For each={SUGGESTED_PROMPTS}>
          {(item) => (
            <button
              class="welcome-prompt-chip"
              onClick={() => handlePromptClick(item.prompt)}
              type="button"
            >
              <item.icon class="h-4 w-4 shrink-0 text-primary" />
              <span>{item.label}</span>
            </button>
          )}
        </For>
      </div>
    </div>
  )
}

export default WelcomeScreen
