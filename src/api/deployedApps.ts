import { z } from "zod"
import { getAPIBaseURL } from "@/lib/apiBase"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { getActiveAuth } from "@/lib/firebase"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { AuthRequiredError } from "@/types/errors"

/**
 * Deployed Ditto Code apps' access (backend /api/v5/deployed-apps, DITTO-818).
 *
 * An app is "public" (anyone with its URL) or "space" (only members of its
 * space). A space app's run.app URL refuses everyone; it opens through the
 * backend proxy inside a session from `openDeployedApp`. Apps are named by
 * their Cloud Run service (`deployedAppServiceName` of the serviceUrl).
 */

const DeployedAppAccessSchema = z.object({
  serviceName: z.string(),
  kgId: z.string(),
  projectDir: z.string(),
  access: z.enum(["public", "space"]),
  canManage: z.boolean().optional().default(false),
})
export type DeployedAppAccess = z.infer<typeof DeployedAppAccessSchema>

const DeployedAppSessionSchema = z.object({
  url: z.string(),
  access: z.enum(["public", "space"]),
  expiresAt: z.string().nullish(),
})
export type DeployedAppSession = z.infer<typeof DeployedAppSessionSchema>

async function call<T>(
  path: string,
  init: RequestInit,
  schema: z.ZodType<T>
): Promise<T> {
  // The account selected in Ditto, never Firebase's default app: after an
  // account switch the default app still holds the previous account.
  const user = getActiveAuth().currentUser
  // A 401 like the server's, so callers treat signed-out as "can't open".
  if (!user) throw new AuthRequiredError()
  const resp = await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}${path}`,
    init
  )
  if (!resp.ok) throw parseDittoErrorResponse(resp, await resp.text())
  return schema.parse(await resp.json())
}

/**
 * How long opening an app may take. Every preview of the app shares one open
 * request (src/lib/deployedAppUrl.ts), so a request that never settled would
 * leave them all waiting, with no retry; past this it fails and they fall
 * back to the stored URL.
 */
export const OPEN_DEPLOYED_APP_TIMEOUT_MS = 20_000

/** The URL to open an app at: a fresh session for a space app. */
export async function openDeployedApp(
  serviceName: string
): Promise<DeployedAppSession> {
  // A controller and a timer rather than AbortSignal.timeout, which browsers
  // we still support lack: there the call would throw before any request.
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(),
    OPEN_DEPLOYED_APP_TIMEOUT_MS
  )
  try {
    return await call(
      `/api/v5/deployed-apps/${encodeURIComponent(serviceName)}/open`,
      { method: "POST", signal: controller.signal },
      DeployedAppSessionSchema
    )
  } finally {
    clearTimeout(timer)
  }
}

export function getDeployedAppAccess(
  serviceName: string
): Promise<DeployedAppAccess> {
  return call(
    `/api/v5/deployed-apps/${encodeURIComponent(serviceName)}/access`,
    { method: "GET" },
    DeployedAppAccessSchema
  )
}

export function setDeployedAppAccess(
  serviceName: string,
  access: "public" | "space"
): Promise<DeployedAppAccess> {
  return call(
    `/api/v5/deployed-apps/${encodeURIComponent(serviceName)}/access`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access }),
    },
    DeployedAppAccessSchema
  )
}
