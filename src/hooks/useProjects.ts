import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { listProjects, type Project, type ProjectList } from "@/api/projects"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"

const EMPTY: ProjectList = { kgId: "", projects: [] }

export const projectsQueryKey = (kg: string, uid: string) =>
  ["projects", kg, uid] as const

export interface ProjectsController {
  /** Live projects in the active space, most recently active first. */
  projects: Accessor<readonly Project[]>
  /** The backend answered: projects exist on it (an older one answers 404). */
  available: Accessor<boolean>
  isError: Accessor<boolean>
  byId: Accessor<ReadonlyMap<string, Project>>
  /** Replace one project in the cache after an edit. */
  applyProject(project: Project): void
  refetch(): void
}

const activityAt = (project: Project) =>
  Date.parse(project.lastActivityAt ?? "") ||
  Date.parse(project.updatedAt ?? "") ||
  0

/**
 * The active space's projects.
 *
 * A stale projects refetch must not hold Back to Code. Even an untracked
 * query.data read can join a pending Solid transition. Read just this
 * account and space's cache entry and react to replacements and removals.
 */
export function useProjects(
  enabled: Accessor<boolean> = () => true
): ProjectsController {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const key = () => projectsQueryKey(kgID() ?? "", user()?.uid ?? "")
  const query = useQuery(() => {
    const owner = user()
    return {
      queryKey: key(),
      enabled: enabled() && !!owner?.uid && kgID() !== undefined,
      queryFn: ({ queryKey, signal }) =>
        listProjects(queryKey[1] || undefined, {
          user: owner ?? undefined,
          signal,
        }),
      initialData: EMPTY,
      initialDataUpdatedAt: 0,
      staleTime: 30_000,
      // An older backend answers 404; asking again will not change that.
      retry: false,
    }
  })

  const revision = useQueryCacheRevision(key)
  const projects = createMemo(() => {
    void revision()
    if (!user()?.uid || kgID() === undefined) return []
    const list = client.getQueryData<ProjectList>(key())
    const items = Array.isArray(list?.projects) ? list.projects : []
    return [...items]
      .filter((project) => !project.archivedAt)
      .sort(
        (left, right) =>
          activityAt(right) - activityAt(left) ||
          left.name.localeCompare(right.name)
      )
  })
  const byId = createMemo(
    () => new Map(projects().map((project) => [project.id, project]))
  )
  return {
    projects,
    available: () => query.isSuccess && query.dataUpdatedAt > 0,
    isError: () => query.isError && !query.isFetching,
    byId,
    applyProject(project) {
      client.setQueryData<ProjectList>(key(), (current) => {
        const list = current ?? EMPTY
        const rest = (list.projects ?? []).filter(
          (entry) => entry.id !== project.id
        )
        return { ...list, projects: [project, ...rest] }
      })
    },
    refetch: () => void query.refetch(),
  }
}
