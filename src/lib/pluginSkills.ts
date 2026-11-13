import type { Company } from "@/api/companies"
import type {
  InstalledPlugin,
  Plugin,
  PluginBundle,
  PluginDiff,
  PluginEntry,
  PluginPin,
  PluginSource,
  PluginUpdate,
  PluginUpdateRequest,
} from "@/api/plugins"

// Decisions behind the plugin-store Settings page (DITTO-1580), kept out of
// the components so they can be tested on contract-shaped data.

const GITHUB = "https://github.com/"

/** "owner/repo" for a GitHub repository URL; anything else as given. */
export function repositoryName(repository: string): string {
  return repository.startsWith(GITHUB)
    ? repository.slice(GITHUB.length).replace(/\/+$/, "")
    : repository
}

export function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

/** "owner/repo@abc1234", with the plugin's directory when it has one. */
export function sourceLabel(source: PluginSource): string {
  const name = repositoryName(source.repository)
  return `${source.path ? `${name}/${source.path}` : name}@${shortCommit(source.commit)}`
}

/**
 * The GitHub tree at exactly the reviewed commit. Only GitHub repositories
 * get a link: the importer reads nothing else. A path with "." or ".."
 * segments gets none, because the browser would resolve it to somewhere
 * other than the label shows.
 */
export function sourceUrl(source: PluginSource): string | undefined {
  if (!source.repository.startsWith(GITHUB)) return undefined
  const base = source.repository.replace(/\/+$/, "")
  const segments = (source.path ?? "").split("/").filter(Boolean)
  if (segments.some((segment) => segment === "." || segment === ".."))
    return undefined
  const path = segments.map(encodeURIComponent).join("/")
  return `${base}/tree/${encodeURIComponent(source.commit)}${path ? `/${path}` : ""}`
}

/**
 * A manifest's author or homepage link, only when it is plain http(s):
 * manifests are third-party text, and a javascript: URL must never render.
 */
export function safeHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : undefined
  } catch {
    return undefined
  }
}

/** The catalog a pin was read from, as a source. */
export function pinCatalogSource(pin: PluginPin): PluginSource {
  return { repository: pin.repository, commit: pin.commit, path: pin.path }
}

/**
 * Where an install's skills came from: the plugin's own files when its
 * outline has loaded, else the catalog it was installed from, plus the
 * catalog separately when the plugin lives in another repository.
 */
export function installSources(installed: InstalledPlugin): {
  source: PluginSource
  catalog?: PluginSource
} {
  const catalog = pinCatalogSource(installed.pin)
  const source = installed.plugin?.source
  if (!source) return { source: catalog }
  return repositoryName(source.repository) ===
    repositoryName(catalog.repository)
    ? { source }
    : { source, catalog }
}

/** What choosing an entry in a catalog would do. */
export type EntryState =
  | { kind: "importable"; importable: number; skills: number }
  | { kind: "nothing"; why: "licence" | "deferred" | "empty" }
  | { kind: "inspect"; repository?: string }
  | { kind: "unsupported"; reason?: string }

export function entryState(entry: PluginEntry): EntryState {
  if (entry.source.kind === "unsupported")
    return { kind: "unsupported", reason: entry.source.reason }
  const summary = entry.summary
  // Entries in another repository are read only when chosen.
  if (!summary)
    return {
      kind: "inspect",
      repository:
        entry.source.kind === "github" && entry.source.repository
          ? repositoryName(entry.source.repository)
          : undefined,
    }
  if (summary.importable > 0)
    return {
      kind: "importable",
      importable: summary.importable,
      skills: summary.skills,
    }
  if (summary.license.status !== "allowed")
    return { kind: "nothing", why: "licence" }
  return { kind: "nothing", why: summary.deferred > 0 ? "deferred" : "empty" }
}

export type EntryFilter = {
  query: string
  /** Hide entries with nothing to import (keeps ones not read yet). */
  importableOnly: boolean
  /** "" for every category. */
  category: string
}

function entryText(entry: PluginEntry): string {
  return [
    entry.name,
    entry.description,
    entry.category,
    entry.author.name,
    entry.license,
    entry.source.repository ? repositoryName(entry.source.repository) : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
}

/**
 * Marketplaces list hundreds of plugins. Every word of the query must match
 * the name, description, category, author, licence or repository; the
 * marketplace's own order is kept.
 */
export function filterEntries(
  entries: readonly PluginEntry[],
  filter: EntryFilter
): PluginEntry[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter((entry) => {
    if (filter.category && entry.category !== filter.category) return false
    if (filter.importableOnly) {
      const kind = entryState(entry).kind
      if (kind === "nothing" || kind === "unsupported") return false
    }
    if (words.length === 0) return true
    const text = entryText(entry)
    return words.every((word) => text.includes(word))
  })
}

/** Categories in the catalog, most common first, then by name. */
export function entryCategories(
  entries: readonly PluginEntry[]
): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const entry of entries)
    if (entry.category)
      counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** The plugin's skills split by what an install does with them. */
export function reviewParts(plugin: Plugin) {
  return {
    importable: plugin.skills.filter((skill) => skill.status === "importable"),
    notImported: plugin.skills.filter((skill) => skill.status !== "importable"),
  }
}

/** What an update check allows. Anything unexpected is never applied. */
export type UpdatePlan =
  | { kind: "current" }
  | { kind: "available"; to: PluginPin; diff: PluginDiff }
  | { kind: "reinstall"; to: PluginPin; diff: PluginDiff; reasons: string[] }
  | { kind: "blocked"; reason?: string; diff?: PluginDiff }

export function planUpdate(update: PluginUpdate): UpdatePlan {
  if (update.status === "current") return { kind: "current" }
  const { latest, diff } = update
  if (
    (update.status === "available" || update.status === "reinstall") &&
    latest &&
    diff &&
    !diff.blocked
  ) {
    // A reason to reinstall wins over the status: the backend refuses the
    // update without acceptReinstall either way.
    if (update.status === "reinstall" || diff.reinstall.length > 0)
      return { kind: "reinstall", to: latest, diff, reasons: diff.reinstall }
    return { kind: "available", to: latest, diff }
  }
  return { kind: "blocked", reason: diff?.blocked, diff }
}

/**
 * The body that applies a plan, or nothing. A reinstall is only sent once
 * the person has confirmed it as a new install.
 */
export function updateRequest(
  plan: UpdatePlan,
  options: { reinstallConfirmed: boolean }
): PluginUpdateRequest | undefined {
  switch (plan.kind) {
    case "available":
      return { to: plan.to, digest: plan.diff.digest }
    case "reinstall":
      return options.reinstallConfirmed
        ? { to: plan.to, digest: plan.diff.digest, acceptReinstall: true }
        : undefined
    default:
      return undefined
  }
}

/** MCP servers whose host changes: the change most worth a second look. */
export function hostChanges(diff: PluginDiff) {
  return diff.mcpServers.filter((server) => server.hostChanged)
}

/** A team organization whose installs the person can see. */
export function isTeamOrganization(company: Company): boolean {
  return company.kind === "company"
}

/** Owners and admins of a team organization install for it. */
export function canManageOrganizationPlugins(company: Company): boolean {
  return (
    isTeamOrganization(company) &&
    (company.role === "owner" || company.role === "admin")
  )
}

/** The reviewed bundle for an official app, if its vendor ships skills. */
export function bundleForApp(
  appSlug: string,
  bundles: readonly PluginBundle[]
): PluginBundle | undefined {
  return bundles.find((bundle) => bundle.app === appSlug)
}

/** The install an official app's bundle made, if any. */
export function installForApp(
  appSlug: string,
  installs: readonly InstalledPlugin[]
): InstalledPlugin | undefined {
  return installs.find((install) => install.officialApp === appSlug)
}

/** The first `max` items and how many are left over. */
export function firstOf<T>(
  items: readonly T[],
  max: number
): { shown: T[]; more: number } {
  return {
    shown: items.slice(0, max),
    more: Math.max(0, items.length - max),
  }
}
