import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, createSignal } from "solid-js"
import { listRecentArtifactsPage } from "@/api/agentArtifacts"
import {
  courseProgressQueryKey,
  type CourseTranscriptChunk,
  courseTranscriptQueryKey,
  fetchCourseLessonTranscript,
  fetchCourseProgress,
  fetchSpaceLayout,
  type LessonProgress,
  type LessonProgressUpdate,
  saveLessonProgress,
  spaceLayoutQueryKey,
  type SpaceLayoutResponse,
} from "@/api/spaceCourse"
import { parseSpaceAppIdFromKg } from "@/api/spaceMediaIngest"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import { recentArtifactToAgentArtifact } from "@/hooks/useAgentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import type { CourseFile } from "@/lib/courseOutline"
import { latestQueryData } from "@/lib/queryData"
import { tryUseQueryClient } from "@/lib/studentPrivateThread"

// Client state for the course home (DITTO-4054). Module-level signals so the
// sidebar outline and the surface agree on what is open.

/** The lesson open on the course page (artifact id), or null for the home. */
export const [courseLessonId, setCourseLessonId] = createSignal<string | null>(
  null
)
/** A resource open in the file viewer (artifact id). */
export const [courseResourceId, setCourseResourceId] = createSignal<
  string | null
>(null)
/** Managers can look at the page exactly as a student sees it. */
export const [coursePreviewAsStudent, setCoursePreviewAsStudent] =
  createSignal(false)
/** Managers can step out to the regular Library to manage files. */
export const [courseLibraryOpen, setCourseLibraryOpen] = createSignal(false)
/** Module the sidebar asked the page to bring into view. */
export const [courseFocusModuleId, setCourseFocusModuleId] = createSignal<
  string | null
>(null)

export function resetCourseNavigation(): void {
  setCourseLessonId(null)
  setCourseResourceId(null)
  setCourseFocusModuleId(null)
}

export function courseHomeIsActive(
  layout: SpaceLayoutResponse | null | undefined
): boolean {
  return !!layout?.enabled && layout.layout?.template === "course"
}

/** The active Space's appId, when the active graph is a Space. */
export function useActiveSpaceAppId(): Accessor<string | null> {
  const activeGraph = useActiveGraphState()
  return createMemo(() => {
    const graph = activeGraph()
    if (!graph.ready) return null
    return parseSpaceAppIdFromKg(graph.kgID)
  })
}

/**
 * The active Space's layout. Never suspends: `data` is undefined while it
 * loads, and personal graphs never issue the request.
 */
export function useSpaceLayout() {
  const queryClient = tryUseQueryClient()
  if (!queryClient || typeof queryClient.getQueryCache !== "function") {
    return {
      state: () => ({
        status: "none" as const,
        appId: null as string | null,
        data: null as SpaceLayoutResponse | null,
      }),
      query: null,
    }
  }
  const { user } = useAuth()
  const appId = useActiveSpaceAppId()
  const query = useQuery<SpaceLayoutResponse | null, Error>(() => {
    const uid = user()?.uid ?? ""
    const id = appId() ?? ""
    return {
      queryKey: spaceLayoutQueryKey(uid, id),
      queryFn: ({ signal }) => fetchSpaceLayout(id, signal),
      enabled: !!uid && !!id,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    }
  })
  const state = createMemo(() => {
    const id = appId()
    if (!id) return { status: "none" as const, appId: null, data: null }
    const data = latestQueryData(query)
    if (data !== undefined)
      return { status: "ready" as const, appId: id, data: data ?? null }
    if (query.isPending)
      return { status: "loading" as const, appId: id, data: null }
    if (query.isError)
      return { status: "error" as const, appId: id, data: null }
    return { status: "ready" as const, appId: id, data: null }
  })
  return { state, query }
}

/** True when the Files destination is showing the course home. */
export function useCourseHomeShowing(): Accessor<boolean> {
  const layout = useSpaceLayout()
  return () => {
    const data = layout.state().data
    return (
      mainSurface() === "files" &&
      courseHomeIsActive(data) &&
      !(data?.viewer.canManage && courseLibraryOpen())
    )
  }
}

const MAX_COURSE_FILE_PAGES = 20

/** Every file in the Space (paged through), mapped for the outline. */
export function useCourseFiles(
  kgID: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const { user } = useAuth()
  return useQuery<CourseFile[], Error>(() => ({
    // Under the "agent-artifacts" prefix so uploads, renames and deletes in
    // the Library refresh the course outline too.
    queryKey: ["agent-artifacts", "course-files", user()?.uid ?? "", kgID()],
    queryFn: async () => {
      const out: CourseFile[] = []
      let cursor: string | undefined
      for (let page = 0; page < MAX_COURSE_FILE_PAGES; page++) {
        const result = await listRecentArtifactsPage({
          cursor,
          limit: 100,
          kg: kgID(),
          includeConnectorThreads: false,
        })
        for (const item of result.items) {
          const artifact = recentArtifactToAgentArtifact(item)
          out.push({
            id: artifact.id,
            agentId: artifact.agentId,
            path: artifact.path,
            title: artifact.title,
            contentType: artifact.contentType,
            fileType: artifact.fileType,
            originalFilename: artifact.originalFilename,
            updatedAt: artifact.updatedAt,
          })
        }
        if (!result.hasMore || !result.nextCursor) break
        if (page === MAX_COURSE_FILE_PAGES - 1) {
          throw new Error("Course file listing exceeded the 2000-file limit")
        }
        cursor = result.nextCursor
      }
      return out
    },
    enabled: !!user()?.uid && !!kgID() && enabled(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  }))
}

/** The signed-in member's own lesson progress in this Space. */
export function useCourseProgress(
  appId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useQuery<LessonProgress[], Error>(() => ({
    queryKey: courseProgressQueryKey(user()?.uid ?? "", appId()),
    queryFn: async ({ signal }) =>
      (await fetchCourseProgress(appId(), signal)).items,
    enabled: !!user()?.uid && !!appId() && enabled(),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  }))

  /** Saves progress and folds the server's row into the cache. */
  const save = async (
    artifactId: string,
    update: LessonProgressUpdate
  ): Promise<LessonProgress> => {
    const uid = user()?.uid ?? ""
    const id = appId()
    const { progress } = await saveLessonProgress(id, artifactId, update)
    queryClient.setQueryData<LessonProgress[]>(
      courseProgressQueryKey(uid, id),
      (prev) => [
        progress,
        ...(prev ?? []).filter((p) => p.artifactId !== progress.artifactId),
      ]
    )
    return progress
  }
  return { query, save }
}

/** Timestamped transcript chunks for one lesson (empty when un-ingested). */
export function useCourseLessonTranscript(
  appId: Accessor<string>,
  artifactId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const { user } = useAuth()
  return useQuery<CourseTranscriptChunk[], Error>(() => ({
    queryKey: courseTranscriptQueryKey(
      user()?.uid ?? "",
      appId(),
      artifactId()
    ),
    queryFn: async ({ signal }) =>
      (await fetchCourseLessonTranscript(appId(), artifactId(), signal)).items,
    enabled: !!user()?.uid && !!appId() && !!artifactId() && enabled(),
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    retry: 1,
  }))
}
