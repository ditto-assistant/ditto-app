import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createSharedFolder,
  deleteSharedFolder,
  getSharedFolder,
  getSharedFolderShareState,
  listSharedFolders,
  publishSharedFolder,
  resolveSharedFolderURL,
  SharedFolderSchema,
  unpublishSharedFolder,
  updateSharedFolder,
} from "./sharedFolders"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

vi.mock("@/lib/apiBase", () => ({
  getShareBaseURL: () => "https://share.heyditto.ai",
}))

describe("sharedFolders", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("normalizes published shared folder URLs to folder share routes", () => {
    expect(resolveSharedFolderURL("", "folder-share")).toBe(
      "https://share.heyditto.ai/f/folder-share"
    )
  })

  it("parses shared folder defaults", () => {
    const folder = SharedFolderSchema.parse({
      id: "folder-1",
      title: "Launch kit",
    })

    expect(folder).toMatchObject({
      id: "folder-1",
      title: "Launch kit",
      description: "",
      published: false,
      publicUrl: "",
      items: [],
    })
  })

  it("lists shared folders with pagination query params", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      items: [],
      page: 2,
      pageSize: 20,
      total: 0,
    })

    await listSharedFolders({ page: 2, pageSize: 20 })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders?page=2&pageSize=20")
  })

  it("reads one shared folder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      id: "folder-1",
      title: "Launch kit",
    })

    await getSharedFolder("folder-1")

    const [url] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders/folder-1")
  })

  it("creates a shared folder snapshot", async () => {
    const input = {
      title: "Launch kit",
      items: [{ artifactId: "artifact-1", agentId: "main", sortOrder: 0 }],
    }
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      id: "folder-1",
      title: input.title,
      items: [],
    })

    await createSharedFolder(input)

    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders")
    expect(options).toEqual({ method: "POST", body: input })
  })

  it("updates folder metadata and item set", async () => {
    const input = { title: "Updated kit", description: "Public assets" }
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      id: "folder-1",
      title: input.title,
    })

    await updateSharedFolder("folder-1", input)

    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders/folder-1")
    expect(options).toEqual({ method: "PATCH", body: input })
  })

  it("deletes a shared folder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

    await deleteSharedFolder("folder-1")

    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders/folder-1")
    expect(options).toEqual({ method: "DELETE" })
  })

  it("returns unpublished share state for missing share records", async () => {
    const error = new Error("HTTP 404: missing")
    mockFetchDittoAPIOrThrow.mockRejectedValue(error)

    await expect(getSharedFolderShareState("folder-1")).resolves.toMatchObject({
      folderId: "folder-1",
      published: false,
      publicUrl: "",
    })
  })

  it("publishes a shared folder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      folderId: "folder-1",
      shareId: "share-1",
      published: true,
    })

    const result = await publishSharedFolder("folder-1")

    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders/folder-1/share")
    expect(options).toEqual({ method: "PUT" })
    expect(result.publicUrl).toBe("https://share.heyditto.ai/f/share-1")
  })

  it("unpublishes a shared folder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(undefined)

    await unpublishSharedFolder("folder-1")

    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/shared-folders/folder-1/share")
    expect(options).toEqual({ method: "DELETE" })
  })
})
