import type { AgentArtifact } from "@/api/agentArtifacts"
import { isDocxArtifact } from "@/lib/artifactTypes"

export function findDocxJobArtifact(artifacts: AgentArtifact[]) {
  return artifacts.find(isDocxArtifact)
}

/**
 * Whether Files has a project this run worked in. A run that made no files has
 * none, and every Ditto Code task shares one agent, so the agent alone would
 * point at other tasks' projects.
 */
export function jobHasProject(
  agentId: string | undefined,
  projects: readonly { projectDir: string; agentId: string }[],
  artifacts: readonly Pick<AgentArtifact, "metadata">[]
): boolean {
  const owner = agentId?.trim() || "main"
  const dirs = new Set(
    artifacts.map((artifact) => artifact.metadata?.projectDir)
  )
  return projects.some(
    (project) =>
      (project.agentId.trim() || "main") === owner &&
      dirs.has(project.projectDir)
  )
}
