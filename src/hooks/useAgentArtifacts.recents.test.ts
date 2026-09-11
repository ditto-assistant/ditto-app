import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { v2ArtifactMatchesSource } from "@/components/v2/v2FilesState"
import { __recentArtifactToAgentArtifactForTest as adapt } from "@/hooks/useAgentArtifacts"

const row = (over: Record<string, unknown> = {}) =>
  ({
    id: "a1",
    userId: "me",
    agentId: "main",
    kgId: "",
    path: "notes/a.md",
    title: "A",
    artifactType: "markdown",
    fileType: "md",
    contentType: "text/markdown",
    originalFilename: "",
    downloadURL: "",
    previewURL: "",
    fileURL: "",
    storageKey: "",
    storageUid: "",
    fileId: "",
    jobID: "",
    projectDir: "",
    createdAt: "2026-09-10T00:00:00Z",
    updatedAt: "2026-09-10T00:00:00Z",
    revision: 1,
    sizeBytes: 4,
    totalLines: 1,
    editable: true,
    ...over,
  }) as never

describe("recents adapter source classification", () => {
  // The adapter filled sourceUserContentID: 0 for every row. The source filter
  // classifies on `typeof … === "number"`, so every file counted as
  // shared-with-Ditto: the Generated filter went empty and Shared returned
  // everything. An absent field must stay absent.
  it("leaves a generated markdown file classified as generated", () => {
    const artifact = adapt(row()) as AgentArtifact
    expect(artifact.sourceUserContentID).toBeUndefined()
    expect(v2ArtifactMatchesSource(artifact, "generated", "me")).toBe(true)
    expect(v2ArtifactMatchesSource(artifact, "shared-with-ditto", "me")).toBe(
      false
    )
  })

  it("still classifies a real upload as shared with Ditto", () => {
    const artifact = adapt(
      row({ originalFilename: "invoice.pdf", artifactType: "attachment" })
    ) as AgentArtifact
    expect(v2ArtifactMatchesSource(artifact, "shared-with-ditto", "me")).toBe(
      true
    )
    expect(v2ArtifactMatchesSource(artifact, "generated", "me")).toBe(false)
  })

  it("classifies another user's file as shared with me", () => {
    const artifact = adapt(row({ userId: "someone-else" })) as AgentArtifact
    expect(v2ArtifactMatchesSource(artifact, "shared-with-me", "me")).toBe(true)
  })

  // Presigned media URLs are carried through: the stored download_url expires,
  // so a tile rendered from it alone eventually 403s.
  it("carries the freshly presigned preview URL", () => {
    const artifact = adapt(
      row({
        previewURL: "https://signed.example/preview",
        downloadURL: "https://stored.example/old",
      })
    ) as AgentArtifact
    expect(artifact.previewURL).toBe("https://signed.example/preview")
  })

  it("lifts projectDir back into metadata", () => {
    const artifact = adapt(row({ projectDir: "apps/site" })) as AgentArtifact
    expect(artifact.metadata?.projectDir).toBe("apps/site")
  })
})

describe("artifact list cache updaters tolerate non-page entries", () => {
  // The @mention catalog caches a bare ARRAY under the same
  // ["agent-artifacts"] prefix these updaters sweep. Treating it as a page
  // dereferenced `page.items` on an array and threw inside setQueriesData,
  // which has no try/catch — so opening a file or saving one FAILED after the
  // server write had already succeeded.
  it("leaves an array cache entry untouched instead of throwing", async () => {
    const { QueryClient } = await import("@tanstack/solid-query")
    const { acknowledgeAgentArtifactSave } =
      await import("@/hooks/useAgentArtifacts")
    const client = new QueryClient()
    const mentionKey = [
      "agent-artifacts",
      "mentions",
      "main",
      "u1",
      "",
      200,
      "",
    ]
    const mentions = [{ id: "m1", path: "notes/a.md", title: "A" }]
    client.setQueryData(mentionKey, mentions)
    // A real list page alongside it, so the sweep is still proven to work.
    const pageKey = ["agent-artifacts", "main", "infinite"]
    client.setQueryData(pageKey, {
      items: [{ id: "a1", agentId: "main", title: "old", updatedAt: "" }],
      page: 1,
      pageSize: 10,
      total: 1,
    })

    const artifact = adapt(row({ id: "a1", title: "new" })) as AgentArtifact

    expect(() =>
      acknowledgeAgentArtifactSave(client, artifact, "u1", "")
    ).not.toThrow()
    // The array survived verbatim...
    expect(client.getQueryData(mentionKey)).toEqual(mentions)
    // ...and the genuine page was still updated in place.
    const updated = client.getQueryData(pageKey) as {
      items: { title: string }[]
    }
    expect(updated.items[0].title).toBe("new")
  })
})
