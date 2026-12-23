import type { AgentArtifact } from "@/api/agentArtifacts"
import { isDocxArtifact } from "@/lib/artifactTypes"

export function findDocxJobArtifact(artifacts: AgentArtifact[]) {
  return artifacts.find(isDocxArtifact)
}
