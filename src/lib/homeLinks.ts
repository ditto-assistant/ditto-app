import type { HomeLink } from "@/api/homeLinks"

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
    return `${u.hostname.replace(/^www\./, "")}${path}`.slice(0, 90)
  } catch {
    return link.url.slice(0, 90)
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
