import { z } from "zod"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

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
 * Spaces are addressed by app id; organization Spaces by `company/path`, whose
 * last segment is the Space's slug.
 */
export function archivedSpaceForAlias(
  spaces: readonly ArchivedSpace[],
  alias: string
): ArchivedSpace | undefined {
  const wanted = alias.trim().toLowerCase()
  if (!wanted || wanted === "main") return undefined
  return spaces.find((space) => {
    if (space.appID.toLowerCase() === wanted) return true
    if (space.kgID.toLowerCase() === wanted) return true
    const company = space.companySlug?.toLowerCase()
    const slug = (space.slug || space.appID).toLowerCase()
    return (
      !!company &&
      wanted.startsWith(`${company}/`) &&
      wanted.endsWith(`/${slug}`)
    )
  })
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
  return canManage && !graph.isMain && !graph.isCompanyMain && !!graph.appID
}

export function archivedSpaceLabel(space: ArchivedSpace): string {
  return space.name.trim() || space.slug || space.appID
}
