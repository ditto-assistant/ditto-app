import type { ChatAgent } from "@/api/chatAgents"
import type { WelcomeSuggestion } from "@/api/welcomeSuggestions"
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
