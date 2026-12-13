import { beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import {
  discussionEntry,
  discussionPath,
  discussionPrompt,
  postDiscussion,
  readDiscussion,
} from "./discussionNotes"

const api = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  share: vi.fn(),
}))
vi.mock("@/api/agentArtifacts", () => ({
  listAgentArtifactsPage: api.list,
  readAgentArtifact: api.read,
  createAgentArtifact: api.create,
  updateAgentArtifactContent: api.update,
}))
vi.mock("@/api/artifactShares", () => ({
  getAgentArtifactShareState: api.share,
}))
const scope = { kg: "company", fileId: "document" }
const user = { uid: "author" } as User
const file = {
  id: "notes",
  agentId: "main",
  kgId: scope.kg,
  path: discussionPath(scope.fileId),
  artifactType: "markdown",
  revision: 3,
  metadata: { origin: "space-file-discussion", sourceArtifactId: scope.fileId },
}
const current = { id: file.id, revision: 3, content: "previous" }
beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue({ total: 1, items: [file] })
  api.read.mockResolvedValue({
    artifact: file,
    revision: 3,
    content: current.content,
  })
  api.share.mockResolvedValue({ published: false })
})

describe("Space discussion", () => {
  it("looks up only the exact scoped file and avoids reloading unchanged content", async () => {
    expect(await readDiscussion(scope)).toEqual(current)
    expect(api.list).toHaveBeenCalledWith("main", {
      kg: "company",
      path: "Discussions/document.md",
      compact: true,
      pageSize: 2,
    })
    expect(api.read).toHaveBeenCalledWith("main", "notes", "company")
    expect(await readDiscussion(scope, current)).toBe(current)
    expect(api.read).toHaveBeenCalledTimes(1)
  })
  it("never treats an unrelated or duplicate file as the discussion", async () => {
    for (const page of [
      { total: 2, items: [file, file] },
      { total: 1, items: [{ ...file, kgId: "elsewhere" }] },
      { total: 1, items: [{ ...file, metadata: {} }] },
    ]) {
      api.list.mockResolvedValueOnce(page)
      await expect(readDiscussion(scope)).rejects.toThrow()
    }
    expect(api.read).not.toHaveBeenCalled()
  })
  it("rejects truncated, wrapped and mismatched read results", async () => {
    for (const extra of [
      { truncated: true },
      { logicalLineWrapping: true },
      { artifact: { ...file, id: "different" } },
    ]) {
      api.read.mockResolvedValueOnce({ artifact: file, revision: 1, ...extra })
      await expect(readDiscussion(scope)).rejects.toThrow()
    }
  })
  it("creates a separate file and leaves its parent document alone", async () => {
    api.list.mockResolvedValue({ total: 0, items: [] })
    const empty = await readDiscussion(scope)
    await postDiscussion(scope, user, empty, "entry", "Plan", () => true)
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kg: scope.kg,
        path: file.path,
        metadata: file.metadata,
        content: "entry",
      }),
      { user }
    )
    expect(api.update).not.toHaveBeenCalled()
  })
  it("sends an exact revision and never retries a racing post", async () => {
    api.update.mockRejectedValue(new Error("conflict"))
    await expect(
      postDiscussion(scope, user, current, "next", "Plan", () => true)
    ).rejects.toThrow("conflict")
    expect(api.update).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledWith(
      {
        kg: "company",
        agentId: "main",
        artifactId: "notes",
        baseRevision: 3,
        requireUnpublished: true,
        content: "next\n\nprevious",
      },
      { user }
    )
    expect(api.create).not.toHaveBeenCalled()
  })
  it("blocks posts after a scope change, a published discussion, or an invalid revision", async () => {
    let writable = true
    api.share.mockImplementationOnce(async () => {
      writable = false
      return { published: false }
    })
    await expect(
      postDiscussion(scope, user, current, "next", "Plan", () => writable)
    ).rejects.toThrow()
    api.share.mockResolvedValueOnce({ published: true })
    await expect(
      postDiscussion(scope, user, current, "next", "Plan", () => true)
    ).rejects.toThrow()
    await expect(
      postDiscussion(
        scope,
        user,
        { ...current, revision: 0 },
        "next",
        "Plan",
        () => true
      )
    ).rejects.toThrow()
    expect(api.update).not.toHaveBeenCalled()
  })
  it("keeps reply text inert and under the markdown line budget", () => {
    const note = discussionEntry(
      "### Alice\n",
      2,
      "<img>\n\n### Hi\n" + "🌈".repeat(1200),
      "2026-12-12"
    )
    expect(note).toContain("### Alice · 2026-12-12 · v2\n\n    <img>")
    expect(note).toContain("    ### Hi")
    for (const line of note.split("\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThan(2000)
  })
  it("excludes truncated executable scripts but preserves embedded JSON", () => {
    const source =
      '<script type="application/json">{"team":"A"}</script><script>runtime()'
    const prompt = discussionPrompt("Explain", source, "", true, "", true)
    expect(JSON.parse(prompt).document.text).toBe(
      '<script type="application/json">{"team":"A"}</script>'
    )
  })
  it("omits an incomplete script start tag from a truncated document", () => {
    const prompt = discussionPrompt(
      "Explain",
      'text<script type="module" src="/x.js" ',
      "",
      true,
      "",
      true
    )
    expect(JSON.parse(prompt).document.text).toBe("text")
  })
  it("budgets JSON escapes in excerpts", () => {
    const prompt = discussionPrompt(
      "Explain",
      '"'.repeat(115000),
      String.fromCharCode(1).repeat(12000),
      false,
      ""
    )
    expect(JSON.parse(prompt).document.partial).toBe(true)
    expect(new TextEncoder().encode(prompt).length).toBeLessThan(140000)
  })
  it("keeps data, removes scripts, and bounds context for a large map", () => {
    const prompt = discussionPrompt(
      "Which teams?",
      '<script>large bundle</script><script type="application/json">{"teams":["A"]}</script>' +
        "界".repeat(50000),
      "hello",
      true,
      "last"
    )
    const data = JSON.parse(prompt)
    expect(data.document.text).toContain('"teams"')
    expect(data.document.text).not.toContain("large bundle")
    expect(data.document.partial).toBe(true)
    expect(data.document.text).not.toContain("\uFFFD")
    expect(data.latestDiscussion.text).toBe("hello")
    expect(new TextEncoder().encode(prompt).length).toBeLessThan(200000)
  })
})
