import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"

const GoogleAccountSchema = z.object({
  youtubeAnalytics: z.boolean().optional(),
  youtubePublishing: z.boolean().optional(),
  id: z.string(),
  email: z.string(),
  givenName: z.string().optional().default(""),
  familyName: z.string().optional().default(""),
  nickname: z.string().optional().default(""),
  isPrimary: z.boolean(),
  connectedAt: z.coerce.date(),
})

export const GoogleStatusSchema = z.object({
  youtubeAvailable: z.boolean().optional(),
  isConnected: z.boolean(),
  gmailEnabled: z.boolean(),
  calendarEnabled: z.boolean(),
  docsEnabled: z.boolean(),
  sheetsEnabled: z.boolean(),
  driveEnabled: z.boolean().default(false),
  gcpProjectId: z.string().nullable().optional(),
  accounts: z.array(GoogleAccountSchema),
})

export type GoogleAccount = z.infer<typeof GoogleAccountSchema>
type GoogleStatus = z.infer<typeof GoogleStatusSchema>

export interface GoogleSettingsUpdate {
  gmailEnabled?: boolean
  calendarEnabled?: boolean
  docsEnabled?: boolean
  sheetsEnabled?: boolean
  driveEnabled?: boolean
  gcpProjectId?: string | null
  googleTokenId?: string | null
}

export interface GoogleAccountUpdate {
  nickname: string | null
}

export async function updateGoogleSettings(
  userId: string,
  settings: GoogleSettingsUpdate
): Promise<GoogleStatus> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v4/users/${userId}/google/settings`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to update settings: ${res.status}`)
  }
  const data = await res.json()
  return GoogleStatusSchema.parse(data)
}

export async function getGoogleAuthURL(
  userId: string,
  redirectUri: string,
  service?: "youtube" | "youtube-publish"
): Promise<string> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v4/users/${userId}/google/auth-url?redirect_uri=${encodeURIComponent(redirectUri)}${service ? "&service=" + encodeURIComponent(service) : ""}`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get auth URL: ${res.status}`)
  }
  const data = await res.json()
  return data.url
}

export async function exchangeGoogleCode(
  userId: string,
  code: string,
  redirectUri: string,
  // Google's echoed `state` — the backend now requires + verifies it (CSRF).
  state?: string
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v4/users/${userId}/google/callback`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, redirectUri, state: state ?? "" }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to exchange code: ${res.status}`)
  }
}

export async function disconnectGoogleAccount(
  userId: string,
  accountId: string
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v4/users/${userId}/google/accounts/${accountId}`,
    { method: "DELETE" }
  )
  if (!res.ok) {
    // A typed error keeps the backend's code and reference for notifyError.
    throw parseDittoErrorResponse(res, await res.text())
  }
}

export async function updateGoogleAccount(
  userId: string,
  accountId: string,
  update: GoogleAccountUpdate
): Promise<GoogleAccount> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v4/users/${userId}/google/accounts/${accountId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to update Google account: ${res.status}`)
  }
  const data = await res.json()
  return GoogleAccountSchema.parse(data)
}
