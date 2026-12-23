import type { Accessor } from "solid-js"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  agentArtifactSubjectsPath,
  ArtifactSubjectsResponseSchema,
} from "@/api/agentArtifacts"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"

/**
 * Knowledge-graph subjects extracted from one artifact.
 *
 * queryKey and url are function-form so they re-evaluate when the accessors
 * change; a static key here would strand the query on the first artifact the
 * panel ever opened (the useGraphShares class of bug that
 * ditto-solid-query/no-static-accessor-query-key exists to catch).
 *
 * No `fallback`: an empty subject list and a failed request must stay
 * distinguishable, since "this file produced no subjects" is a legitimate,
 * meaningful answer here. A fallback would resolve errors as success and make
 * the panel silently claim there are none.
 */
export function useArtifactSubjects(
  agentId: Accessor<string | null | undefined>,
  artifactId: Accessor<string | null | undefined>,
  enabled: Accessor<boolean>
) {
  const activeKgID = useActiveGraphKgID()

  return useDittoQuery({
    queryKey: () => [
      "artifact-subjects",
      agentId() ?? "",
      artifactId() ?? "",
      activeKgID() ?? "",
    ],
    url: () =>
      agentArtifactSubjectsPath(
        agentId() ?? "",
        artifactId() ?? "",
        activeKgID() || undefined
      ),
    schema: ArtifactSubjectsResponseSchema,
    enabled: () => enabled() && !!agentId() && !!artifactId(),
    // Extraction happens in a background sync, so a panel left open should
    // eventually reflect it without the user reopening the file.
    staleTime: 30_000,
  })
}
