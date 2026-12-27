import { msg, type TranslateFn } from "@/i18n"
import {
  discordEventMentionsAgent,
  type DiscordEventOutcome,
  discordMessageText,
  discordPreviewMessage,
} from "@/lib/discordEvent"
import type { DiscordEvent } from "@/types/messageContext"

/** The wording of a Discord gateway event, shared by its row and its view. */

const MAX_NAMED_AUTHORS = 2

/** "SN118 #118": the channel a subnet event came from. "" for a watch. */
const channelLabel = (event: DiscordEvent): string =>
  event.kind === "subnet_webhook"
    ? [event.netuid === undefined ? "" : `SN${event.netuid}`, event.channelName]
        .filter(Boolean)
        .join(" ")
    : ""

export const discordEventTitle = (
  t: TranslateFn,
  event: DiscordEvent
): string => {
  if (event.kind === "community_watch")
    return event.watchLabel
      ? t(msg("Discord watch · {{label}}"), { label: event.watchLabel })
      : t(msg("Discord watch"))
  const channel = channelLabel(event)
  return channel ? `Discord · ${channel}` : "Discord"
}

/** Where an event came from, for a group of them: its channel or watch. */
export const discordGroupSource = (event: DiscordEvent): string =>
  channelLabel(event) || event.watchLabel || ""

const messageCount = (t: TranslateFn, count: number) =>
  count === 1 ? t(msg("1 message")) : t(msg("{{count}} messages"), { count })

/** One line of what was said. */
export const discordEventPreview = (
  t: TranslateFn,
  event: DiscordEvent
): string => {
  const quoted = discordPreviewMessage(event)
  if (!quoted) return messageCount(t, event.totalCount)
  const text = discordMessageText(quoted)
  const author = quoted.author.name
  if (event.totalCount === 1) return text ? `${author}: ${text}` : author
  const authors = [
    ...new Set(event.messages.map((message) => message.author.name)),
  ]
  const named = authors.slice(0, MAX_NAMED_AUTHORS).join(", ")
  const more = authors.length - MAX_NAMED_AUTHORS
  const from = t(msg("{{count}} messages from {{authors}}"), {
    count: event.totalCount,
    authors:
      more > 0
        ? t(msg("{{names}} +{{count}}"), { names: named, count: more })
        : named,
  })
  return text ? `${from} — ${text}` : from
}

/** The line under an event's title. */
export const discordEventDescription = (
  t: TranslateFn,
  event: DiscordEvent
): string => {
  if (event.kind === "community_watch")
    return [
      t(msg("Watch alert")),
      event.totalCount === 1
        ? t(msg("1 new message"))
        : t(msg("{{count}} new messages"), { count: event.totalCount }),
    ].join(" · ")
  const count = messageCount(t, event.totalCount)
  return [
    event.channelName
      ? t(msg("{{messages}} in {{channel}}"), {
          messages: count,
          channel: event.channelName,
        })
      : count,
    discordEventMentionsAgent(event) &&
      (event.mentionRole
        ? t(msg("Mentioned {{role}}"), { role: `@${event.mentionRole}` })
        : t(msg("Mentioned your agent"))),
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * What the agent did in Discord, or "" when there is nothing certain to say.
 * A watch turn cannot post, so it never says a reply was or was not sent.
 */
export const discordOutcomeLabel = (
  t: TranslateFn,
  event: DiscordEvent,
  outcome: DiscordEventOutcome
): string => {
  if (event.kind === "community_watch") return ""
  switch (outcome) {
    case "replied":
      return t(msg("Posted to Discord"))
    case "partial":
      return t(msg("Posted to Discord, with an error"))
    case "silent":
      return t(msg("No Discord reply sent"))
    case "failed":
      return t(msg("Discord reply failed"))
    default:
      return ""
  }
}
