import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"

export const SlackInstallSettingsSchema = z.object({
  responseMode: z.enum(["mention", "all"]).optional(),
  allowedChannels: z.array(z.string()).optional(),
  memorySavesEnabled: z.boolean().optional(),
  // Legacy blanket auto-approve; superseded by autoApproveTools (per-tool).
  autoApproveWrites: z.boolean().optional(),
  // Tool names the bot may use (empty/absent = all). Mirrors automations.
  allowedTools: z.array(z.string()).optional(),
  // Gated tool names allowed to run without approval (subset of allowedTools).
  autoApproveTools: z.array(z.string()).optional(),
  // kg_ids the bot may read from (empty/absent = every graph the sender can read).
  readGraphIds: z.array(z.string()).optional(),
  // Agentic Code Mode: "off" (direct tools only), "auto" (default — offer run_code
  // for fast compute + swap to meta-tools on a large catalog), "always" (meta-tools).
  codeMode: z.enum(["off", "auto", "always"]).optional(),
  // Turn limits — 0/absent = a sensible default; each clamped server-side to a hard max.
  maxTurns: z.number().int().optional(), // model⇄tool rounds per reply (default 5, max 12)
  maxToolCalls: z.number().int().optional(), // total tool calls per reply (default 10, max 40)
  maxHistory: z.number().int().optional(), // prior thread messages loaded (default 20, max 100)
  retrievalTopN: z.number().int().optional(), // memories retrieved to ground a reply (default 6, max 25)
})

export type SlackInstallSettings = z.infer<typeof SlackInstallSettingsSchema>

export const SlackInstallSchema = z.object({
  id: z.string(),
  provider: z.literal("slack"),
  teamId: z.string(),
  teamName: z.string().optional().default(""),
  status: z.string(),
  defaultKgId: z.string().optional().default(""),
  settings: SlackInstallSettingsSchema.optional().default({}),
  createdAt: z.string().optional().default(""),
})

export type SlackInstall = z.infer<typeof SlackInstallSchema>

export const SlackStatusSchema = z.object({
  connected: z.boolean(),
  installs: z.array(SlackInstallSchema).optional().default([]),
})

export type SlackStatus = z.infer<typeof SlackStatusSchema>

export type SlackInstallPatch = {
  settings?: SlackInstallSettings
  defaultKgId?: string
}

export async function getSlackAuthURL(
  userId: string,
  redirectUri: string
): Promise<{ url: string; state: string }> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/slack/auth-url?redirect_uri=${encodeURIComponent(redirectUri)}`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get auth URL: ${res.status}`)
  }
  return res.json()
}

export async function exchangeSlackCode(
  userId: string,
  code: string,
  state: string,
  redirectUri: string
): Promise<SlackInstall> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/slack/callback`,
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
  return SlackInstallSchema.parse(data)
}

export async function getSlackStatus(userId: string): Promise<SlackStatus> {
  // No simulator short-circuit: `fetchWithDittoHeaders` is aliased to the
  // simulator mock in simulator builds, and that mock serves a workspace
  // install — so Settings → Apps shows a connected app there instead of
  // hard-coding "never connected" and leaving that whole branch uncovered.
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/slack/status`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get Slack status: ${res.status}`)
  }
  const data = await res.json()
  return SlackStatusSchema.parse(data)
}

export async function updateSlackInstall(
  userId: string,
  installId: string,
  patch: SlackInstallPatch
): Promise<SlackInstall> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/slack/installs/${installId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }
  )
  if (!res.ok) {
    throw parseDittoErrorResponse(res, await res.text())
  }
  const data = await res.json()
  return SlackInstallSchema.parse(data)
}

export async function deleteSlackInstall(
  userId: string,
  installId: string
): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/slack/installs/${installId}`,
    { method: "DELETE" }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to remove Slack install: ${res.status}`)
  }
}

export interface IdentityLinkContext {
  provider: string
  teamId: string
  teamName?: string
  externalUserId: string
  authorized: boolean
}

export async function peekIdentityLink(
  token: string
): Promise<IdentityLinkContext> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/identity-links/peek`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to inspect account link: ${res.status}`)
  }
  return (await res.json()) as IdentityLinkContext
}

export async function consumeIdentityLink(token: string): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/identity-links/consume`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to link account: ${res.status}`)
  }
}
