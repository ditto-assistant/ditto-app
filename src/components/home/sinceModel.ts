import type {
  HomeSinceBullet,
  HomeSinceDigest,
  HomeSinceGroup,
  HomeSinceItem,
} from "@/api/homeSince"

/** Group order on the card: what needs the person comes first. */
export const SINCE_GROUP_ORDER: HomeSinceGroup[] = [
  "waiting",
  "decided",
  "new",
  "done",
]

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

const DAY = 86_400_000

/**
 * The window's start in words, the way a person would say it: "9:12 AM
 * today", "yesterday, 6:40 PM", "Tuesday 6:40 PM", or a date past a week.
 * The kind tells the caller which sentence to wrap it in.
 */
export function sinceLabel(
  sinceISO: string,
  now: Date = new Date(),
  locale?: string
): { kind: "today" | "yesterday" | "weekday" | "date"; text: string } {
  const since = new Date(sinceISO)
  const time = since.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  })
  const days = Math.round((startOfDay(now) - startOfDay(since)) / DAY)
  if (days <= 0) return { kind: "today", text: time }
  if (days === 1) return { kind: "yesterday", text: time }
  if (days < 7) {
    const weekday = since.toLocaleDateString(locale, { weekday: "long" })
    return { kind: "weekday", text: `${weekday} ${time}` }
  }
  return {
    kind: "date",
    text: since.toLocaleDateString(locale, { month: "short", day: "numeric" }),
  }
}

/** A compact age for a source chip: "now", "12m", "3h", "2d". */
export function shortAge(atISO: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(atISO).getTime()
  if (!Number.isFinite(ms) || ms < 60_000) return "now"
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** Bullets under their headings, in card order, empty groups left out. */
export function groupBullets(
  bullets: HomeSinceBullet[]
): { group: HomeSinceGroup; bullets: HomeSinceBullet[] }[] {
  return SINCE_GROUP_ORDER.map((group) => ({
    group,
    bullets: bullets.filter((bullet) => (bullet.group ?? "new") === group),
  })).filter((entry) => entry.bullets.length > 0)
}

/** The cited items of one bullet that the digest actually carries. */
export function bulletSources(
  bullet: HomeSinceBullet,
  digest: HomeSinceDigest
): HomeSinceItem[] {
  const byID = new Map(digest.items.map((item) => [item.id, item]))
  return bullet.sources.flatMap((id) => {
    const item = byID.get(id)
    return item ? [item] : []
  })
}

/** Whether there is anything to catch up on. */
export const hasNews = (digest: HomeSinceDigest | undefined) =>
  !!digest && digest.bullets.length > 0

/** Display name for a connector provider or agent harness. */
export function sourceName(item: HomeSinceItem): string {
  const provider = item.provider?.trim()
  if (item.kind === "memory") return provider ? capitalize(provider) : "Memory"
  if (item.kind === "task") {
    if (!provider || provider === "ditto" || provider === "ditto-code")
      return "Ditto"
    return capitalize(provider)
  }
  return provider ? capitalize(provider) : "Chat"
}

const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1)
