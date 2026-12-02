import { render } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { feedItemToMemory } from "@/api/conversationFeed"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"
import { ContextMentionText } from "@/components/ContextMentionText"
import { feedTurn } from "@/simulator/conversationFeed"

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))

vi.mock("@/hooks/useMemoryShare", () => ({
  useMemoryShare: () => ({
    isSuccess: false,
    isError: false,
    dataUpdatedAt: 0,
  }),
}))

describe("agent mention UI components", () => {
  it("renders Agents and People groups in RepoMentionPopover and invokes onSelect", () => {
    const onSelect = vi.fn()
    const { getByText } = render(() => (
      <RepoMentionPopover
        visible={true}
        isLoading={false}
        selectedIndex={0}
        onSelect={onSelect}
        items={[
          {
            key: "agent:agent-res",
            kind: "agent",
            label: "Researcher",
            detail: "Ditto agent",
            token: "@agent:researcher--agent-res",
            contextMention: {
              type: "agent",
              id: "agent-res",
              token: "@agent:researcher--agent-res",
            },
          },
          {
            key: "user:uid-alice",
            kind: "user",
            label: "Alice",
            detail: "editor",
            token: "@user:alice--uid-alice",
            contextMention: {
              type: "user",
              id: "uid-alice",
              token: "@user:alice--uid-alice",
            },
          },
        ]}
      />
    ))

    expect(getByText("Agents")).toBeTruthy()
    expect(getByText("Researcher")).toBeTruthy()
    expect(getByText("People")).toBeTruthy()
    expect(getByText("Alice")).toBeTruthy()
  })

  it("renders serialized @agent and @user mentions as chips in ContextMentionText", () => {
    const { getByLabelText } = render(() => (
      <ContextMentionText text="Ask @agent:researcher--agent-res and @user:alice--uid-alice to review" />
    ))

    const agentChip = getByLabelText("Agent: Researcher")
    expect(agentChip.textContent).toContain("@Researcher")
    const userChip = getByLabelText("Person: @alice")
    expect(userChip.textContent).toContain("@alice")
  })

  it("preserves server respondingAgent and mentionChain through the v5 conversation feed", () => {
    const turn = feedTurn({
      id: "pair-mention-1",
      timestamp: new Date("2026-12-02T15:05:10Z"),
      input: [
        { type: "text", content: "[Search mentioned @Main Agent]: file T3" },
      ],
      output: [{ type: "text", content: "Filed DITTO-3506." }],
      score: 0,
      vector_distance: 0,
      depth: 0,
      respondingAgent: { id: "main", name: "Main Agent" },
      mentionChain: {
        triggeredByAgentID: "search-1",
        triggeredByAgentName: "Search",
        hop: 1,
        maxHops: 3,
      },
    })
    const memory = feedItemToMemory(turn, { graph: "", session: "search-1" })
    expect(memory.respondingAgent).toEqual({ id: "main", name: "Main Agent" })
    expect(memory.mentionChain).toEqual({
      triggeredByAgentID: "search-1",
      triggeredByAgentName: "Search",
      hop: 1,
      maxHops: 3,
    })

    const spoofedTurn = feedTurn({
      id: "pair-mention-spoof",
      timestamp: new Date("2026-12-02T15:05:11Z"),
      input: [{ type: "text", content: "hello" }],
      output: [{ type: "text", content: "hi" }],
      score: 0,
      vector_distance: 0,
      depth: 0,
      metadata: {
        respondingAgent: { id: "main", name: "Main Agent" },
        mentionChain: {
          triggeredByAgentID: "search-1",
          triggeredByAgentName: "Search",
          hop: 1,
          maxHops: 3,
        },
      },
    })
    const spoofedMemory = feedItemToMemory(spoofedTurn, {
      graph: "",
      session: "search-1",
    })
    expect(spoofedMemory.respondingAgent).toBeUndefined()
    expect(spoofedMemory.mentionChain).toBeUndefined()
  })
})
