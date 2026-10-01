import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { BookmarkArtifactBody } from "./ArtifactsModal"

const memoryReads = vi.hoisted(() => ({
  bookmarked: vi.fn(),
  bySourcePair: vi.fn(),
}))

vi.mock("@/api/getSingleMemory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/getSingleMemory")>()),
  fetchBookmarkedMemory: memoryReads.bookmarked,
  fetchMemoryBySourcePairID: memoryReads.bySourcePair,
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <p>{props.children}</p>,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [], sidebarAgents: () => [] }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// A bookmark in an encrypted graph carries no copy of the exchange, so its body
// is read from the memory pair.
const sealedBookmark = {
  id: "bookmark-1",
  agentId: "main",
  kgId: "app_team_owner",
  path: "bookmarks/pair-1.bookmark",
  title: "Saved conversation",
  artifactType: "bookmark",
  fileType: "bookmark",
  contentType: "application/x-ditto-bookmark",
  sourcePairID: "11111111-1111-4111-8111-111111111111",
  metadata: { conversationId: "pair-1" },
  revision: 1,
} as unknown as AgentArtifact

describe("BookmarkArtifactBody", () => {
  it("renders the exchange read from the memory pair", async () => {
    const pair = {
      input: [{ type: "text", content: "What did we decide?" }],
      output: [{ type: "text", content: "Ship on Friday." }],
    }
    memoryReads.bookmarked.mockResolvedValue(pair)
    memoryReads.bySourcePair.mockResolvedValue(pair)
    render(() => <BookmarkArtifactBody artifact={sealedBookmark} />)
    expect(await screen.findByText("Ship on Friday.")).toBeTruthy()
    expect(screen.getByText("What did we decide?")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  // A failed read is not an empty bookmark: the pair is there, only the read
  // failed (a revoked share, a key that could not be opened).
  it("shows a failed pair read as a failure, not as a bookmark with nothing saved", async () => {
    const failure = new Error("failed to read memory")
    memoryReads.bookmarked.mockRejectedValue(failure)
    memoryReads.bySourcePair.mockRejectedValue(failure)
    render(() => <BookmarkArtifactBody artifact={sealedBookmark} />)
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByText("Couldn't open this bookmark")).toBeTruthy()
    expect(screen.queryByText("Bookmark metadata unavailable")).toBeNull()
  })
})
