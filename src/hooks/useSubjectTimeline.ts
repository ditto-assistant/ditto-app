import { SubjectTimelineResponseSchema } from "@/api/subjectTimeline"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Per-subject memory volume bucketed by month for the active graph.
 *
 * Deliberately has NO `fallback`: this feeds a content surface that must be able
 * to show a real error state, and a fallback would make a failed fetch resolve
 * "successfully" with an empty result — indistinguishable from a genuinely empty
 * graph, and `isError` would never fire.
 */
export function useSubjectTimeline(limit = 60) {
  // Resolved kg_id, never the ?graph= alias: a transferred/company graph keeps
  // the original owner's kg_id, and the alias would resolve to the caller's empty
  // namespace and render a blank timeline. Same rationale as useAtlasStatus.
  const activeKgID = useActiveGraphKgID()

  return useDittoQuery({
    // Function-form key + url so a graph switch re-keys and refetches, rather
    // than serving the previous graph's lanes (ditto-solid-query lint rule).
    queryKey: () => [
      "subject-timeline",
      activeKgID() ?? "__unresolved__",
      limit,
    ],
    url: (userId) => {
      const kg = activeKgID()
      const params = new URLSearchParams({ limit: String(limit) })
      if (kg && kg !== "main") params.set("kg", kg)
      return `/api/v4/users/${userId}/kg/subjects/timeline?${params}`
    },
    schema: SubjectTimelineResponseSchema,
    enabled: () => activeKgID() !== undefined,
    // Derived aggregate that only changes when a sync lands; the backend sets
    // max-age=600 for the same reason.
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })
}
