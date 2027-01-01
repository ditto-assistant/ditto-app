import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readRecentFiles, recordRecentFile } from "@/lib/recentFiles"
import { forgetStoredWorkbook } from "@/components/workbook/workbookDrafts"
import { useDeleteAgentArtifact } from "./useAgentArtifacts"

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  retain: vi.fn(),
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

vi.mock("@/api/spaceRetention", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/spaceRetention")>()),
  changeRetainedFile: mocks.retain,
}))

vi.mock("@/components/workbook/workbookDrafts", () => ({
  forgetStoredWorkbook: vi.fn(),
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
    localStorage.clear()
  })

  const renderMutation = (
    options?: Parameters<typeof useDeleteAgentArtifact>[0]
  ) => {
    let mutation!: ReturnType<typeof useDeleteAgentArtifact>
    const Harness = () => {
      mutation = useDeleteAgentArtifact(options)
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

  it("calls a removed bookmark a bookmark", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const bookmark = { agentId: "main", artifactId: "b-1", bookmark: true }
    mocks.remove.mockResolvedValueOnce(undefined)
    await renderMutation().mutate(bookmark)
    expect(mocks.success).toHaveBeenCalledWith("Bookmark removed")

    mocks.remove.mockRejectedValueOnce(new Error("offline"))
    await expect(renderMutation().mutate(bookmark)).rejects.toThrow("offline")
    expect(mocks.error).toHaveBeenLastCalledWith(
      "Couldn't remove the bookmark. Try again."
    )

    mocks.remove.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await expect(renderMutation().mutate(bookmark)).rejects.toThrow()
    expect(mocks.error).toHaveBeenLastCalledWith(
      "Couldn't remove the bookmark. Check your connection and try again."
    )
  })

  it("drops only a file that was really deleted from the opened files", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const opened = () =>
      readRecentFiles("user-a", "").map((entry) => entry.artifactId)
    recordRecentFile("user-a", "", { agentId: "main", id: "file-1" })
    recordRecentFile("user-a", "", { agentId: "main", id: "file-2" })

    mocks.remove.mockRejectedValueOnce(new Error("offline"))
    await expect(
      renderMutation().mutate({ agentId: "main", artifactId: "file-1" })
    ).rejects.toThrow("offline")
    expect(opened()).toEqual(["file-2", "file-1"])

    mocks.remove.mockResolvedValue(undefined)
    await renderMutation().mutate({ agentId: "main", artifactId: "file-1" })
    await waitFor(() => expect(opened()).toEqual(["file-2"]))
  })

  it("forgets this browser's copy of a spreadsheet only once it is deleted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const sheet = { agentId: "main", artifactId: "sheet-1" }
    vi.mocked(forgetStoredWorkbook).mockClear()
    mocks.remove.mockRejectedValueOnce(new Error("offline"))
    await expect(renderMutation().mutate(sheet)).rejects.toThrow("offline")
    expect(forgetStoredWorkbook).not.toHaveBeenCalled()

    mocks.remove.mockResolvedValue(undefined)
    await renderMutation().mutate(sheet)
    expect(forgetStoredWorkbook).toHaveBeenCalledWith("user-a", "", "sheet-1", {
      keepUnsaved: false,
    })

    // A Space moves the file to Trash, from where it can come back.
    mocks.retain.mockResolvedValue(undefined)
    await renderMutation().mutate({
      ...sheet,
      kg: "app_team",
      retention: { uid: "user-a", revision: 2 },
    })
    expect(forgetStoredWorkbook).toHaveBeenLastCalledWith(
      "user-a",
      "app_team",
      "sheet-1",
      { keepUnsaved: true }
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

  it("hands a failure to the caller instead of a toast", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.remove.mockRejectedValue(new Error("offline"))
    const onFailure = vi.fn()
    await expect(
      renderMutation({ onFailure }).mutate({
        agentId: "main",
        artifactId: "file-1",
      })
    ).rejects.toThrow("offline")
    expect(onFailure).toHaveBeenCalledWith("Failed to delete file")
    expect(mocks.error).not.toHaveBeenCalled()
  })
})
