import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/firebaseConfig"

export const BrowserSessionSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})
export type BrowserSession = z.infer<typeof BrowserSessionSchema>

export async function establishBrowserViewSession() {
  // The live view is an iframe/WebSocket surface, so establish the existing
  // first-party API session cookie before loading it (iframes cannot add the
  // Firebase Authorization header used by normal API calls).
  await fetchDittoAPIOrThrow("/api/v5/auth/session", z.unknown(), {
    method: "POST",
    credentials: "include",
  })
}

export async function createBrowserSession(url?: string) {
  await establishBrowserViewSession()
  return fetchDittoAPIOrThrow(
    "/api/v5/browser/sessions",
    BrowserSessionSchema,
    { method: "POST", body: url ? { url } : {} }
  )
}

export const browserViewURL = (path: string) => `${getAPIBaseURL()}${path}`
