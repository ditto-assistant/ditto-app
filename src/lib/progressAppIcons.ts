import githubIcon from "@lobehub/icons-static-svg/icons/github.svg?raw"
import googleIcon from "@lobehub/icons-static-svg/icons/google.svg?raw"
import notionIcon from "@lobehub/icons-static-svg/icons/notion.svg?raw"
import perplexityIcon from "@lobehub/icons-static-svg/icons/perplexity-color.svg?raw"
import gmailIcon from "@/components/apps/google-icons/gmail.svg?raw"
import googleCalendarIcon from "@/components/apps/google-icons/google-calendar.svg?raw"
import googleDocsIcon from "@/components/apps/google-icons/google-docs.svg?raw"
import googleDriveIcon from "@/components/apps/google-icons/google-drive.svg?raw"
import googleSheetsIcon from "@/components/apps/google-icons/google-sheets.svg?raw"
import discordIcon from "@/components/connectors/brand-icons/discord.svg?raw"
import googleMessagesIcon from "@/components/connectors/brand-icons/googlemessages.svg?raw"
import messengerIcon from "@/components/connectors/brand-icons/messenger.svg?raw"
import signalIcon from "@/components/connectors/brand-icons/signal.svg?raw"
import slackIcon from "@/components/connectors/brand-icons/slack.svg?raw"
import telegramIcon from "@/components/connectors/brand-icons/telegram.svg?raw"
import whatsappIcon from "@/components/connectors/brand-icons/whatsapp.svg?raw"
import { presentationalSvg } from "@/components/connectors/ConnectorLogo"
import {
  brandedConnectorForKey,
  brandedConnectorLogoURL,
} from "@/lib/brandedConnectors"

export interface ResolvedProgressIcon {
  slug: string
  label: string
  svg?: string
  imageUrl?: string
}

const linkedinSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect width="24" height="24" rx="4" fill="#0A66C2"/><path fill="#fff" d="M7.2 9.35H4.25V19H7.2V9.35ZM5.72 4.5a1.72 1.72 0 1 0 0 3.44 1.72 1.72 0 0 0 0-3.44ZM19.75 13.47c0-2.9-1.55-4.25-3.62-4.25a3.12 3.12 0 0 0-2.83 1.56V9.35h-2.95V19h2.95v-4.78c0-1.26.24-2.48 1.8-2.48 1.54 0 1.56 1.44 1.56 2.56V19h2.95l.14-5.53Z"/></svg>`
const computerSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`
const memorySvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#5ce1e6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="#5ce1e6" stroke="none"/></svg>`
const webSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`
const filesSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`
const imageSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`
const workflowSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M6.5 10v4a2 2 0 0 0 2 2H14"/></svg>`
const musicSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`
const genericAppSvg = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`

const BUNDLED_SVGS: Record<string, { label: string; svg: string }> = {
  gmail: { label: "Gmail", svg: presentationalSvg(gmailIcon) },
  googledrive: {
    label: "Google Drive",
    svg: presentationalSvg(googleDriveIcon),
  },
  googledocs: { label: "Google Docs", svg: presentationalSvg(googleDocsIcon) },
  googlesheets: {
    label: "Google Sheets",
    svg: presentationalSvg(googleSheetsIcon),
  },
  googlecalendar: {
    label: "Google Calendar",
    svg: presentationalSvg(googleCalendarIcon),
  },
  google: { label: "Google", svg: presentationalSvg(googleIcon) },
  slack: { label: "Slack", svg: presentationalSvg(slackIcon) },
  discord: { label: "Discord", svg: presentationalSvg(discordIcon) },
  telegram: { label: "Telegram", svg: presentationalSvg(telegramIcon) },
  whatsapp: { label: "WhatsApp", svg: presentationalSvg(whatsappIcon) },
  signal: { label: "Signal", svg: presentationalSvg(signalIcon) },
  messenger: { label: "Messenger", svg: presentationalSvg(messengerIcon) },
  googlemessages: {
    label: "Google Messages",
    svg: presentationalSvg(googleMessagesIcon),
  },
  github: { label: "GitHub", svg: presentationalSvg(githubIcon) },
  notion: { label: "Notion", svg: presentationalSvg(notionIcon) },
  linkedin: { label: "LinkedIn", svg: linkedinSvg },
  perplexityai: { label: "Perplexity", svg: presentationalSvg(perplexityIcon) },
  computer: { label: "Desktop", svg: computerSvg },
  browser: { label: "Browser", svg: computerSvg },
  memory: { label: "Memory", svg: memorySvg },
  web: { label: "Web", svg: webSvg },
  files: { label: "Files", svg: filesSvg },
  image: { label: "Images", svg: imageSvg },
  workflow: { label: "Workflows", svg: workflowSvg },
  music: { label: "Music", svg: musicSvg },
}

const BUNDLED_IMAGES: Record<string, { label: string; imageUrl: string }> = {
  groupme: { label: "GroupMe", imageUrl: "/assets/integrations/groupme.png" },
  highlevel: {
    label: "HighLevel",
    imageUrl: "/assets/integrations/highlevel-mark.svg",
  },
  teamsnap: {
    label: "TeamSnap",
    imageUrl: "/assets/integrations/teamsnap-icon.png",
  },
}

const SLUG_ALIASES: Record<string, string> = {
  "google-drive": "googledrive",
  google_drive: "googledrive",
  "google-docs": "googledocs",
  google_docs: "googledocs",
  "google-sheets": "googlesheets",
  google_sheets: "googlesheets",
  "google-calendar": "googlecalendar",
  google_calendar: "googlecalendar",
  "google-messages": "googlemessages",
  google_messages: "googlemessages",
  "mcp-highlevel": "highlevel",
  desktop: "computer",
}

// Module-level caches so rolling updates reuse resolved icon descriptors with
// zero re-parsing or remounting. `resolvedCache` holds static bundled icons;
// `dynamicDescriptorCache` holds at most one descriptor per slug (keyed by
// slug with value fingerprint) so catalog/branded refreshes replace stale
// entries in place without unbounded growth.
const MAX_DYNAMIC_ICON_CACHE = 256
const resolvedCache = new Map<string, ResolvedProgressIcon>()
const dynamicDescriptorCache = new Map<
  string,
  { fingerprint: string; entry: ResolvedProgressIcon }
>()

function cacheDynamicDescriptor(
  slug: string,
  fingerprint: string,
  build: () => ResolvedProgressIcon
): ResolvedProgressIcon {
  const existing = dynamicDescriptorCache.get(slug)
  if (existing && existing.fingerprint === fingerprint) {
    return existing.entry
  }
  const entry = build()
  if (!existing && dynamicDescriptorCache.size >= MAX_DYNAMIC_ICON_CACHE) {
    const oldest = dynamicDescriptorCache.keys().next().value
    if (oldest !== undefined) dynamicDescriptorCache.delete(oldest)
  }
  dynamicDescriptorCache.set(slug, { fingerprint, entry })
  return entry
}

export function normalizeProgressAppSlug(raw: string): string {
  const lower = raw.trim().toLowerCase()
  return SLUG_ALIASES[lower] ?? lower
}

function normalizeSlug(raw: string): string {
  return normalizeProgressAppSlug(raw)
}

function humanizeSlug(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

/**
 * Resolve a canonical progress icon slug into a cached inline SVG or image URL.
 * Optional `catalogLogoLookup` checks already-cached Composio catalog entries
 * (zero extra network calls).
 */
export function resolveProgressAppIcon(
  rawSlug: string,
  catalogLogoLookup?: (
    slug: string
  ) => { name?: string; logo?: string } | undefined
): ResolvedProgressIcon {
  const slug = normalizeSlug(rawSlug)

  const bundledSvg = Object.hasOwn(BUNDLED_SVGS, slug)
    ? BUNDLED_SVGS[slug]
    : undefined
  if (bundledSvg) {
    const cached = resolvedCache.get(slug)
    if (cached) return cached
    const entry: ResolvedProgressIcon = {
      slug,
      label: bundledSvg.label,
      svg: bundledSvg.svg,
    }
    resolvedCache.set(slug, entry)
    return entry
  }

  const bundledImg = Object.hasOwn(BUNDLED_IMAGES, slug)
    ? BUNDLED_IMAGES[slug]
    : undefined
  if (bundledImg) {
    const cached = resolvedCache.get(slug)
    if (cached) return cached
    const entry: ResolvedProgressIcon = {
      slug,
      label: bundledImg.label,
      imageUrl: bundledImg.imageUrl,
      svg: genericAppSvg,
    }
    resolvedCache.set(slug, entry)
    return entry
  }

  const branded = brandedConnectorForKey(slug)
  const brandedUrl = brandedConnectorLogoURL(branded)
  if (branded && brandedUrl) {
    return cacheDynamicDescriptor(
      slug,
      `branded\0${branded.name}\0${brandedUrl}`,
      () => ({
        slug,
        label: branded.name,
        imageUrl: brandedUrl,
        svg: genericAppSvg,
      })
    )
  }

  const catalog = catalogLogoLookup?.(slug)
  if (catalog?.logo) {
    const label = catalog.name || humanizeSlug(slug)
    return cacheDynamicDescriptor(
      slug,
      `catalog\0${label}\0${catalog.logo}`,
      () => ({
        slug,
        label,
        imageUrl: catalog.logo,
        svg: genericAppSvg,
      })
    )
  }

  // Fallback glyph: preserve any catalog display name and reuse stable object
  // identity while still checking catalogLogoLookup on future calls.
  const fallbackLabel = catalog?.name || humanizeSlug(slug) || "App"
  return cacheDynamicDescriptor(slug, `fallback\0${fallbackLabel}`, () => ({
    slug,
    label: fallbackLabel,
    svg: genericAppSvg,
  }))
}

/** Test helper to reset module-level icon cache. */
export function clearProgressAppIconCache(): void {
  resolvedCache.clear()
  dynamicDescriptorCache.clear()
}
