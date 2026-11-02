import { useAgentArtifactPreview } from "@/hooks/useAgentArtifacts"
import { useThreads } from "@/hooks/useThreads"

/** Share the authorized, user/graph-scoped preview cache across mention surfaces. */
export function useArtifactMention(
  id: () => string,
  fallback = () => "Attached file"
) {
  const { activeThreadId } = useThreads()
  const agentId = () => activeThreadId() ?? "main"
  const query = useAgentArtifactPreview(agentId, id)
  const data = () => (query.isSuccess ? query.data : undefined)
  const title = () =>
    data()?.artifact.title ||
    data()?.artifact.path?.split("/").pop() ||
    data()?.artifact.originalFilename ||
    fallback()
  return { agentId, query, data, title }
}
