import type { ComposioApp } from "@/api/composio"
import { msg, type TranslateFn } from "@/i18n"

/**
 * The Google apps Ditto offers as one "Google Workspace" bundle.
 *
 * Composio ships each Google service as its own toolkit with its own hosted
 * consent, so a bundle is a curated list rather than a provider concept. The
 * order is the order the connect dialog offers them in: the services people
 * actually ask Ditto about first.
 *
 * Slugs Composio has not made connectable (no Composio-managed auth) never
 * reach the catalog, so listing one here is harmless — it simply does not
 * appear until Composio ships managed auth for it.
 */
export const GOOGLE_WORKSPACE_SLUGS = [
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
  /** Apps the dialog should preselect: everything not already connected. */
  suggestedSlugs: string[]
  /** Distinct Google identities behind the connected apps, best-effort. */
  accounts: string[]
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
  const accounts = Array.from(
    new Set(apps.flatMap(connectionIdentity))
  ).toSorted((left, right) => left.localeCompare(right))

  return {
    apps,
    connectedSlugs,
    suggestedSlugs: apps
      .filter((app) => app.connectionStatus !== "connected")
      .map((app) => app.slug),
    accounts,
    needsAttention: apps.some(
      (app) => app.connectionStatus === "needs_attention"
    ),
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
  options: { isError?: boolean } = {}
): string {
  if (options.isError)
    return t(msg("Ditto couldn't check these connections. Open to retry."))
  if (summary.needsAttention)
    return t(msg("One or more Google services need their access reviewed."))
  const connected = summary.connectedSlugs.length
  if (connected === 0)
    return t(msg("Gmail, Calendar, Drive, Docs, Sheets and more."))
  const connectedPart = t(msg("{{connected}} of {{total}} services"), {
    connected,
    total: summary.apps.length,
  })
  const account = summary.accounts[0]
  return account ? `${connectedPart} · ${account}` : connectedPart
}
