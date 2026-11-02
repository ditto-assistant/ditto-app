import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  existsData: undefined as boolean | undefined,
  existsSuccess: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useDeleteAgentArtifact: () => ({
    isPending: false,
    mutate: mocks.mutate,
  }),
  useAgentArtifactExists: () => ({
    get data() {
      return mocks.existsData
    },
    get isSuccess() {
      return mocks.existsSuccess
    },
  }),
}))

import { ArtifactDeleteApprovalCard } from "./ArtifactDeleteApprovalCard"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const proposal = {
  kind: "artifact_delete_proposal" as const,
  status: "awaiting_confirmation",
  message: "",
  spec: {
    agentId: "agent-1",
    artifactId: "artifact-1",
    kg: "",
    path: "docs/redundant.md",
    title: "Redundant notes",
    fileType: "markdown",
    revision: 3,
    sourceToolCallId: "call-1",
  },
}

describe("ArtifactDeleteApprovalCard", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.existsData = undefined
    mocks.existsSuccess = false
  })

  it("renders the Delete button while the artifact still exists", () => {
    mocks.existsData = true
    mocks.existsSuccess = true
    render(withQuery(() => <ArtifactDeleteApprovalCard proposal={proposal} />))
    expect(screen.getByRole("button", { name: /^delete$/i })).toBeTruthy()
    expect(screen.getByText("docs/redundant.md")).toBeTruthy()
    expect(screen.getByText(/only tapping delete removes/i)).toBeTruthy()
  })

  it("self-heals to the terminal state when the artifact is already gone", async () => {
    mocks.existsData = false
    mocks.existsSuccess = true
    render(withQuery(() => <ArtifactDeleteApprovalCard proposal={proposal} />))
    await waitFor(() =>
      expect(screen.getByText(/deleted from your workspace/i)).toBeTruthy()
    )
    expect(screen.queryByRole("button", { name: /^delete$/i })).toBeNull()
  })

  it("stays pending when the existence probe fails", () => {
    // Probe error → isSuccess false. The card must not claim the artifact is
    // gone just because the check could not complete.
    render(withQuery(() => <ArtifactDeleteApprovalCard proposal={proposal} />))
    expect(screen.getByRole("button", { name: /^delete$/i })).toBeTruthy()
  })

  it("deletes with the proposal's agent, artifact, and workspace scope", async () => {
    mocks.mutate.mockResolvedValue(undefined)
    render(withQuery(() => <ArtifactDeleteApprovalCard proposal={proposal} />))
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({
      agentId: "agent-1",
      artifactId: "artifact-1",
      kg: "",
    })
    await waitFor(() =>
      expect(screen.getByText(/deleted from your workspace/i)).toBeTruthy()
    )
  })

  it("keeping the artifact deletes nothing", () => {
    render(withQuery(() => <ArtifactDeleteApprovalCard proposal={proposal} />))
    fireEvent.click(screen.getByRole("button", { name: /keep/i }))
    flush()
    expect(screen.getByText(/dismissed — nothing was deleted/i)).toBeTruthy()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })
})
