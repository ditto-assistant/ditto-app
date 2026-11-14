import type { OwedReply } from "@/api/owedReplies"
import { msg, type TranslateFn } from "@/i18n"
import { owedAge } from "@/lib/owedReplies"

/** "9 days", "3h", "a moment ago": how long someone has been waiting. */
export function ageLabel(t: TranslateFn, sentAt: string, now?: number) {
  const age = owedAge(sentAt, now)
  switch (age.unit) {
    case "now":
      return t(msg("a moment ago"))
    case "hours":
      return t(msg("{{count}}h"), { count: age.count })
    case "days":
      return age.count === 1
        ? t(msg("1 day"))
        : t(msg("{{count}} days"), { count: age.count })
    case "weeks":
      return age.count === 1
        ? t(msg("1 week"))
        : t(msg("{{count}} weeks"), { count: age.count })
  }
}

/** The longer, spoken form used in accessible labels and the card line. */
export function ageAgo(t: TranslateFn, sentAt: string, now?: number) {
  const age = owedAge(sentAt, now)
  switch (age.unit) {
    case "now":
      return t(msg("a moment ago"))
    case "hours":
      return age.count === 1
        ? t(msg("an hour ago"))
        : t(msg("{{count}} hours ago"), { count: age.count })
    case "days":
      return age.count === 1
        ? t(msg("yesterday"))
        : t(msg("{{count}} days ago"), { count: age.count })
    case "weeks":
      return age.count === 1
        ? t(msg("a week ago"))
        : t(msg("{{count}} weeks ago"), { count: age.count })
  }
}

export function kindLabel(t: TranslateFn, item: OwedReply) {
  switch (item.kind) {
    case "question":
      return t(msg("Asked you"))
    case "request":
      return t(msg("Asked you for something"))
    case "commitment":
      return t(msg("You said you would"))
  }
}

export function statusLabel(t: TranslateFn, item: OwedReply) {
  if (item.kind === "commitment") return t(msg("Not done yet"))
  switch (item.status) {
    case "unanswered":
      return t(msg("No reply yet"))
    case "partly_answered":
      return t(msg("Half answered"))
    case "answered_by_other":
      return t(msg("Someone else answered"))
  }
}

export function providerName(provider: string): string {
  switch (provider.toLowerCase()) {
    case "telegram":
      return "Telegram"
    case "slack":
      return "Slack"
    case "discord":
      return "Discord"
    case "whatsapp":
      return "WhatsApp"
    case "googlemessages":
      return "Google Messages"
    case "groupme":
      return "GroupMe"
    default:
      return provider ? provider[0]!.toUpperCase() + provider.slice(1) : ""
  }
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}
