import { listComposioApps } from "@/api/composio"
import { listMCPServers } from "@/api/mcpServers"
import { listNativeApps } from "@/api/nativeApps"
import {
  catalogSearchRank,
  isUnmatchableCatalogQuery,
} from "@/components/apps/catalogPresentation"
import { BrandedConnectorsResponseSchema } from "@/lib/brandedConnectors"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/** The server's rule for a required app. */
export const isAppSlug = (app: string) =>
  app.length <= 64 && /^[a-z0-9][a-z0-9_-]*$/.test(app)

const toAppSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 64)

/** Capitals and spacing don't make it a different app. */
export const appKey = (entry: string) =>
  entry.trim().toLowerCase().replace(/\s+/g, " ")

type NamedApp = { slug: string; name: string }

const GITHUB: NamedApp = { slug: "github", name: "GitHub" }

function unwrap<T>(result: Result<T>): T {
  if (result.err) throw result.err
  return result.ok as T
}

export interface RequiredAppsLookup {
  /** The slug to save for each app that was found, by `appKey`. */
  slugs: Map<string, string>
  /** Entries that no app has as its name. */
  unknown: string[]
  /** Entries that no app matched while part of the lookup failed. */
  unchecked: string[]
}

/**
 * Finds the apps people typed, by name or slug, among everything Connectors
 * offers: the app catalog, Ditto's own apps, partner connectors and the
 * person's MCP servers.
 */
export async function findRequiredApps(
  entries: readonly string[],
  userId: string
): Promise<RequiredAppsLookup> {
  const found: RequiredAppsLookup = {
    slugs: new Map(),
    unknown: [],
    unchecked: [],
  }
  const searchable = entries.filter((entry) => {
    const usable = entry.length <= 64 && !isUnmatchableCatalogQuery(entry)
    if (!usable) found.unknown.push(entry)
    return usable
  })
  if (!searchable.length) return found

  const [own, catalog] = await Promise.all([
    Promise.allSettled([
      listNativeApps().then(({ apps }) =>
        apps.map(({ id, name }) => ({ slug: id, name }))
      ),
      fetchDittoAPIOrThrow(
        "/api/v5/branded-connectors",
        BrandedConnectorsResponseSchema
      ).then(({ connectors }) =>
        connectors.map(({ id, name }) => ({ slug: id, name }))
      ),
      listMCPServers().then((result) =>
        unwrap(result).servers.map(({ name }) => ({ slug: name, name }))
      ),
    ]),
    Promise.allSettled(
      searchable.map(async (query) =>
        unwrap(await listComposioApps(userId, { query, limit: 10 })).apps.map(
          ({ slug, name }): NamedApp => ({ slug, name })
        )
      )
    ),
  ])
  const ownApps = [
    GITHUB,
    ...own.flatMap((list) => (list.status === "fulfilled" ? list.value : [])),
  ]
  const ownFailed = own.some((list) => list.status === "rejected")

  searchable.forEach((entry, index) => {
    const listed = catalog[index]
    const matches = [
      ...(listed.status === "fulfilled" ? listed.value : []),
      ...ownApps,
    ].filter(
      (app) =>
        catalogSearchRank(app, entry) === 0 && isAppSlug(toAppSlug(app.slug))
    )
    // A slug names one app; two apps can share a name.
    const match =
      matches.find((app) => app.slug.toLowerCase() === appKey(entry)) ??
      matches[0]
    if (match) found.slugs.set(appKey(entry), toAppSlug(match.slug))
    else if (ownFailed || listed.status === "rejected")
      found.unchecked.push(entry)
    else found.unknown.push(entry)
  })
  return found
}
