import { afterEach, describe, expect, it, vi } from "vitest"
import { isRefreshableStorageURL, refreshStorageURL } from "./storageRefresh"

const { fetchDittoAPIOrThrow } = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow,
}))

vi.mock("@/lib/pdfPreview", () => ({
  isDittoAPIURL: (url: string) =>
    url.startsWith("/") || url.startsWith("https://api.heyditto.ai/"),
}))

describe("storageRefresh", () => {
  afterEach(() => {
    fetchDittoAPIOrThrow.mockReset()
  })

  it("identifies remote HTTP(S) storage URLs and excludes API, blob, and data URLs", () => {
    expect(
      isRefreshableStorageURL(
        "https://s3.hippius.com/ditto/u1/attachments/report.pdf?X-Amz-Signature=old"
      )
    ).toBe(true)
    expect(
      isRefreshableStorageURL("https://api.heyditto.ai/api/v5/sealed-objects/t")
    ).toBe(false)
    expect(
      isRefreshableStorageURL("/api/v5/agents/main/artifacts/1/content")
    ).toBe(false)
    expect(isRefreshableStorageURL("blob:https://app.heyditto.ai/123")).toBe(
      false
    )
    expect(
      isRefreshableStorageURL("data:application/pdf;base64,JVBERi0=")
    ).toBe(false)
    expect(isRefreshableStorageURL("")).toBe(false)
  })

  it("posts the expired URL to /api/v5/storage/refresh-url", async () => {
    const expired =
      "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=old"
    const fresh = {
      url: "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=new",
      expiresAt: "2026-12-09T12:00:00Z",
    }
    fetchDittoAPIOrThrow.mockResolvedValueOnce(fresh)
    const controller = new AbortController()

    const result = await refreshStorageURL(expired, {
      signal: controller.signal,
    })

    expect(result).toEqual(fresh)
    expect(fetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [pathFn, _schema, init] = fetchDittoAPIOrThrow.mock.calls[0]
    expect(pathFn("u1")).toBe("/api/v5/storage/refresh-url")
    expect(init).toEqual({
      method: "POST",
      body: { url: expired },
      signal: controller.signal,
    })
  })
})
