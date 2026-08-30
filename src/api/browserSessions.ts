import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/firebaseConfig"

export const BrowserSessionSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})
export type BrowserSession = z.infer<typeof BrowserSessionSchema>

export async function createBrowserSession(url?: string) {
  return fetchDittoAPIOrThrow(
    "/api/v5/browser/sessions",
    BrowserSessionSchema,
    { method: "POST", body: url ? { url } : {} }
  )
}

export const browserViewURL = (path: string) => `${getAPIBaseURL()}${path}`

export const BrowserActionConfirmationSchema = z.object({
  success: z.boolean(),
  status: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})

export async function confirmBrowserAction(token: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/actions/${encodeURIComponent(token)}/confirm`,
    BrowserActionConfirmationSchema,
    { method: "POST" }
  )
}
