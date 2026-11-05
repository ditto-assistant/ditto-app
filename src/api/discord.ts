import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// Discord install (v1). The backend returns the shared chat-platform install
// shape; Discord uses a global bot token, so there is no per-install token and
// (for v1) no channel/settings config — just the connected guild.
export const DiscordInstallSchema = z.object({
  id: z.string(),
  provider: z.literal("discord"),
  teamId: z.string(), // Discord guild id
  teamName: z.string().optional().default(""),
  status: z.string(),
  createdAt: z.string().optional().default(""),
  /** "byob" when the server is connected through the user's own bot. */
  botIdentity: z.string().optional(),
  /** That bot's Discord application id (public), with botIdentity "byob". */
  botApplicationId: z.string().optional(),
})

export type DiscordInstall = z.infer<typeof DiscordInstallSchema>

export const DiscordStatusSchema = z.object({
  connected: z.boolean(),
  installs: z.array(DiscordInstallSchema).optional().default([]),
})

export type DiscordStatus = z.infer<typeof DiscordStatusSchema>

export async function getDiscordAuthURL(
  userId: string,
  redirectUri: string
): Promise<{ url: string; state: string }> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/discord/auth-url?redirect_uri=${encodeURIComponent(redirectUri)}`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get auth URL: ${res.status}`)
  }
  return res.json()
}

export async function exchangeDiscordCode(
  userId: string,
  code: string,
  state: string,
  redirectUri: string
): Promise<DiscordInstall> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/discord/callback`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, state, redirectUri }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to exchange code: ${res.status}`)
  }
  const data = await res.json()
  return DiscordInstallSchema.parse(data)
}

export async function deleteDiscordInstall(
  userId: string,
  installId: string
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/discord/installs/${installId}`,
    { method: "DELETE" }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to remove Discord server: ${res.status}`)
  }
}

export async function getDiscordStatus(userId: string): Promise<DiscordStatus> {
  // See getSlackStatus: the simulator serves this from its mocked fetch (with
  // no servers installed), so the "add the bot" branch stays exercised.
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/discord/status`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get Discord status: ${res.status}`)
  }
  const data = await res.json()
  return DiscordStatusSchema.parse(data)
}

// --- Bring your own bot (DITTO-2216, DITTO-2381) ------------------------------
//
// The bot token lives in Ditto Secrets as a "discord" provider credential and
// never crosses these calls: they name the secret, and the server resolves and
// re-validates it with Discord each time.

export const DiscordBYOBGuildsSchema = z.object({
  bot: z.string(),
  inviteUrl: z.string(),
  guilds: z.array(z.object({ id: z.string(), name: z.string() })),
})

export type DiscordBYOBGuilds = z.infer<typeof DiscordBYOBGuildsSchema>

export function listDiscordBYOBGuilds(
  userId: string,
  secret: string,
  scope = ""
): Promise<Result<DiscordBYOBGuilds>> {
  const q = new URLSearchParams({ secret })
  if (scope) q.set("scope", scope)
  return fetchDittoAPI(
    `/api/v2/users/${userId}/discord/byob/guilds?${q.toString()}`,
    DiscordBYOBGuildsSchema
  )
}

export function createDiscordBYOBInstall(
  userId: string,
  input: { secret: string; scope?: string; guildId: string }
): Promise<Result<DiscordInstall>> {
  return fetchDittoAPI(
    `/api/v2/users/${userId}/discord/byob/installs`,
    DiscordInstallSchema,
    { method: "POST", body: input }
  )
}

/** The Discord Developer Portal, and one application's pages in it. */
export const DISCORD_PORTAL = "https://discord.com/developers/applications"

export function discordPortalPage(
  applicationId: string,
  page: "bot" | "information"
): string {
  return `${DISCORD_PORTAL}/${applicationId}/${page}`
}

/** The application id an invite URL names (its client_id). */
export function applicationIdFromInviteURL(inviteUrl: string): string {
  try {
    const id = new URL(inviteUrl).searchParams.get("client_id") ?? ""
    return /^[0-9]{17,20}$/.test(id) ? id : ""
  } catch {
    return ""
  }
}

/** What goes in the application's Interactions Endpoint URL field. */
export function discordInteractionsEndpoint(
  apiBase: string,
  applicationId: string
): string {
  return `${apiBase.replace(/\/+$/, "")}/v1/discord/interactions/${applicationId}`
}
