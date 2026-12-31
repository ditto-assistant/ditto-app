import { z } from "zod"
import type { FieldDescription } from "../../desktop/launcher/messageField"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const MessageFieldSchema = z.object({
  index: z.number().int().nonnegative().nullable(),
})

/**
 * Which text box in a chat app takes the next message, or null when none
 * clearly does. The descriptions say what a box looks like, never what is
 * written in it.
 */
export async function pickMessageField(
  uid: string,
  app: string,
  fields: FieldDescription[]
): Promise<number | null> {
  const { index } = await fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(uid)}/launcher/message-field`,
    MessageFieldSchema,
    { method: "POST", body: { app, fields } }
  )
  return index
}
