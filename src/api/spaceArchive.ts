import { z } from "zod"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  type FetchDittoAPIOptions,
  fetchDittoAPIOrThrow,
} from "@/lib/fetchDittoAPI"

// Archivable Spaces (backend docs/space-archive.md). Archiving keeps everything
// in a Space, makes it read-only, takes it out of the pickers and the plan's
// Space count, and pauses its agents and schedules without turning them off.
// Restoring brings it back exactly. Nothing here deletes anything.

/** One archived Space the signed-in user can still read. */
export const ArchivedSpaceSchema = z.object({
  appID: z.string(),
  kgID: z.string(),
  name: z.string().optional().default(""),
  slug: z.string().optional().default(""),
  archivedAt: z.string(),
  // uid of whoever archived it; empty for Spaces archived before history was kept.
  archivedBy: z.string().optional().default(""),
  mode: z.enum(["personal", "company", "shared"]),
  companyID: z.string().optional(),
  companySlug: z.string().optional(),
  companyName: z.string().optional(),
  parentAppID: z.string().optional(),
  // The backend's manage rule (owner, or the organization's owners/admins).
  canRestore: z.boolean(),
  canRead: z.boolean().optional().default(true),
  owned: z.boolean().optional().default(false),
})

export type ArchivedSpace = z.infer<typeof ArchivedSpaceSchema>

export const ArchivedSpacesResponseSchema = z.object({
  spaces: z.array(ArchivedSpaceSchema),
  // Present while more pages remain (keyset paging on the backend).
  nextCursor: z.string().optional(),
})

/** The state a Space is left in by an archive or restore call. */
export const SpaceArchiveResultSchema = z.object({
  space: z.object({
    appID: z.string(),
    kgID: z.string(),
    name: z.string().optional().default(""),
    slug: z.string().optional().default(""),
    archived: z.boolean(),
    archivedAt: z.string().nullish(),
    // False when the Space was already in the requested state (a retry).
    changed: z.boolean(),
    // Set when restoring had to move the Space to a new address because
    // another Space took the old one while it was archived.
    previousSlug: z.string().optional(),
  }),
})

export type SpaceArchiveResult = z.infer<
  typeof SpaceArchiveResultSchema
>["space"]

export const ARCHIVED_SPACES_URL = "/api/v5/graphs/archived"

// A bound on pages fetched for one list, so a misbehaving cursor cannot loop.
const MAX_ARCHIVED_SPACE_PAGES = 50

/** Every archived Space the user can read, following the backend's pages. */
export async function listAllArchivedSpaces(
  options: Pick<FetchDittoAPIOptions, "signal" | "user"> = {}
): Promise<ArchivedSpace[]> {
  const spaces: ArchivedSpace[] = []
  let cursor = ""
  for (let page = 0; page < MAX_ARCHIVED_SPACE_PAGES; page++) {
    const url = cursor
      ? `${ARCHIVED_SPACES_URL}?cursor=${encodeURIComponent(cursor)}`
      : ARCHIVED_SPACES_URL
    const result = await fetchDittoAPIOrThrow(
      url,
      ArchivedSpacesResponseSchema,
      options
    )
    spaces.push(...result.spaces)
    if (!result.nextCursor) return spaces
    cursor = result.nextCursor
  }
  // A partial list would hide Spaces from Restore while looking complete.
  throw new Error(
    `archived Spaces list did not end within ${MAX_ARCHIVED_SPACE_PAGES} pages`
  )
}

export async function archiveSpace(appID: string): Promise<SpaceArchiveResult> {
  const result = await fetchDittoAPIOrThrow(
    `/api/v5/graphs/${encodeURIComponent(appID)}/archive`,
    SpaceArchiveResultSchema,
    { method: "POST" }
  )
  return result.space
}

export async function unarchiveSpace(
  appID: string
): Promise<SpaceArchiveResult> {
  const result = await fetchDittoAPIOrThrow(
    `/api/v5/graphs/${encodeURIComponent(appID)}/unarchive`,
    SpaceArchiveResultSchema,
    { method: "POST" }
  )
  return result.space
}

/**
 * The archived Space an alias from the URL (`?graph=`) names, if any. Personal
 * Spaces are addressed by app id (or, in older links, slug); organization
 * Spaces by `company/path`, whose last segment is the Space's slug. The list
 * carries no full company path, so a nested alias that fits more than one
 * archived Space matches none: the caller then shows "unavailable" rather
 * than offering to restore the wrong Space.
 */
export function archivedSpaceForAlias(
  spaces: readonly ArchivedSpace[],
  alias: string
): ArchivedSpace | undefined {
  // `@handle` and `handle` name the same Space (graphAliasMatches' rule).
  const wanted = alias.trim().replace(/^@/, "").toLowerCase()
  if (!wanted || wanted === "main") return undefined
  const exact = spaces.filter(
    (space) =>
      space.appID.toLowerCase() === wanted ||
      space.kgID.toLowerCase() === wanted
  )
  // An id is exact: two records it fits are ambiguous, and a slug match is no
  // tie-breaker, so the caller shows "unavailable".
  if (exact.length > 0) return exact.length === 1 ? exact[0] : undefined
  // The archived record has the organization and the Space's own slug, not
  // the groups between them, so only `company/slug` can be verified. A deeper
  // path stays "unavailable" rather than offer Restore for a Space the URL may
  // not name; its id still matches, and it is listed under Archived Spaces.
  const matches = spaces.filter((space) => {
    const slug = (space.slug || space.appID).toLowerCase()
    const company = space.companySlug?.toLowerCase()
    // A company Space is only ever addressed as `company/slug`; without its
    // company slug the record cannot be verified, so a bare slug names nothing.
    if (!company) return space.mode !== "company" && slug === wanted
    return wanted === `${company}/${slug}`
  })
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * Whether the archive action belongs on this Space for this user: they manage
 * it, and it is not something archive does not apply to (Personal Main, an
 * organization's own main Space, or a Space another app created for them).
 */
export function canArchiveAccessibleGraph(
  graph: AccessibleKnowledgeGraph,
  canManage: boolean
): boolean {
  // A personal Space another app created for the user is not theirs to
  // archive; it has its own "delete your data" flow under App Spaces.
  const appProvisioned = !graph.companyID && !graph.owned
  return (
    canManage &&
    !graph.isMain &&
    !graph.isCompanyMain &&
    !!graph.appID &&
    !appProvisioned
  )
}

export function archivedSpaceLabel(space: ArchivedSpace): string {
  return space.name.trim() || space.slug || space.appID
}
