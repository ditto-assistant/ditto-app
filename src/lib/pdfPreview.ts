import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

/** Same-origin or API-origin URLs need Ditto auth headers; storage URLs must not get them. */
export const isDittoAPIURL = (url: string): boolean => {
  if (typeof window === "undefined") return false

  try {
    const pageURL = new URL(window.location.href)
    const normalized = url.replace(/[\t\n\r]/g, "")
    const targetURL = new URL(normalized, pageURL)
    // Resolve before comparing: URL parsing normalizes slashes and controls.
    // Native webviews also use app-relative API paths (capacitor://localhost).
    if (
      normalized.startsWith("/") &&
      !/^[/\\]{2}/.test(normalized) &&
      targetURL.protocol === pageURL.protocol &&
      targetURL.host === pageURL.host
    )
      return true
    if (targetURL.protocol !== "http:" && targetURL.protocol !== "https:")
      return false
    const apiURL = new URL(getAPIBaseURL(), window.location.href)
    return (
      targetURL.origin === window.location.origin ||
      targetURL.origin === apiURL.origin
    )
  } catch {
    return false
  }
}

/**
 * Where an authenticated Ditto API request must actually go. Shared-Space
 * members receive app-relative `/api/...` content URLs (DITTO-4048); once a
 * caller resolves one against the page (`https://app.heyditto.ai/api/...` or
 * `capacitor://localhost/api/...`) it points at the app host, which answers
 * with the SPA shell instead of the file. Re-root those on the API base.
 */
export const dittoAPIRequestURL = (url: string): string => {
  if (!isDittoAPIURL(url)) return url
  try {
    const pageURL = new URL(window.location.href)
    const targetURL = new URL(url.replace(/[\t\n\r]/g, ""), pageURL)
    const apiURL = new URL(getAPIBaseURL(), pageURL)
    if (targetURL.origin === apiURL.origin) return targetURL.href
    const onAppHost =
      targetURL.protocol === pageURL.protocol && targetURL.host === pageURL.host
    if (!onAppHost || !targetURL.pathname.startsWith("/api/")) return url
    return `${apiURL.origin}${targetURL.pathname}${targetURL.search}`
  } catch {
    return url
  }
}

export const fetchPdfPreviewBlob = async (
  url: string,
  signal?: AbortSignal
) => {
  const init = signal ? { signal } : undefined
  const response = isDittoAPIURL(url)
    ? await fetchWithDittoHeaders(dittoAPIRequestURL(url), init)
    : await fetch(url, init)

  if (!response.ok) {
    throw new Error(`PDF request failed with ${response.status}`)
  }
  // An SPA shell or error page relabeled as a PDF only surfaces later as an
  // opaque pdf.js parse error; fail here so callers can use their fallback.
  if (/^text\/html\b/i.test(response.headers.get("Content-Type") ?? "")) {
    throw new Error("PDF request returned an HTML page")
  }

  const blob = await response.blob()
  return blob.type === "application/pdf"
    ? blob
    : blob.slice(0, blob.size, "application/pdf")
}
