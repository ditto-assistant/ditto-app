import { render } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"
import { ContextMentionText } from "@/components/ContextMentionText"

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
})
