import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { User } from "firebase/auth"

export const DiscordAuthorSchema = z.object({
  agentId: z.string().min(1),
  agentUserId: z.string().min(1),
  kgId: z.string().optional(),
})
export type DiscordAuthor = z.infer<typeof DiscordAuthorSchema>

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
  settings: z
    .object({ discordAuthor: DiscordAuthorSchema.optional() })
    .optional(),
  botApplicationId: z.string().optional(),
  // The slash command an own-bot server answers to (DITTO-3532). Omitted for
  // the Ditto bot, which is always /ditto, and by backends that predate it.
  commandName: z.string().optional(),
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
  /** The command this bot answers to now ("ditto" unless changed). */
  commandName: z.string().optional(),
  /** A valid name from the bot's display name, offered, never applied. */
  suggestedCommandName: z.string().optional(),
  /**
   * Whether Discord has this backend's Interactions Endpoint URL saved for
   * the bot, read from Discord on every request: "ok", "unset" or "other".
   * Absent on a backend that predates it; a state this app does not know is
   * treated the same way, so it never shows the wrong instructions.
   */
  interactionsEndpoint: z
    .enum(["ok", "unset", "other"])
    .optional()
    .catch(undefined),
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

/**
 * Binds a server to the person's own bot. `commandName` is sent only when the
 * person chose one; without it the backend keeps the bot's current command
 * (/ditto for a bot new to Ditto), as older clients always did.
 */
export function connectDiscordBYOB(
  user: User,
  secret: string,
  scope: string,
  guildId: string,
  commandName?: string,
  author?: DiscordAuthor
) {
  const body: Record<string, unknown> = { secret, scope, guildId }
  if (author) body.author = DiscordAuthorSchema.parse(author)
  if (commandName !== undefined) body.commandName = commandName
  return fetchDittoAPI(
    (uid) => `/api/v2/users/${uid}/discord/byob/installs`,
    DiscordInstallSchema,
    { method: "POST", body, user }
  )
}

/**
 * Renames a connected own bot's slash command. The command belongs to the
 * bot, so every server connected through it follows.
 */
export function updateDiscordBYOBCommand(
  user: User,
  installId: string,
  commandName: string
) {
  return fetchDittoAPI(
    (uid) =>
      `/api/v2/users/${uid}/discord/installs/${encodeURIComponent(installId)}/command`,
    DiscordInstallSchema,
    { method: "PUT", body: { commandName }, user }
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
