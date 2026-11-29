import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/firebaseConfig"
import { DittoBackendError } from "@/types/errors"

export const BrowserEgressSchema = z.object({
  mode: z.enum(["desktop", "cloud"]),
  fallback: z.boolean().optional(),
  reason: z.string().optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
})
export type BrowserEgress = z.infer<typeof BrowserEgressSchema>

export const BrowserSessionSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  mode: z.enum(["browser", "desktop"]).optional(),
  egress: BrowserEgressSchema.optional(),
  page: z.object({ title: z.string(), url: z.string() }),
})
export type BrowserSession = z.infer<typeof BrowserSessionSchema>

export const isDesktopBrowserSession = (
  session: Pick<BrowserSession, "id" | "mode"> | null | undefined
): boolean => {
  if (!session) return false
  if (session.mode === "desktop") return true
  if (session.mode === "browser") return false
  return session.id?.startsWith("ditto-c-") ?? false
}

export const BrowserTabSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  active: z.boolean(),
})
export type BrowserTab = z.infer<typeof BrowserTabSchema>

export interface BrowserSessionScope {
  url?: string
  sessionId?: string
  kgId?: string
  computerSessionId?: string
}

function buildScopeQuery(scope?: Omit<BrowserSessionScope, "url">): string {
  if (!scope) return ""
  const params = new URLSearchParams()
  if (scope.computerSessionId)
    params.set("computerSessionId", scope.computerSessionId)
  if (scope.sessionId) params.set("sessionId", scope.sessionId)
  if (scope.kgId) params.set("kgId", scope.kgId)
  const qs = params.toString()
  return qs ? `?${qs}` : ""
}

export async function createBrowserSession(
  urlOrScope?: string | BrowserSessionScope
) {
  const body =
    typeof urlOrScope === "string"
      ? urlOrScope
        ? { url: urlOrScope }
        : {}
      : (urlOrScope ?? {})
  return fetchDittoAPIOrThrow(
    "/api/v5/browser/sessions",
    BrowserSessionSchema,
    { method: "POST", body }
  )
}

export const browserViewURL = (path: string) => `${getAPIBaseURL()}${path}`

export async function listBrowserTabs(
  scope?: Omit<BrowserSessionScope, "url">
) {
  const response = await fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/tabs${buildScopeQuery(scope)}`,
    z.object({ tabs: z.array(BrowserTabSchema) })
  )
  return response.tabs
}

export async function activateBrowserTab(
  tabID: string,
  scope?: Omit<BrowserSessionScope, "url">
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/tabs/${encodeURIComponent(tabID)}/activate${buildScopeQuery(scope)}`,
    BrowserSessionSchema,
    { method: "POST" }
  )
}

/**
 * The current tabs when a tab switch failed because that tab had closed (the
 * backend answers 409 browser_tab_closed with the fresh list), else undefined.
 */
export function closedTabSwitchTabs(error: unknown): BrowserTab[] | undefined {
  if (
    !(error instanceof DittoBackendError) ||
    error.status !== 409 ||
    error.payload.code !== "browser_tab_closed"
  ) {
    return undefined
  }
  const parsed = z.array(BrowserTabSchema).safeParse(error.payload.params?.tabs)
  return parsed.success ? parsed.data : []
}

export async function transferBrowserClipboard(
  operation: "paste" | "copy",
  text = "",
  scope?: Omit<BrowserSessionScope, "url">
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/clipboard/${operation}${buildScopeQuery(scope)}`,
    z.object({ text: z.string() }),
    { method: "POST", body: operation === "paste" ? { text } : {} }
  )
}

export async function suspendBrowserSession(
  scope?: Omit<BrowserSessionScope, "url">
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/suspend${buildScopeQuery(scope)}`,
    z.undefined(),
    { method: "POST" }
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
