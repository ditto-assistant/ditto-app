import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

export interface ReadAloudJSONResponse {
  url: string
  transcript?: string
}

export type ReadTarget = "prompt" | "response"

export async function requestReadAloud(
  pairID: string,
  target: ReadTarget = "response",
  signal?: AbortSignal
): Promise<Response> {
  const res = await fetchWithDittoHeaders(
    (userID) =>
      `${BASE_URL}/api/v3/users/${encodeURIComponent(userID)}/conversations/${encodeURIComponent(pairID)}/${target}/readaloud`,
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

  return res
}
