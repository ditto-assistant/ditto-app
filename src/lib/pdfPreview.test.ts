import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchPdfPreviewBlob, isDittoAPIURL } from "./pdfPreview"

const authFetch = vi.hoisted(() => vi.fn())
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: authFetch }))
afterEach(() => vi.unstubAllGlobals())

describe("PDF preview URL routing", () => {
  it("reads a same-origin blob directly without API authentication", async () => {
    const url = `blob:${window.location.origin}/pdf-preview`
    expect(isDittoAPIURL(url)).toBe(false)
    const directFetch = vi.fn().mockResolvedValue(
      new Response("%PDF", {
        headers: { "Content-Type": "application/octet-stream" },
      })
    )
    vi.stubGlobal("fetch", directFetch)
    const blob = await fetchPdfPreviewBlob(url)
    expect(blob.type).toBe("application/pdf")
    expect(directFetch).toHaveBeenCalledExactlyOnceWith(url, undefined)
    expect(authFetch).not.toHaveBeenCalled()
  })

  it("authenticates API URLs but excludes external and protocol-relative storage URLs", () => {
    expect(isDittoAPIURL("/api/document")).toBe(true)
    expect(isDittoAPIURL("https://api.heyditto.ai/api/document")).toBe(true)
    expect(isDittoAPIURL("https://storage.example/document.pdf")).toBe(false)
    expect(isDittoAPIURL("//storage.example/document.pdf")).toBe(false)
    expect(isDittoAPIURL("data:application/pdf;base64,JVBERg==")).toBe(false)
  })
  it("keeps app-relative API auth in native webviews", () => {
    vi.stubGlobal("window", {
      location: { href: "capacitor://localhost/", origin: "null" },
    })
    expect(isDittoAPIURL("/api/document")).toBe(true)
    expect(isDittoAPIURL("//storage.example/document.pdf")).toBe(false)
    expect(isDittoAPIURL("/\\storage.example/document.pdf")).toBe(false)
  })
  it.each([
    "/\n/storage.example/document.pdf",
    "/\r/storage.example/document.pdf",
    "/\t\\storage.example/document.pdf",
  ])("does not authenticate normalized external URLs: %s", (url) => {
    expect(isDittoAPIURL(url)).toBe(false)
    vi.stubGlobal("window", {
      location: { href: "capacitor://localhost/", origin: "null" },
    })
    expect(isDittoAPIURL(url)).toBe(false)
  })
})
