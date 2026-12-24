import { msg, type TranslateFn } from "@/i18n"
import {
  discordEventAuthors,
  discordEventMentionsSubnet,
  type DiscordEventOutcome,
  type DiscordEventSource,
  discordMessageText,
  discordPreviewMessage,
  type DiscordWebhookEvent,
} from "@/lib/discordWebhookEvent"

/** The wording of a Discord gateway event, shared by its row and its view. */

const MAX_NAMED_AUTHORS = 2

/** "SN118 #118": where a subnet event came from. "" when unknown. */
export const discordChannelLabel = (
  source: DiscordEventSource | null
): string =>
  source?.kind === "subnet_webhook"
    ? [
        source.netuid === undefined ? "" : `SN${source.netuid}`,
        source.channelName ?? "",
      ]
        .filter(Boolean)
        .join(" ")
    : ""

export const discordEventTitle = (
  t: TranslateFn,
  source: DiscordEventSource | null
): string => {
  if (source?.kind === "community_watch")
    return source.watchLabel
      ? t(msg("Discord watch · {{label}}"), { label: source.watchLabel })
      : t(msg("Discord watch"))
  const channel = discordChannelLabel(source)
  return channel ? `Discord · ${channel}` : "Discord"
}

/** Where an event came from, for a group of them: its channel or watch. */
export const discordGroupSource = (source: DiscordEventSource | null): string =>
  discordChannelLabel(source) || source?.watchLabel || ""

const messageCount = (t: TranslateFn, count: number) =>
  count === 1 ? t(msg("1 message")) : t(msg("{{count}} messages"), { count })

/** One line of what was said, never the prompt around it. */
export const discordEventPreview = (
  t: TranslateFn,
  event: DiscordWebhookEvent | null
): string => {
  if (!event) return ""
  const quoted = discordPreviewMessage(event)
  if (!quoted) return messageCount(t, event.totalCount)
  const text = discordMessageText(quoted)
  if (event.totalCount === 1)
    return text ? `${quoted.author}: ${text}` : quoted.author
  const authors = discordEventAuthors(event)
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
  event: DiscordWebhookEvent | null
): string => {
  if (!event) return t(msg("Delivered by the Bittensor Discord gateway."))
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
    discordEventMentionsSubnet(event) &&
      (event.mentionRole
        ? t(msg("Mentioned {{role}}"), { role: event.mentionRole })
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
  source: DiscordEventSource | null,
  outcome: DiscordEventOutcome
): string => {
  if (source?.kind === "community_watch") return ""
  switch (outcome) {
    case "replied":
      return t(msg("Posted to Discord"))
    case "silent":
      return t(msg("No Discord reply sent"))
    case "failed":
      return t(msg("Discord reply failed"))
    default:
      return ""
  }
}
