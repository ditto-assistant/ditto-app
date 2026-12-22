import { z } from "zod"

/**
 * The result of the agent's `browser_login` tool (DITTO-3080): the agent tried
 * to sign in on the page its persistent browser is showing with a login saved
 * in the user's vault. The card never holds a credential. It unlocks a saved
 * login for this chat, or offers to save one for the site, and always keeps
 * the live view one tap away so the user can sign in themselves.
 */
const BrowserLoginResultSchema = z.object({
  kind: z.enum(["browser_login", "browser_login_unlock"]),
  status: z.string(),
  host: z.string().optional(),
  login: z.string().optional(),
  scope: z.string().optional(),
  sessionKind: z.string().optional(),
  sessionId: z.string().optional(),
  filledFields: z.array(z.string()).optional(),
  message: z.string().optional(),
  url: z.string().optional(),
  page: z.object({ url: z.string() }).optional(),
  logins: z
    .array(z.object({ name: z.string(), usernameHint: z.string().optional() }))
    .optional(),
})

export type BrowserLoginResult = z.infer<typeof BrowserLoginResultSchema>

export function parseBrowserLoginResult(
  value: unknown
): BrowserLoginResult | null {
  const result = BrowserLoginResultSchema.safeParse(value)
  return result.success ? result.data : null
}

/** Whether a raw tool output is a saved-login card, live view or not. */
export function isBrowserLoginOutput(output: unknown): boolean {
  if (typeof output !== "string") return !!parseBrowserLoginResult(output)
  if (!output.includes("browser_login")) return false
  try {
    return !!parseBrowserLoginResult(JSON.parse(output))
  } catch {
    return false
  }
}
