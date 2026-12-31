import githubIcon from "@lobehub/icons-static-svg/icons/github.svg?raw"
import googleIcon from "@lobehub/icons-static-svg/icons/google.svg?raw"
import notionIcon from "@lobehub/icons-static-svg/icons/notion.svg?raw"
import perplexityIcon from "@lobehub/icons-static-svg/icons/perplexity-color.svg?raw"
import discordIcon from "@/components/connectors/brand-icons/discord.svg?raw"
import slackIcon from "@/components/connectors/brand-icons/slack.svg?raw"
import telegramIcon from "@/components/connectors/brand-icons/telegram.svg?raw"
import whatsappIcon from "@/components/connectors/brand-icons/whatsapp.svg?raw"
import xIcon from "@/components/connectors/brand-icons/x.svg?raw"
import { resolveShareURL } from "@/lib/apiBase"
import {
  brandedConnectorForMcpMention,
  brandedConnectorLogoURL,
} from "@/lib/brandedConnectors"
import {
  memoryMentionPattern,
  memoryMentionTokenSource,
} from "@/lib/memoryLinks"
import gmailIcon from "@/components/apps/google-icons/gmail.svg?raw"
import googleCalendarIcon from "@/components/apps/google-icons/google-calendar.svg?raw"
import googleDocsIcon from "@/components/apps/google-icons/google-docs.svg?raw"
import googleDriveIcon from "@/components/apps/google-icons/google-drive.svg?raw"
import googleSheetsIcon from "@/components/apps/google-icons/google-sheets.svg?raw"

export type ContextMentionKind =
  | "app"
  | "mcp_server"
  | "github_repo"
  | "artifact"
  | "memory"
  | "workflow"
  | "agent"
  | "user"
  | "space"

export interface ContextMentionDisplay {
  kind: ContextMentionKind
  id: string
  label: string
  accessibleLabel: string
  iconMarkup: string
  href?: string
}

const linkedinIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect width="24" height="24" rx="3" fill="#0A66C2"/><path fill="#fff" d="M7.2 9.35H4.25V19H7.2V9.35ZM5.72 4.5a1.72 1.72 0 1 0 0 3.44 1.72 1.72 0 0 0 0-3.44ZM19.75 13.47c0-2.9-1.55-4.25-3.62-4.25a3.12 3.12 0 0 0-2.83 1.56V9.35h-2.95V19h2.95v-4.78c0-1.26.24-2.48 1.8-2.48 1.54 0 1.56 1.44 1.56 2.56V19h2.95l.14-5.53Z"/></svg>`

const memoryIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.6 4.6 H17.4 V19.4 L12 14.9 L6.6 19.4 Z"/></svg>`
const genericAppIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/></svg>`
const workflowIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/></svg>`
const serverIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01M6 18h.01"/></svg>`
const agentIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2M20 14h2M15 13v2M9 13v2"/></svg>`
const userIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`
const spaceIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/></svg>`

const logoMarkup = (url: string) =>
  `<img src="${url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" alt="" aria-hidden="true" />`

const appLabels: Record<string, string> = {
  composio: "Composio",
  discord: "Discord",
  gmail: "Gmail",
  github: "GitHub",
  googlecalendar: "Google Calendar",
  "google-calendar": "Google Calendar",
  googledocs: "Google Docs",
  "google-docs": "Google Docs",
  googledrive: "Google Drive",
  "google-drive": "Google Drive",
  googlesheets: "Google Sheets",
  "google-sheets": "Google Sheets",
  googlemeet: "Google Meet",
  googleslides: "Google Slides",
  googletasks: "Google Tasks",
  // Messages sent before each product had its own mention.
  googlesuper: "Google",
  "google-workspace": "Google",
  hubspot: "HubSpot",
  jira: "Jira",
  linkedin: "LinkedIn",
  notion: "Notion",
  outlook: "Outlook",
  perplexityai: "Perplexity AI",
  slack: "Slack",
  supabase: "Supabase",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  // X connected in Ditto Desktop (LOCAL_X_MENTION_ID).
  "x-local": "X",
}

const appIcons: Record<string, string> = {
  discord: discordIcon,
  gmail: gmailIcon,
  github: githubIcon,
  googlecalendar: googleCalendarIcon,
  "google-calendar": googleCalendarIcon,
  googledocs: googleDocsIcon,
  "google-docs": googleDocsIcon,
  googledrive: googleDriveIcon,
  "google-drive": googleDriveIcon,
  googlesheets: googleSheetsIcon,
  "google-sheets": googleSheetsIcon,
  googlemeet: logoMarkup("/google-services/meet.svg"),
  googleslides: logoMarkup("/google-services/slides.svg"),
  googletasks: googleIcon,
  googlesuper: googleIcon,
  "google-workspace": googleIcon,
  linkedin: linkedinIcon,
  notion: notionIcon,
  perplexityai: perplexityIcon,
  slack: slackIcon,
  telegram: telegramIcon,
  whatsapp: whatsappIcon,
  "x-local": xIcon,
}

export const humanizeContextMention = (value: string) =>
  value
    .replace(/-[a-z0-9]{8}$/i, "")
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ")

/**
 * A workflow's name read back from its mention token, for when the workflow
 * itself can't be read (still loading, or deleted). Workflows are named as
 * sentences ("Weekly review, with a few questions"), so only the first word
 * is capitalised: title case made a sent message name a workflow the person
 * never wrote.
 */
export const workflowMentionLabel = (id: string) => {
  const words = id
    .replace(/-[a-z0-9]{8}$/i, "")
    .split(/[._-]+/)
    .filter(Boolean)
    .join(" ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const resolveContextMentionDisplay = (
  kind: ContextMentionKind,
  id: string,
  label?: string
): ContextMentionDisplay => {
  if (kind === "agent") {
    const slugPart = id.includes("--") ? id.slice(0, id.indexOf("--")) : id
    const cleanName = (
      label ||
      humanizeContextMention(slugPart) ||
      "Agent"
    ).replace(/^@/, "")
    return {
      kind,
      id,
      label: `@${cleanName}`,
      accessibleLabel: `Agent: ${cleanName}`,
      iconMarkup: agentIcon,
    }
  }
  if (kind === "user") {
    const slugPart = id.includes("--") ? id.slice(0, id.indexOf("--")) : id
    const cleanHandle = (label || slugPart || "User").replace(/^@/, "")
    const displayLabel = `@${cleanHandle}`
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `Person: ${displayLabel}`,
      iconMarkup: userIcon,
    }
  }
  if (kind === "space") {
    const cleanAlias = (label || id || "Space").replace(/^@/, "")
    const displayLabel = `@${cleanAlias}`
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `Space: ${displayLabel}`,
      iconMarkup: spaceIcon,
    }
  }
  if (kind === "artifact") {
    const displayLabel =
      label || id.replace(/--[0-9a-f-]{36}$/i, "").replaceAll("-", " ")
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `File: ${displayLabel}`,
      iconMarkup:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6v20h12V6zM14 2v6h6M8 13h8M8 17h8"/></svg>',
    }
  }
  if (kind === "memory") {
    const displayLabel = label || "Memory"
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `Memory link: ${displayLabel}`,
      iconMarkup: memoryIcon,
      href: resolveShareURL("", id),
    }
  }
  if (kind === "github_repo") {
    return {
      kind,
      id,
      label: label || id,
      accessibleLabel: `GitHub repository: ${label || id}`,
      iconMarkup: githubIcon,
      href: `https://github.com/${id}`,
    }
  }

  if (kind === "workflow") {
    const displayLabel = label || workflowMentionLabel(id)
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `Workflow: ${displayLabel}`,
      iconMarkup: workflowIcon,
    }
  }
  if (kind === "mcp_server") {
    // A branded connector's server reads as its app, not as an MCP server.
    const connector = brandedConnectorForMcpMention(id)
    if (connector) {
      const displayLabel = label || connector.name
      const logo = brandedConnectorLogoURL(connector)
      return {
        kind,
        id,
        label: displayLabel,
        accessibleLabel: `App: ${displayLabel}`,
        iconMarkup: logo ? logoMarkup(logo) : genericAppIcon,
      }
    }
    const displayLabel = label || humanizeContextMention(id)
    return {
      kind,
      id,
      label: displayLabel,
      accessibleLabel: `MCP server: ${displayLabel}`,
      iconMarkup: serverIcon,
    }
  }

  const slug = id.toLowerCase()
  const displayLabel = label || appLabels[slug] || humanizeContextMention(id)
  return {
    kind,
    id,
    label: displayLabel,
    accessibleLabel: `App: ${displayLabel}`,
    iconMarkup: appIcons[slug] || genericAppIcon,
  }
}

// Agent/user IDs may contain internal dots, colons, slashes, or `+`
// (e.g. `main:app_123`, `team+ops`), so allow those only within or between
// word/hyphen segments — never trailing punctuation like `@user:alice--u-42.`
// or `@agent:main--main: quick question` — and keep legacy kinds (`app`,
// `mcp`, `file`, `workflow`) strictly colon/slash-free.
const entityMentionSegmentPattern = "[\\w+-]+(?:\\.[\\w+-]+)*"
const entityMentionSlugPattern = `${entityMentionSegmentPattern}(?:[:/]${entityMentionSegmentPattern})*`

export const serializedContextMentionPattern = new RegExp(
  `@repo:([\\w.-]+\\/[\\w.-]+)|@(app|mcp|file|workflow):([\\w.-]+)|@(agent|user|space):(${entityMentionSlugPattern})|${memoryMentionPattern.source}`,
  "g"
)

// Fenced blocks (closed or still streaming) and inline code spans are matched
// first and returned untouched: a mention written inside code is code.
const markdownCodePattern =
  "```[\\s\\S]*?(?:```|$)|~~~[\\s\\S]*?(?:~~~|$)|`[^`\\n]*`"

export const decorateContextMentionsForMarkdown = (markdown: string) =>
  markdown.replace(
    new RegExp(
      `(${markdownCodePattern})|(?:^|\\s)(?:@(?:repo:)?([\\w.-]+\\/[\\w.-]+)|@(app|mcp|file|workflow):([\\w.-]+)|@(agent|user|space):(${entityMentionSlugPattern})|${memoryMentionTokenSource})`,
      "g"
    ),
    (
      match,
      code: string | undefined,
      repo: string | undefined,
      integrationKind: string | undefined,
      integrationSlug: string | undefined,
      entityKind: string | undefined,
      entitySlug: string | undefined,
      memoryShareId: string | undefined
    ) => {
      if (code) return code
      const prefix = /^\s/.test(match) ? match[0] : ""
      if (repo) return `${prefix}[${repo}](ditto-context://github_repo/${repo})`
      if (memoryShareId)
        return `${prefix}[Memory](ditto-context://memory/${memoryShareId})`
      if (entityKind && entitySlug) {
        return `${prefix}[${entitySlug}](ditto-context://${entityKind}/${entitySlug})`
      }
      const slug = integrationSlug ?? ""
      const kind =
        integrationKind === "file"
          ? "artifact"
          : integrationKind === "app"
            ? "app"
            : integrationKind === "workflow"
              ? "workflow"
              : "mcp_server"
      return `${prefix}[${slug}](ditto-context://${kind}/${slug})`
    }
  )
