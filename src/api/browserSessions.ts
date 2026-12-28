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

/**
 * The one form the API gives a live view: a path on the API itself with a
 * session name and a ticket. It is appended to the API's address, so anything
 * else, such as a value starting with "@" or ".", could name another host.
 */
const VIEW_PATH =
  /^\/api\/v5\/browser\/sessions\/[A-Za-z0-9_-]{1,128}\/view\/?(?:\?(?:target=[A-Za-z0-9_-]{1,256}&)?ticket=[A-Za-z0-9_-]{1,256}(?:&mobile=1)?)?$/

/** Whether `value` is a live view's path; "" is a session without a view. */
export const isBrowserViewPath = (value: string) =>
  value === "" || VIEW_PATH.test(value)

export const BrowserSessionSchema = z.object({
  id: z.string(),
  viewUrl: z.string().refine(isBrowserViewPath),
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

export const browserViewURL = (
  path: string,
  options?: { mobile?: boolean }
) => {
  if (!VIEW_PATH.test(path)) return "about:blank"
  const base = `${getAPIBaseURL()}${path}`
  if (!options?.mobile) return base
  const sep = base.includes("?") ? "&" : "?"
  return `${base}${sep}mobile=1`
}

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

export const DesktopBrowserOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
})
export type DesktopBrowserOption = z.infer<typeof DesktopBrowserOptionSchema>

export const DesktopBrowserElementSchema = z.object({
  ref: z.string(),
  tag: z.string(),
  role: z.string(),
  label: z.string(),
  href: z.string().optional(),
  inputType: z.string().optional(),
  value: z.string().optional(),
  isSensitive: z.boolean().optional(),
  isSubmit: z.boolean().optional(),
  options: z.array(DesktopBrowserOptionSchema).optional(),
})
export type DesktopBrowserElement = z.infer<typeof DesktopBrowserElementSchema>

export const DesktopBrowserSnapshotSchema = z.object({
  url: z.string(),
  title: z.string(),
  text: z.string(),
  textOffset: z.number().default(0),
  textTotalChars: z.number().default(0),
  textTruncated: z.boolean().default(false),
  nextOffset: z.number().optional(),
  elements: z.array(DesktopBrowserElementSchema).default([]),
  tabs: z.array(BrowserTabSchema).default([]),
})
export type DesktopBrowserSnapshot = z.infer<
  typeof DesktopBrowserSnapshotSchema
>

export interface DesktopBrowserActionRequest {
  action?:
    | "click"
    | "type"
    | "press"
    | "scroll"
    | "back"
    | "forward"
    | "reload"
    | "open"
  ref?: string
  targetLabel?: string
  url?: string
  text?: string
  key?: string
  direction?: "up" | "down" | "top" | "bottom"
  amount?: number
  clear?: boolean
  submit?: boolean
  confirmationToken?: string
}

export const DesktopBrowserActionDryRunSchema = z.object({
  action: z.string(),
  targetLabel: z.string(),
  description: z.string(),
})
export type DesktopBrowserActionDryRun = z.infer<
  typeof DesktopBrowserActionDryRunSchema
>

export const DesktopBrowserActionResultSchema = z.object({
  status: z.enum(["succeeded", "awaiting_confirmation"]),
  confirmationToken: z.string().optional(),
  dryRun: DesktopBrowserActionDryRunSchema.optional(),
  snapshot: DesktopBrowserSnapshotSchema.optional(),
})
export type DesktopBrowserActionResult = z.infer<
  typeof DesktopBrowserActionResultSchema
>

export async function getBrowserSnapshot(options?: {
  offset?: number
  maxChars?: number
  scope?: Omit<BrowserSessionScope, "url">
}) {
  const params = new URLSearchParams()
  if (options?.scope?.computerSessionId) {
    params.set("computerSessionId", options.scope.computerSessionId)
  }
  if (options?.scope?.sessionId) {
    params.set("sessionId", options.scope.sessionId)
  }
  if (options?.scope?.kgId) {
    params.set("kgId", options.scope.kgId)
  }
  if (typeof options?.offset === "number" && options.offset > 0) {
    params.set("offset", String(options.offset))
  }
  if (typeof options?.maxChars === "number" && options.maxChars > 0) {
    params.set("maxChars", String(options.maxChars))
  }
  const qs = params.toString()
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/snapshot${qs ? `?${qs}` : ""}`,
    DesktopBrowserSnapshotSchema
  )
}

export async function executeBrowserAction(
  request: DesktopBrowserActionRequest,
  scope?: Omit<BrowserSessionScope, "url">
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/browser/sessions/current/action${buildScopeQuery(scope)}`,
    DesktopBrowserActionResultSchema,
    { method: "POST", body: request }
  )
}
