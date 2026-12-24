import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDeleteAgentArtifact } from "./useAgentArtifacts"

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  deleteAgentArtifact: mocks.remove,
}))

describe("useDeleteAgentArtifact messages", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    })
    mocks.remove.mockReset()
    mocks.success.mockReset()
    mocks.error.mockReset()
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.restoreAllMocks()
  })

  const renderMutation = () => {
    let mutation!: ReturnType<typeof useDeleteAgentArtifact>
    const Harness = () => {
      mutation = useDeleteAgentArtifact()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    return mutation
  }

  it("calls a deleted file a file", async () => {
    mocks.remove.mockResolvedValue(undefined)
    await renderMutation().mutate({ agentId: "main", artifactId: "file-1" })
    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("File deleted")
    )
  })

  it("calls a file that could not be deleted a file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.remove.mockRejectedValue(new Error("offline"))
    await expect(
      renderMutation().mutate({ agentId: "main", artifactId: "file-1" })
    ).rejects.toThrow("offline")
    expect(mocks.error).toHaveBeenCalledWith("Failed to delete file")
  })
})
