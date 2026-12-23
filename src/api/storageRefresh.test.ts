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

  it("identifies known storage or presigned URLs and excludes third-party, API, blob, and data URLs", () => {
    expect(
      isRefreshableStorageURL(
        "https://s3.hippius.com/ditto/u1/attachments/report.pdf?X-Amz-Signature=old"
      )
    ).toBe(true)
    expect(
      isRefreshableStorageURL(
        "https://s3.us-west-004.backblazeb2.com/ditto/u1/attachments/report.pdf"
      )
    ).toBe(true)
    expect(
      isRefreshableStorageURL(
        "https://custom-hippius.example.com/u1/attachments/report.pdf?X-Amz-Signature=old"
      )
    ).toBe(true)
    expect(isRefreshableStorageURL("https://example.com/public.pdf")).toBe(
      false
    )
    expect(
      isRefreshableStorageURL(
        "https://app.example.com/reset?sig=secret&se=2026-12-10T00%3A00%3A00Z"
      )
    ).toBe(false)
    expect(
      isRefreshableStorageURL("https://example.com/docs/report.pdf?page=2")
    ).toBe(false)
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
