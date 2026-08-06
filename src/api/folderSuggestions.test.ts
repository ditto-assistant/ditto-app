import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  acceptFolderMergeSuggestion,
  dismissFolderMergeSuggestion,
  listFolderMergeSuggestions,
} from "./folderSuggestions"

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

describe("folder suggestions API graph scope", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPIOrThrow.mockResolvedValue({ suggestions: [] })
  })

  it("pins list, accept, and dismiss to the exact canonical KG", async () => {
    const kg = "app_company%graph_owner"
    await listFolderMergeSuggestions(kg)
    await acceptFolderMergeSuggestion("suggestion/a", kg)
    await dismissFolderMergeSuggestion("suggestion/a", kg)

    expect(mockFetchDittoAPIOrThrow.mock.calls[0][0]).toBe(
      "/api/v5/artifact-folder-suggestions?kg=app_company%25graph_owner"
    )
    expect(mockFetchDittoAPIOrThrow.mock.calls[1][0]).toBe(
      "/api/v5/artifact-folder-suggestions/suggestion%2Fa/accept?kg=app_company%25graph_owner"
    )
    expect(mockFetchDittoAPIOrThrow.mock.calls[1][2]).toEqual({
      method: "POST",
    })
    expect(mockFetchDittoAPIOrThrow.mock.calls[2][0]).toBe(
      "/api/v5/artifact-folder-suggestions/suggestion%2Fa/dismiss?kg=app_company%25graph_owner"
    )
  })

  it("sends the explicit personal-Main sentinel", async () => {
    await listFolderMergeSuggestions("")
    expect(mockFetchDittoAPIOrThrow.mock.calls[0][0]).toBe(
      "/api/v5/artifact-folder-suggestions?kg="
    )
  })
})
