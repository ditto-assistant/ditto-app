import { fetchWithDittoHeaders } from "@/lib/fetch"

export type ReadTarget = "prompt" | "response"

export interface ReadAloudResult {
  audioUrl: string
  transcript: string | null
}

export async function requestReadAloud(
  pairID: string,
  target: ReadTarget = "response",
  signal?: AbortSignal,
  voice?: string
): Promise<ReadAloudResult> {
  const voiceParam = voice ? `?voice=${encodeURIComponent(voice)}` : ""
  const res = await fetchWithDittoHeaders(
    (userID) =>
      `/api/v3/users/${encodeURIComponent(userID)}/conversations/${encodeURIComponent(pairID)}/${target}/readaloud${voiceParam}`,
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
      throw new Error(`ReadAloud failed: ${message}`)
    }
    throw new Error(`ReadAloud failed: HTTP ${res.status}`)
  }

  const contentType = res.headers.get("content-type") || ""
  if (contentType.includes("audio/")) {
    const blob = await res.blob()
    const raw = res.headers.get("x-transcript")
    const transcript = raw ? decodeURIComponent(raw) : null
    return { audioUrl: URL.createObjectURL(blob), transcript }
  }
  const data = (await res.json()) as { url?: string; transcript?: string }
  return {
    audioUrl: data.url || "",
    transcript: data.transcript || null,
  }
}
