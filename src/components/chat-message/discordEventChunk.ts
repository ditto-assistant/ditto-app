import { type TranslateFn } from "@/i18n"
import {
  discordEventMentionsSubnet,
  type DiscordEventOutcome,
  parseDiscordEventSource,
  parseDiscordWebhookEvent,
} from "@/lib/discordWebhookEvent"
import { getMemoryText } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"

import {
  discordEventDescription,
  discordEventPreview,
  discordEventTitle,
  discordGroupSource,
} from "./discordWebhookCopy"

/**
 * Everything a Discord gateway event draws with, in one chunk. Import it only
 * through `discordEvents()`: few chats hold such an event.
 */
export { discordEventOutcome } from "@/lib/discordWebhookEvent"
export { default as DiscordWebhookEventView } from "./DiscordWebhookEventView"

/** Reads a turn `isDiscordWebhookTurn` accepted. */
export const readDiscordTurn = (message: Memory) => {
  const { prompt } = getMemoryText(message)
  return {
    prompt,
    source: parseDiscordEventSource(prompt),
    event: parseDiscordWebhookEvent(prompt),
  }
}

/** A turn's row: its label, preview and cues. */
export const discordNote = (
  t: TranslateFn,
  { source, event }: ReturnType<typeof readDiscordTurn>,
  outcome: DiscordEventOutcome
) => ({
  label: discordEventTitle(t, source),
  preview: discordEventPreview(t, event),
  description: discordEventDescription(t, event),
  mentioned: !!event && discordEventMentionsSubnet(event),
  replied: outcome === "replied",
})

export const discordTurnSource = (message: Memory) =>
  discordGroupSource(parseDiscordEventSource(getMemoryText(message).prompt))
