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

/**
 * Ditto's own empty chat, for an account with no apps connected yet. Setup is
 * not a separate screen any more: the main agent carries it. One starter asks
 * Ditto which apps to connect and to show connect buttons, which Ditto answers
 * with its in-chat connection tiles (`present_connector_panel`, one-tap OAuth;
 * behind the `chat_app_discovery` flag) or, without them, by pointing at
 * Settings › Apps. The account's first everyday starter stays so the row is
 * not all setup.
 * The "Connect apps" chip beside them opens Settings › Apps directly.
 */
export function connectAppsStarters(
  everyday: readonly WelcomeSuggestion[],
  t: TranslateFn
): WelcomeSuggestion[] {
  return [
    {
      label: t(msg("Which apps should I connect?")),
      prompt: t(
        msg(
          "Help me get set up. Which of my apps should I connect to you first (Slack, Google Messages, Gmail, Calendar or something else), and what will you be able to do with each one? Show me connect buttons for the ones you suggest."
        )
      ),
    },
    ...everyday.slice(0, 1),
  ]
}

const connectURL = (slug: string, source: "ditto" | "composio") =>
  `/connections/apps?connect=${encodeURIComponent(slug)}&connectSource=${source}`

/**
 * The apps chat-first onboarding offers in Ditto's greeting. Gmail, Calendar
 * and Slack connect in one tap (Composio); the chat apps (WhatsApp, Google
 * Messages, Telegram) open their Ditto connector in Settings › Apps. Each tile
 * reads its live status, so one that is already connected shows as a
 * receipt. WhatsApp is only offered where its connector flag is on; see
 * `chatOnboardingApps`.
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
    source: "composio",
    connectionStatus: "available",
    connectUrl: connectURL("slack", "composio"),
  },
  {
    slug: "whatsapp",
    name: "WhatsApp",
    source: "ditto",
    connectionStatus: "available",
    connectUrl: connectURL("whatsapp", "ditto"),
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

/** The onboarding tiles this account can use: WhatsApp needs its flag. */
export function chatOnboardingApps(options: {
  whatsapp: boolean
}): ChatAppDiscoveryApp[] {
  return options.whatsapp
    ? CHAT_ONBOARDING_APPS
    : CHAT_ONBOARDING_APPS.filter((app) => app.slug !== "whatsapp")
}
