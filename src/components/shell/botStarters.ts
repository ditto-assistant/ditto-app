import type { ChatAgent } from "@/api/chatAgents"
import type { WelcomeSuggestion } from "@/api/welcomeSuggestions"
import type { ChatAppDiscoveryApp } from "@/components/chat-message/ChatAppConnectionsCard"
import { msg, type TranslateFn } from "@/i18n"

/**
 * Starters for a bot's own empty chat. Main Ditto's starters come from the
 * user's memories ("Prioritize a project decision"), which read as wrong in a
 * Research or Ops bot. Each of these is about this bot: what it can do, a
 * concrete first task drawn from its own description, and — once it has
 * history — picking up where you left off. Nothing is sent until you submit.
 */
export function botStarters(
  bot: ChatAgent,
  t: TranslateFn
): WelcomeSuggestion[] {
  const description =
    typeof bot.metadata.description === "string"
      ? bot.metadata.description.trim().replace(/\.$/, "")
      : ""
  const starters: WelcomeSuggestion[] = [
    {
      label: t(msg("What can you do?")),
      prompt: t(
        msg(
          "What can you help me with? Give me three concrete examples of tasks you're good at."
        )
      ),
    },
  ]
  if (description) {
    starters.push({
      label: t(msg("Try a first task")),
      prompt: t(
        msg(
          "You're set up to: {{description}}. Suggest a small first task we could do together right now, then ask me for anything you need."
        ),
        { description }
      ),
    })
  }
  starters.push(
    bot.threadCount > 1
      ? {
          label: t(msg("Pick up where we left off")),
          prompt: t(
            msg(
              "Summarize where we left off in our recent chats and what's next."
            )
          ),
        }
      : {
          label: t(msg("Set it up for me")),
          prompt: t(
            msg(
              "Ask me a few quick questions so you can tailor how you help me."
            )
          ),
        }
  )
  return starters
}

/** A starter chip; `detail` is a one-line note of what the task gives back. */
export type StarterChip = WelcomeSuggestion & { detail?: string }

/**
 * One useful first task with all context supplied in the prompt. The label
 * names the task itself so a newcomer can tell what pressing it does; the
 * detail says what comes back and that no apps are involved.
 */
export function noAppsStarters(t: TranslateFn): StarterChip[] {
  return [
    {
      label: t(msg("Plan tomorrow morning")),
      detail: t(msg("A simple schedule and three priorities, no apps needed")),
      prompt: t(
        msg(
          "Help me plan tomorrow morning from 9 to 12. I need to finish one important task, catch up on small jobs and take a break. Give me a simple schedule and three priorities I can adapt. Use only what I've told you here; no connected apps are needed."
        )
      ),
    },
  ]
}

const connectURL = (slug: string, source: "ditto" | "composio") =>
  `/connections/apps?connect=${encodeURIComponent(slug)}&connectSource=${source}`

/**
 * The apps chat-first onboarding offers in Ditto's greeting. Gmail and Calendar
 * connect in one tap (Composio); Slack, Google Messages and Telegram open
 * their Ditto connector in Settings › Apps.
 */
export const CHAT_ONBOARDING_APPS: ChatAppDiscoveryApp[] = [
  {
    slug: "gmail",
    name: "Gmail",
    source: "composio",
    connectionStatus: "available",
    connectUrl: connectURL("gmail", "composio"),
  },
  {
    slug: "googlecalendar",
    name: "Google Calendar",
    source: "composio",
    connectionStatus: "available",
    connectUrl: connectURL("googlecalendar", "composio"),
  },
  {
    slug: "slack",
    name: "Slack",
    source: "ditto",
    connectionStatus: "available",
    connectUrl: connectURL("slack", "ditto"),
  },
  {
    slug: "googlemessages",
    name: "Google Messages",
    source: "ditto",
    connectionStatus: "available",
    connectUrl: connectURL("googlemessages", "ditto"),
  },
  {
    slug: "telegram",
    name: "Telegram",
    source: "ditto",
    connectionStatus: "available",
    connectUrl: connectURL("telegram", "ditto"),
  },
]
