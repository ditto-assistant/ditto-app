import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

/** Same-origin or API-origin URLs need Ditto auth headers; storage URLs must not get them. */
export const isDittoAPIURL = (url: string): boolean => {
  // Native webviews also use app-relative API paths (capacitor://localhost).
  if (url.startsWith("/") && !/^[/\\]{2}/.test(url)) return true
  if (typeof window === "undefined") return false

  try {
    const targetURL = new URL(url, window.location.href)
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

export const fetchPdfPreviewBlob = async (url: string) => {
  const response = isDittoAPIURL(url)
    ? await fetchWithDittoHeaders(url)
    : await fetch(url)

  if (!response.ok) {
    throw new Error(`PDF request failed with ${response.status}`)
  }

  const blob = await response.blob()
  return blob.type === "application/pdf"
    ? blob
    : blob.slice(0, blob.size, "application/pdf")
}
