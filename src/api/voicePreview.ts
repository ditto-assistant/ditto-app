import { fetchWithDittoHeaders } from "@/lib/fetch"

export async function requestVoicePreview(
  voice: string,
  text: string,
  signal?: AbortSignal
): Promise<{ audioUrl: string }> {
  const params = new URLSearchParams({ voice, text })
  const res = await fetchWithDittoHeaders(
    (userID) =>
      `/api/v3/users/${encodeURIComponent(userID)}/voices/preview?${params.toString()}`,
    {
      method: "GET",
      headers: { Accept: "*/*" },
      signal,
    }
  )

  if (res.status === 401) {
    throw new Error("User not authenticated")
  }

  if (!res.ok) {
    const contentType = res.headers.get("content-type") || ""
    if (contentType.includes("application/json")) {
      const data = await res.json().catch(() => null)
      const message = data?.error || data?.message || `HTTP ${res.status}`
      throw new Error(`Voice preview failed: ${message}`)
    }
    throw new Error(`Voice preview failed: HTTP ${res.status}`)
  }

  const contentType = res.headers.get("content-type") || ""
  if (contentType.includes("audio/")) {
    const blob = await res.blob()
    return { audioUrl: URL.createObjectURL(blob) }
  }
  const data = (await res.json()) as { url: string }
  return { audioUrl: data.url }
}
