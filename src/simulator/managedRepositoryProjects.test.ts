import { afterEach, describe, expect, it } from "vitest"
import { z } from "zod"
import {
  fetchDittoAPI,
  simulatorArtifactsSnapshot,
  updateSimulatorArtifacts,
} from "./mockFetchDittoAPI"

const original = [...simulatorArtifactsSnapshot()]
afterEach(() => updateSimulatorArtifacts(() => [...original]))

describe("managed repository project projections", () => {
  it.each([
    ["isRepoArchive", "/api/v5/artifacts/projects"],
    ["isRepoPlaceholder", "/api/v5/artifacts/projects"],
    ["isRepoArchive", "/api/v5/agents/main/projects"],
    ["isRepoPlaceholder", "/api/v5/agents/main/projects"],
  ])("keeps a singleton %s at %s", async (kind, path) => {
    const base = original[0]
    updateSimulatorArtifacts(() => [
      {
        ...base,
        id: "repo",
        agentId: "main",
        path: "code-repositories/job/repo.zip",
        metadata: {
          projectDir: "repository",
          projectType: "code",
          [kind]: true,
        },
      },
      {
        ...base,
        id: "note",
        agentId: "main",
        path: "notes/note.md",
        metadata: { projectDir: "notes" },
      },
    ])
    const result = await fetchDittoAPI(
      path,
      z.object({
        projects: z.array(
          z.object({ projectDir: z.string(), fileCount: z.number() })
        ),
      })
    )
    expect(result.err).toBeUndefined()
    expect(result.ok?.projects).toEqual([
      { projectDir: "repository", fileCount: 1 },
    ])
  })
})
