import { z } from "zod"

/**
 * Home chat in the main agent's thread (DITTO-2915).
 *
 * `home_chat` is the server-owned message origin of a turn asked on the Home
 * screen: the main agent's own record of its Home session, the way a Live
 * call is recorded in the thread it started from. `metadata.homeContext` is
 * written by the backend on a message sent from a chat a Home conversation was
 * carried into; it names what the agent was given. Both are display only.
 */
export const HOME_CHAT_ORIGIN = "home_chat"

const homeContextSchema = z.object({
  sessionId: z.string().min(1),
  turns: z.number().int().nonnegative().catch(0),
  title: z.string().catch(""),
})
export type HomeContextMetadata = z.infer<typeof homeContextSchema>

/** The Home conversation a sent message carried, if it carried one. */
export function homeContextOf(
  metadata: Record<string, unknown> | undefined
): HomeContextMetadata | null {
  const parsed = homeContextSchema.safeParse(metadata?.homeContext)
  return parsed.success ? parsed.data : null
}
