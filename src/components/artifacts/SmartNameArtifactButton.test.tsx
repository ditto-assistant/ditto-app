import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
const state = vi.hoisted(() => ({ isPending: false, mutate: vi.fn() }))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useSmartNameAgentArtifact: () => state,
}))
import { SmartNameArtifactButton } from "./SmartNameArtifactButton"
const artifact = {
  id: "file-1",
  agentId: "agent-2",
  kgId: "shared-graph",
} as AgentArtifact

describe("SmartNameArtifactButton", () => {
  beforeEach(() => {
    state.isPending = false
    state.mutate.mockReset()
  })
  it("names the selected file in its own agent and graph", () => {
    render(() => <SmartNameArtifactButton artifact={artifact} />)
    fireEvent.click(screen.getByRole("button", { name: "Smart name" }))
    expect(state.mutate).toHaveBeenCalledWith({
      artifactId: "file-1",
      agentId: "agent-2",
      kg: "shared-graph",
    })
  })
  it("blocks duplicate requests while naming", () => {
    state.isPending = true
    render(() => <SmartNameArtifactButton artifact={artifact} />)
    expect(screen.getByRole("button", { name: "Naming…" })).toBeDisabled()
  })
  it("does not rename over an unsaved edit", () => {
    render(() => <SmartNameArtifactButton artifact={artifact} disabled />)
    expect(screen.getByRole("button", { name: "Smart name" })).toBeDisabled()
  })
})
