import type { AgentArtifact } from "@/api/agentArtifacts"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import { isAudioArtifact } from "@/lib/artifactTypes"

type FileGraph = Pick<
  ActiveGraphState,
  "ready" | "kgID" | "canWrite" | "canAdminister"
>

const isWritable = (file: AgentArtifact, graph: FileGraph): boolean =>
  graph.ready &&
  graph.canWrite &&
  (file.kgId ?? "") === graph.kgID &&
  file.revision > 0

/** Moving changes the path, which a Ditto Code project's files depend on. */
export const canMoveFile = (file: AgentArtifact, graph: FileGraph): boolean =>
  isWritable(file, graph) && !file.metadata?.projectDir

/**
 * Whether a file can be renamed. The files of a Ditto Code project belong
 * together, so only the ones the file view can edit are renamed or deleted one
 * by one.
 */
export const canRenameFile = (file: AgentArtifact, graph: FileGraph): boolean =>
  isWritable(file, graph) && (file.editable || !file.metadata?.projectDir)

/** Only an admin can move a Space's recording to its Trash. */
export const canDeleteFile = (file: AgentArtifact, graph: FileGraph): boolean =>
  canRenameFile(file, graph) &&
  (!isAudioArtifact(file) || !graph.kgID || graph.canAdminister === true)
