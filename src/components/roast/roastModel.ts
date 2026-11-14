import { createSignal } from "solid-js"
import type { RoastIntensity } from "@/api/roast"
import { msg } from "@/i18n"

/** The intensity a Home chip chose before opening the surface. */
// ownedWrite: the surface consumes it during setup.
export const [roastPreset, setRoastPreset] =
  createSignal<RoastIntensity | null>(null, { ownedWrite: true })

export const INTENSITY_COPY: Record<
  RoastIntensity,
  { label: string; hint: string }
> = {
  gentle: {
    label: msg("Gentle"),
    hint: msg("Teasing a friend says to your face"),
  },
  spicy: {
    label: msg("Spicy"),
    hint: msg("A comedy roast with your name on it"),
  },
  unhinged: {
    label: msg("Unhinged"),
    hint: msg("Absurd, escalating, still affectionate"),
  },
}

export type SourceKind =
  | "chat"
  | "telegram"
  | "slack"
  | "discord"
  | "whatsapp"
  | "imessage"
  | "email"
  | "agent"
  | "document"

const SOURCE_NAMES: Record<SourceKind, string> = {
  chat: msg("Ditto chat"),
  telegram: "Telegram",
  slack: "Slack",
  discord: "Discord",
  whatsapp: "WhatsApp",
  imessage: "iMessage",
  email: msg("Email"),
  agent: msg("Coding agent"),
  document: msg("Document"),
}

export const sourceKind = (raw: string): SourceKind =>
  raw in SOURCE_NAMES ? (raw as SourceKind) : "chat"

/** A msg()-marked source name; translate at render time. */
export const sourceName = (raw: string) => SOURCE_NAMES[sourceKind(raw)]

/** Delay before jab `index` lands, in ms. The last jab lands by ~5 s. */
export const jabDelay = (index: number) => 250 + index * 760

export function receiptDate(iso: string, locale?: string) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(locale, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
}
