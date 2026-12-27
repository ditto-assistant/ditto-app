import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Sign in with ChatGPT (DITTO-4237, backend pkg/api/v5/auth_chatgpt.go).
 * Every endpoint but `status` answers 404 while `sign_in_with_chatgpt` is off.
 */
const BASE = "/api/v5/auth/chatgpt"

const ChatGPTStatusSchema = z.object({
  enabled: z.boolean(),
  clientId: z.string().optional(),
})

const ChatGPTStartSchema = z.object({
  authorizationUrl: z.string().min(1),
  /**
   * Proves that the browser finishing the sign-in is the one that started it.
   * It is returned here only, and must never be read from a URL.
   */
  browserToken: z.string().min(1),
})
export type ChatGPTStart = z.infer<typeof ChatGPTStartSchema>

const ChatGPTCallbackSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.enum(["signed_in", "created_and_linked"]),
    customToken: z.string().min(1),
    userId: z.string().optional(),
  }),
  z.object({
    status: z.literal("merge_confirmation_required"),
    mergeToken: z.string().min(1),
    maskedEmail: z.string().optional(),
  }),
])
export type ChatGPTCallbackResult = z.infer<typeof ChatGPTCallbackSchema>

/** The public client ID when the sign-in is on, null for any other answer. */
export async function fetchChatGPTSignIn(): Promise<{
  clientId?: string
} | null> {
  const result = await fetchDittoAPI(`${BASE}/status`, ChatGPTStatusSchema)
  return result.ok?.enabled ? { clientId: result.ok.clientId } : null
}

export function startChatGPTAuth(redirectUri: string): Promise<ChatGPTStart> {
  return fetchDittoAPIOrThrow(`${BASE}/start`, ChatGPTStartSchema, {
    method: "POST",
    body: { redirectUri, surface: "web" },
  })
}

export function finishChatGPTAuth(request: {
  code: string
  state: string
  browserToken: string
}): Promise<ChatGPTCallbackResult> {
  return fetchDittoAPIOrThrow(`${BASE}/callback`, ChatGPTCallbackSchema, {
    method: "POST",
    body: { ...request, surface: "web" },
  })
}

/** Connects the approved ChatGPT account to the signed-in Ditto account. */
export async function confirmChatGPTLink(mergeToken: string): Promise<void> {
  // The function form refuses to send without a signed-in account's token.
  await fetchDittoAPIOrThrow(
    () => `${BASE}/merge/confirm`,
    z.object({ linked: z.literal(true) }),
    { method: "POST", body: { mergeToken, surface: "web" } }
  )
}
