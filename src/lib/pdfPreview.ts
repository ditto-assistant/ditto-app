import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const shouldFetchWithDittoHeaders = (url: string) => {
  if (url.startsWith("/")) return true
  if (typeof window === "undefined") return false

  try {
    const targetURL = new URL(url, window.location.href)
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
  const response = shouldFetchWithDittoHeaders(url)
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
