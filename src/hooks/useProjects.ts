import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, untrack } from "solid-js"
import { listProjects, type Project, type ProjectList } from "@/api/projects"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"

const EMPTY: ProjectList = { kgId: "", projects: [] }

export const projectsQueryKey = (kg: string, uid: string) =>
  ["projects", kg, uid] as const

export interface ProjectsController {
  /** Live projects in the active space, most recently active first. */
  projects: Accessor<readonly Project[]>
  /** The backend answered: projects exist on it (an older one answers 404). */
  available: Accessor<boolean>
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
 * Seeded with an empty list and read untracked (like useChatSections), so the
 * Code panel and the composer's workspace chip — both always-mounted chrome —
 * can never suspend a boundary on a cold or refetching query.
 */
export function useProjects(
  enabled: Accessor<boolean> = () => true
): ProjectsController {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const key = () => projectsQueryKey(kgID() ?? "", user()?.uid ?? "")
  const query = useQuery(() => ({
    queryKey: key(),
    enabled: enabled() && !!user()?.uid && kgID() !== undefined,
    queryFn: ({ queryKey }) => listProjects(queryKey[1] || undefined),
    initialData: EMPTY,
    initialDataUpdatedAt: 0,
    staleTime: 30_000,
    // An older backend answers 404; asking again will not change that.
    retry: false,
  }))

  const projects = createMemo(() => {
    void key()
    void query.dataUpdatedAt
    const list = untrack(() => query.data)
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
