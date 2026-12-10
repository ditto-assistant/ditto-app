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

export const fetchPdfPreviewBlob = async (
  url: string,
  signal?: AbortSignal
) => {
  const init = signal ? { signal } : undefined
  const response = isDittoAPIURL(url)
    ? await fetchWithDittoHeaders(url, init)
    : await fetch(url, init)

  if (!response.ok) {
    throw new Error(`PDF request failed with ${response.status}`)
  }

  const blob = await response.blob()
  return blob.type === "application/pdf"
    ? blob
    : blob.slice(0, blob.size, "application/pdf")
}
