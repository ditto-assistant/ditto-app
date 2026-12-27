import { Capacitor } from "@capacitor/core"
import { startChatGPTAuth } from "@/api/chatgptAuth"
import { setPendingRedirect } from "@/lib/pendingRedirect"
import { isDesktopApp } from "@/lib/platform"

/** The page OpenAI returns to. Registered there, so it cannot change alone. */
export const CHATGPT_CALLBACK_PATH = "/auth/openai/callback"

const SIGN_IN_KEY = "ditto:chatgpt-sign-in"
const LINK_KEY = "ditto:chatgpt-link"
// The backend forgets a started sign-in and an unconfirmed link after this.
const TTL_MS = 10 * 60_000

export type ChatGPTReturn =
  | { kind: "approved"; code: string; state: string; browserToken: string }
  | { kind: "cancelled" }
  /** OpenAI itself could not finish. */
  | { kind: "failed" }
  /** Expired, or not started in this tab: never finish it. */
  | { kind: "invalid" }

export type PendingChatGPTLink = { mergeToken: string; maskedEmail: string }

/**
 * OpenAI returns to a registered https page, so only the website and the
 * installed web app can finish this. The native, desktop and extension shells
 * run on origins it cannot return to.
 */
export function chatGPTSignInSupported(): boolean {
  return (
    !Capacitor.isNativePlatform() &&
    !isDesktopApp() &&
    import.meta.env.MODE !== "chrome-extension"
  )
}

function save(key: string, value: Record<string, string>): void {
  sessionStorage.setItem(key, JSON.stringify({ ...value, at: Date.now() }))
}

function read(key: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null")
    return typeof value?.at === "number" && Date.now() - value.at < TTL_MS
      ? value
      : null
  } catch {
    return null
  }
}

function clear(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Storage may be disabled.
  }
}

/** Leaves for OpenAI. Resolves once the browser has been sent there. */
export async function beginChatGPTSignIn(returnTo: string): Promise<void> {
  const { authorizationUrl, browserToken } = await startChatGPTAuth(
    `${window.location.origin}${CHATGPT_CALLBACK_PATH}`
  )
  // Without storage the sign-in could never finish, so let this throw first.
  save(SIGN_IN_KEY, { browserToken })
  setPendingRedirect(returnTo)
  window.location.assign(authorizationUrl)
}

/**
 * Reads OpenAI's answer from the callback URL, once. Returns null on every
 * other page. The browser token comes from this tab's storage only: a callback
 * link that someone else sent finds none here and is refused.
 */
export function takeChatGPTReturn(url: URL): ChatGPTReturn | null {
  if (url.pathname !== CHATGPT_CALLBACK_PATH) return null
  const browserToken = read(SIGN_IN_KEY)?.browserToken
  clear(SIGN_IN_KEY)
  if (typeof browserToken !== "string") return { kind: "invalid" }
  const refusal = url.searchParams.get("error")
  if (refusal) {
    return { kind: refusal === "access_denied" ? "cancelled" : "failed" }
  }
  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  if (!code || !state) return { kind: "invalid" }
  return { kind: "approved", code, state, browserToken }
}

/** Kept across the page loads that signing in with Google can take. */
export function rememberChatGPTLink(link: PendingChatGPTLink): void {
  try {
    save(LINK_KEY, link)
  } catch {
    // The link still completes if the sign-in stays on this page.
  }
}

export function readChatGPTLink(): PendingChatGPTLink | null {
  const value = read(LINK_KEY)
  return typeof value?.mergeToken === "string"
    ? {
        mergeToken: value.mergeToken,
        maskedEmail:
          typeof value.maskedEmail === "string" ? value.maskedEmail : "",
      }
    : null
}

export function forgetChatGPTLink(): void {
  clear(LINK_KEY)
}
