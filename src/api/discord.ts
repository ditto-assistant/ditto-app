import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { User } from "firebase/auth"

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
  botIdentity: z.enum(["canonical", "byob"]).optional(),
  botApplicationId: z.string().optional(),
})

export type DiscordInstall = z.infer<typeof DiscordInstallSchema>

export const DiscordStatusSchema = z.object({
  connected: z.boolean(),
  installs: z.array(DiscordInstallSchema).optional().default([]),
})

export type DiscordStatus = z.infer<typeof DiscordStatusSchema>

export const DiscordBYOBGuildsSchema = z.object({
  bot: z.string(),
  inviteUrl: z.string().url(),
  guilds: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type DiscordBYOBGuilds = z.infer<typeof DiscordBYOBGuildsSchema>

export function getDiscordBYOBGuilds(
  user: User,
  secret: string,
  scope: string
) {
  const query = new URLSearchParams({ secret, scope })
  return fetchDittoAPI(
    (uid) => `/api/v2/users/${uid}/discord/byob/guilds?${query}`,
    DiscordBYOBGuildsSchema,
    { user }
  )
}

export function connectDiscordBYOB(
  user: User,
  secret: string,
  scope: string,
  guildId: string
) {
  return fetchDittoAPI(
    (uid) => `/api/v2/users/${uid}/discord/byob/installs`,
    DiscordInstallSchema,
    { method: "POST", body: { secret, scope, guildId }, user }
  )
}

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
