import type { QueryClient } from "@tanstack/solid-query"
import type { HomeLink, HomeLinks } from "@/api/homeLinks"

/** How long Home keeps refetching while any preview is still pending. */
export const PREVIEW_POLL_BUDGET_MS = 24_000
export const PREVIEW_POLL_INTERVAL_MS = 6_000

/**
 * The refetch policy for pending previews: poll every 6 s while any link has
 * a pending preview, for at most PREVIEW_POLL_BUDGET_MS from when pending
 * was first seen. Measured in time, so cache writes that are not fetches
 * (an optimistic hide or open) cannot use up the budget. Resets once no
 * preview is pending, and per scope: a hook that stays mounted while its
 * graph changes gives the new graph a budget of its own.
 */
export function createPreviewPoll(now: () => number = Date.now) {
  let pendingSince: number | undefined
  let lastScope: string | undefined
  return (data: HomeLinks | undefined, scope = ""): number | false => {
    if (scope !== lastScope) {
      lastScope = scope
      pendingSince = undefined
    }
    const pending = [...(data?.recent ?? []), ...(data?.missed ?? [])].some(
      (link) => link.previewPending
    )
    if (!pending) {
      pendingSince = undefined
      return false
    }
    pendingSince ??= now()
    return now() - pendingSince < PREVIEW_POLL_BUDGET_MS
      ? PREVIEW_POLL_INTERVAL_MS
      : false
  }
}

/**
 * Open/hide writes in flight, per graph, shared by every mounted observer of
 * that graph's links query. While any is in flight no observer polls, so no
 * poll can restore the pre-write state before the reconciling refetch.
 */
export function createLinkWriteTracker() {
  const counts = new Map<string, number>()
  return {
    begin(scope: string) {
      counts.set(scope, (counts.get(scope) ?? 0) + 1)
    },
    end(scope: string) {
      const next = (counts.get(scope) ?? 0) - 1
      if (next > 0) counts.set(scope, next)
      else counts.delete(scope)
    },
    active(scope: string) {
      return (counts.get(scope) ?? 0) > 0
    },
  }
}

export const linkWrites = createLinkWriteTracker()

type LinkCache = Pick<
  QueryClient,
  "cancelQueries" | "setQueriesData" | "invalidateQueries"
>

/**
 * Records one open or hide against the Home links cache. The optimistic
 * update is applied before the write and applied again once it settles, so a
 * fetch that slipped in while the write was in flight cannot leave the
 * pre-write state cached; only then does the invalidation fetch the server's
 * answer, which also reconciles a failed write. Every automatic refetch of
 * the query is paused while `tracker` reports the scope busy.
 */
export function recordLinkWrite(
  cache: LinkCache,
  tracker: ReturnType<typeof createLinkWriteTracker>,
  key: readonly unknown[],
  scope: string,
  update: (data: HomeLinks) => HomeLinks,
  write: () => Promise<unknown>
): Promise<unknown> {
  const apply = () =>
    cache.setQueriesData<HomeLinks>({ queryKey: key }, (old) =>
      old ? update(old) : old
    )
  tracker.begin(scope)
  return cache
    .cancelQueries({ queryKey: key })
    .then(() => {
      apply()
      return write()
    })
    .finally(() => {
      apply()
      tracker.end(scope)
      void cache.invalidateQueries({ queryKey: key })
    })
}

/** Recent then missed, each link once (a duplicate source id fails a Home snapshot). */
export function uniqueHomeLinks(data: HomeLinks | undefined): HomeLink[] {
  const seen = new Set<string>()
  return [...(data?.recent ?? []), ...(data?.missed ?? [])].filter((link) => {
    if (seen.has(link.id)) return false
    seen.add(link.id)
    return true
  })
}

/** Cache state after opening a link: it leaves "missed" and is no longer unread. */
export function withLinkOpened(data: HomeLinks, id: string): HomeLinks {
  return {
    ...data,
    recent: data.recent.map((link) =>
      link.id === id ? { ...link, unread: false } : link
    ),
    missed: data.missed.filter((link) => link.id !== id),
  }
}

/** Cache state after hiding a link: gone from both lists. */
export function withLinkDismissed(data: HomeLinks, id: string): HomeLinks {
  return {
    ...data,
    recent: data.recent.filter((link) => link.id !== id),
    missed: data.missed.filter((link) => link.id !== id),
  }
}

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined

/**
 * Truncate by user-perceived character, so a flag, a ZWJ emoji sequence or
 * a surrogate pair is never split. Falls back to code points where
 * Intl.Segmenter is unavailable, which still never splits a surrogate pair.
 */
export function truncate(text: string, max: number): string {
  if (!graphemes) return Array.from(text).slice(0, max).join("")
  let out = ""
  let count = 0
  for (const { segment } of graphemes.segment(text)) {
    if (count === max) break
    out += segment
    count += 1
  }
  return out
}

/** Display name for a provider key from the backend's linkindex.Classify. */
const providerNames: Record<string, string> = {
  github: "GitHub",
  jira: "Jira",
  confluence: "Confluence",
  linear: "Linear",
  figma: "Figma",
  youtube: "YouTube",
  x: "X",
  google_docs: "Google Docs",
  google_drive: "Google Drive",
  notion: "Notion",
  loom: "Loom",
  telegram: "Telegram",
  slack: "Slack",
  discord: "Discord",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  reddit: "Reddit",
  spotify: "Spotify",
  arxiv: "arXiv",
  typefully: "Typefully",
  descript: "Descript",
  ditto: "Ditto",
}

/** Connected-chat and memory source keys, as the backend records them. */
const sourceNames: Record<string, string> = {
  telegram: "Telegram",
  slack: "Slack",
  whatsapp: "WhatsApp",
  groupme: "GroupMe",
  discord: "Discord",
  chat: "chat",
  mcp: "MCP",
  code: "code",
  connector: "a connected app",
  inference: "Ditto Router",
}

export function homeLinkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function homeLinkProviderName(link: HomeLink): string {
  return providerNames[link.provider] ?? homeLinkHost(link.url)
}

export function homeLinkSourceName(source: string): string {
  return sourceNames[source] ?? source
}

/** Best title: fetched preview, then the URL-derived ref, then host + path. */
export function homeLinkTitle(link: HomeLink): string {
  const title = link.preview?.title?.trim()
  if (title) return title
  if (link.ref) return link.ref
  try {
    const u = new URL(link.url)
    const path = decodeURIComponent(u.pathname).replace(/\/$/, "")
    return truncate(`${u.hostname.replace(/^www\./, "")}${path}`, 90)
  } catch {
    return truncate(link.url, 90)
  }
}

/** The ref is worth a second line only when the title does not already say it. */
export function homeLinkRefLine(link: HomeLink): string {
  const title = homeLinkTitle(link)
  return link.ref && link.ref !== title ? link.ref : ""
}

/** Only https images from the preview; anything else is dropped. */
export function homeLinkImage(link: HomeLink): string | undefined {
  const image = link.preview?.image
  return image?.startsWith("https://") ? image : undefined
}

/** Only http(s) links are ever rendered as anchors. */
export function homeLinkHref(link: HomeLink): string | undefined {
  return /^https?:\/\//i.test(link.url) ? link.url : undefined
}
