import { afterEach, describe, expect, it, vi } from "vitest"
import {
  dittoAPIRequestURL,
  fetchPdfPreviewBlob,
  isDittoAPIURL,
} from "./pdfPreview"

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

// DITTO-4048: shared-Space members (students, viewers) get an app-relative
// `/api/v5/.../content?kg=` URL instead of a presigned storage URL. Resolved
// against the page it pointed at the app host, which serves the SPA shell.
describe("Space member PDF content URLs", () => {
  const contentPath =
    "/api/v5/agents/main/artifacts/doc-1/content?kg=owner%2Fspace"

  it("sends a page-resolved content URL to the API host", async () => {
    const pageResolved = new URL(contentPath, window.location.href).href
    expect(dittoAPIRequestURL(contentPath)).toBe(
      `https://api.heyditto.ai${contentPath}`
    )
    expect(dittoAPIRequestURL(pageResolved)).toBe(
      `https://api.heyditto.ai${contentPath}`
    )
    authFetch.mockResolvedValueOnce(
      new Response("%PDF-1.7", {
        headers: { "Content-Type": "application/pdf" },
      })
    )
    const blob = await fetchPdfPreviewBlob(pageResolved)
    expect(blob.type).toBe("application/pdf")
    expect(authFetch).toHaveBeenCalledExactlyOnceWith(
      `https://api.heyditto.ai${contentPath}`,
      undefined
    )
  })

  it("re-roots native webview content paths on the API host", () => {
    vi.stubGlobal("window", {
      location: { href: "capacitor://localhost/files", origin: "null" },
    })
    expect(dittoAPIRequestURL(contentPath)).toBe(
      `https://api.heyditto.ai${contentPath}`
    )
  })

  it("leaves API-origin, storage and non-API app URLs untouched", () => {
    const apiURL = `https://api.heyditto.ai${contentPath}`
    expect(dittoAPIRequestURL(apiURL)).toBe(apiURL)
    expect(dittoAPIRequestURL("https://storage.example/doc.pdf")).toBe(
      "https://storage.example/doc.pdf"
    )
    expect(dittoAPIRequestURL("/assets/sample.pdf")).toBe("/assets/sample.pdf")
  })

  it("rejects an HTML page instead of handing it to pdf.js", async () => {
    authFetch.mockResolvedValueOnce(
      new Response("<!doctype html><title>Ditto</title>", {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
    )
    await expect(fetchPdfPreviewBlob(contentPath)).rejects.toThrow(
      "PDF request returned an HTML page"
    )
  })
})
