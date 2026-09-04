import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const OPENROUTER_OAUTH_STORAGE_KEY = "ditto.openrouter.oauth"
export const OPENROUTER_AUTH_CALLBACK_PATH = "/connect/openrouter"

export const OpenRouterAuthModeSchema = z.enum(["login", "connect"])
export type OpenRouterAuthMode = z.infer<typeof OpenRouterAuthModeSchema>

export const OpenRouterOAuthStateSchema = z.object({
  mode: OpenRouterAuthModeSchema,
  codeVerifier: z.string(),
  codeChallengeMethod: z.literal("S256"),
  redirect: z.string().optional(),
  createdAt: z.number(),
})

export const OpenRouterLoginResponseSchema = z.object({
  firebaseCustomToken: z.string(),
  userID: z.string(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  openRouterUserID: z.string().optional(),
  keyHint: z.string().optional(),
})

export const OpenRouterConnectResponseSchema = z.object({
  configured: z.boolean(),
  provider: z.string(),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
  keyType: z.string().optional(),
  metadata: z.unknown().optional(),
  openRouterUserID: z.string().optional(),
})

export type OpenRouterLoginResponse = z.infer<
  typeof OpenRouterLoginResponseSchema
>
export type OpenRouterConnectResponse = z.infer<
  typeof OpenRouterConnectResponseSchema
>
export type OpenRouterOAuthState = z.infer<typeof OpenRouterOAuthStateSchema>

type OpenRouterExchangeBody = {
  code: string
  codeVerifier: string
  codeChallengeMethod: "S256"
}

export function exchangeOpenRouterLogin(
  body: OpenRouterExchangeBody
): Promise<Result<OpenRouterLoginResponse>> {
  return fetchDittoAPI(
    "/api/v5/openrouter-auth/login",
    OpenRouterLoginResponseSchema,
    {
      method: "POST",
      body,
    }
  )
}

export function exchangeOpenRouterConnect(
  body: OpenRouterExchangeBody
): Promise<Result<OpenRouterConnectResponse>> {
  return fetchDittoAPI(
    "/api/v5/openrouter-auth/connect",
    OpenRouterConnectResponseSchema,
    {
      method: "POST",
      body,
    }
  )
}

export function readOpenRouterOAuthState(): OpenRouterOAuthState | null {
  try {
    const raw = sessionStorage.getItem(OPENROUTER_OAUTH_STORAGE_KEY)
    if (!raw) return null
    const parsed = OpenRouterOAuthStateSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return null
    if (Date.now() - parsed.data.createdAt > 10 * 60 * 1000) return null
    return parsed.data
  } catch {
    return null
  }
}

export function clearOpenRouterOAuthState() {
  sessionStorage.removeItem(OPENROUTER_OAUTH_STORAGE_KEY)
}

export async function startOpenRouterOAuth(
  mode: OpenRouterAuthMode,
  redirect?: string
) {
  const codeVerifier = randomBase64URL(64)
  const codeChallenge = await sha256Base64URL(codeVerifier)
  const callbackURL = new URL(
    OPENROUTER_AUTH_CALLBACK_PATH,
    window.location.origin
  )
  callbackURL.searchParams.set("mode", mode)
  sessionStorage.setItem(
    OPENROUTER_OAUTH_STORAGE_KEY,
    JSON.stringify({
      mode,
      codeVerifier,
      codeChallengeMethod: "S256",
      redirect,
      createdAt: Date.now(),
    } satisfies OpenRouterOAuthState)
  )

  const authURL = new URL("https://openrouter.ai/auth")
  authURL.searchParams.set("callback_url", callbackURL.toString())
  authURL.searchParams.set("code_challenge", codeChallenge)
  authURL.searchParams.set("code_challenge_method", "S256")
  window.location.assign(authURL.toString())
}

function randomBase64URL(byteLength: number) {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return bytesToBase64URL(bytes)
}

async function sha256Base64URL(value: string) {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return bytesToBase64URL(new Uint8Array(digest))
}

function bytesToBase64URL(bytes: Uint8Array) {
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}
