import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/firebaseConfig"

export const BrowserSessionSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})
export type BrowserSession = z.infer<typeof BrowserSessionSchema>

export const BrowserTabSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  active: z.boolean(),
})
export type BrowserTab = z.infer<typeof BrowserTabSchema>

export async function createBrowserSession(url?: string) {
  return fetchDittoAPIOrThrow(
    "/api/v5/browser/sessions",
    BrowserSessionSchema,
    { method: "POST", body: url ? { url } : {} }
  )
}

export const browserViewURL = (path: string) => `${getAPIBaseURL()}${path}`

export async function listBrowserTabs() {
  const response = await fetchDittoAPIOrThrow(
    "/api/v5/browser/sessions/current/tabs",
    z.object({ tabs: z.array(BrowserTabSchema) })
  )
  return response.tabs
}

export async function activateBrowserTab(tabID: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/tabs/${encodeURIComponent(tabID)}/activate`,
    BrowserSessionSchema,
    { method: "POST" }
  )
}

export async function transferBrowserClipboard(
  operation: "paste" | "copy",
  text = ""
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/clipboard/${operation}`,
    z.object({ text: z.string() }),
    { method: "POST", body: operation === "paste" ? { text } : {} }
  )
}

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
