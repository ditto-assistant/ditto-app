import type { ComposioApp } from "@/api/composio"
import { msg, type TranslateFn } from "@/i18n"
import { GOOGLE_SUPER_SLUG } from "@/lib/googleProductMentions"
import { maskEmail } from "./ConnectionAccountIdentity"
import { appConnectionIssue } from "./connectionIssue"

// One sign-in for all of Google: an opt-in alternative to per-service consent.
export { GOOGLE_SUPER_SLUG }
export const GOOGLE_WORKSPACE_SLUGS = [
  GOOGLE_SUPER_SLUG,
  "gmail",
  "googlecalendar",
  "googledrive",
  "googledocs",
  "googlesheets",
  "googleslides",
  "googlemeet",
  "googletasks",
  "googlecontacts",
  "googleforms",
  "google_chat",
] as const

export type GoogleWorkspaceSlug = (typeof GOOGLE_WORKSPACE_SLUGS)[number]

const GOOGLE_WORKSPACE_SLUG_SET: ReadonlySet<string> = new Set(
  GOOGLE_WORKSPACE_SLUGS
)

export const isGoogleWorkspaceSlug = (slug: string): boolean =>
  GOOGLE_WORKSPACE_SLUG_SET.has(slug)

export interface GoogleWorkspaceSummary {
  /** Catalog apps for the bundle, in bundle order. */
  apps: ComposioApp[]
  connectedSlugs: string[]
  /**
   * Preselect missing services only in the individual-only catalog, and never
   * while a service needs review: fixing one must not ask for the others.
   */
  suggestedSlugs: string[]
  /** Distinct Google identities behind the connected apps, best-effort. */
  accounts: string[]
  /** Services with an account that needs review, in bundle order. */
  attentionApps: ComposioApp[]
  needsAttention: boolean
}

const connectionIdentity = (app: ComposioApp): string[] =>
  app.connections
    .filter((connection) => connection.status === "ACTIVE")
    .map((connection) =>
      (connection.identity?.email || connection.alias || "").trim()
    )
    .filter((value) => value.includes("@"))

/**
 * Reduces the catalog page for the bundle slugs into what both the Apps row and
 * the connect dialog need. Unknown slugs are dropped and catalog order is
 * replaced by bundle order, so the dialog reads the same on every account.
 */
export function summarizeGoogleWorkspace(
  catalogApps: readonly ComposioApp[]
): GoogleWorkspaceSummary {
  const bySlug = new Map<string, ComposioApp>()
  for (const app of catalogApps) {
    if (isGoogleWorkspaceSlug(app.slug)) bySlug.set(app.slug, app)
  }
  const apps = GOOGLE_WORKSPACE_SLUGS.map((slug) => bySlug.get(slug)).filter(
    (app): app is ComposioApp => !!app
  )
  const connectedSlugs = apps
    .filter((app) => app.connectionStatus === "connected")
    .map((app) => app.slug)
  const attentionApps = apps.filter(
    (app) => app.connectionStatus === "needs_attention"
  )
  const accounts = Array.from(
    new Set(apps.flatMap(connectionIdentity))
  ).toSorted((left, right) => left.localeCompare(right))

  return {
    apps,
    connectedSlugs,
    suggestedSlugs:
      bySlug.has(GOOGLE_SUPER_SLUG) || attentionApps.length > 0
        ? []
        : apps
            .filter((app) => app.connectionStatus !== "connected")
            .map((app) => app.slug),
    accounts,
    attentionApps,
    needsAttention: attentionApps.length > 0,
  }
}

/** Manage counts the bundle as linked once any one Google service is. */
export const isGoogleWorkspaceConnected = (
  summary: GoogleWorkspaceSummary
): boolean => summary.connectedSlugs.length > 0

/**
 * The one line that describes the Google Workspace bundle wherever it is
 * summarized: the Manage (Connectors) row and the Account profile's
 * "Connected services" list. Both read the same catalog query through
 * `useGoogleWorkspaceBundle`, so they cannot disagree about which Google
 * services are linked (ditto-app#3200).
 */
export function describeGoogleWorkspace(
  summary: GoogleWorkspaceSummary,
  t: TranslateFn,
  options: {
    isError?: boolean
    /** Emails that Ditto's first Google connection reaches. */
    firstAccounts?: readonly string[]
  } = {}
): string {
  if (options.isError)
    return t(msg("Ditto couldn't check these connections. Open to retry."))
  const [first, ...others] = summary.attentionApps
  if (first && others.length === 0)
    return t(msg("{{service}}: {{reason}}"), {
      service: first.name,
      reason: appConnectionIssue(first, t),
    })
  if (first)
    return t(msg("Needs review: {{services}}."), {
      services: summary.attentionApps.map((app) => app.name).join(", "),
    })
  if (summary.connectedSlugs.includes(GOOGLE_SUPER_SLUG)) {
    const accounts = new Set(
      [...summary.accounts, ...(options.firstAccounts ?? [])].map((email) =>
        email.trim().toLowerCase()
      )
    )
    if (accounts.size > 1)
      return t(msg("{{count}} accounts"), { count: accounts.size })
    const [email] = accounts
    return email ? maskEmail(email) : t(msg("Google connected"))
  }
  const hasSuper = summary.apps.some((app) => app.slug === GOOGLE_SUPER_SLUG)
  if (hasSuper && !summary.connectedSlugs.length)
    return t(
      msg("Connect all of Google at once, or choose individual services.")
    )
  const connected = summary.connectedSlugs.length
  if (connected === 0)
    return t(msg("Gmail, Calendar, Drive, Docs, Sheets and more."))
  const connectedPart = t(msg("{{connected}} of {{total}} services"), {
    connected,
    total: summary.apps.length - (hasSuper ? 1 : 0),
  })
  const account = summary.accounts[0]
  return account ? `${connectedPart} · ${account}` : connectedPart
}
