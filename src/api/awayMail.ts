/**
 * The email rows of the "while you were away" list (docs/away-actions.md):
 * one email or unsent draft of the person's own Gmail, read as it is now, and
 * the answer they send from the row.
 */
import { z } from "zod"
import type { AwayEmail } from "@/lib/awaySnapshot"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const AwayMailRowSchema = z.object({
  state: z.enum(["waiting", "answered", "draft"]),
  /** The version shown. A send names it, and fails if there is a newer one. */
  messageId: z.string().min(1),
  sentAt: z.string().optional(),
  name: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().optional(),
  /** Opens it in Gmail. */
  url: z
    .string()
    .startsWith("https://mail.google.com/")
    .optional()
    .catch(undefined),
  /** Everyone a send reaches. */
  to: z.array(z.string()).default([]),
  attachment: z.boolean().default(false),
})
export type AwayMailRow = z.infer<typeof AwayMailRowSchema>

type Ref = Pick<AwayEmail, "account" | "thread" | "draft">

const PATH = "/api/v5/home/away-mail"
export const awayMailReplyDraftPath = `${PATH}/draft-reply`

export function awayMailPath(ref: Ref): string {
  const query = new URLSearchParams({
    account: ref.account,
    thread: ref.thread,
  })
  if (ref.draft) query.set("draft", ref.draft)
  return `${PATH}?${query}`
}

/** Sends `text` as the answer, or without it the draft as Gmail has it. */
export function sendAwayMail(
  ref: Ref,
  messageId: string,
  text: string | undefined,
  owner: string
) {
  return fetchDittoAPI(`${PATH}/send`, z.object({ state: z.literal("sent") }), {
    method: "POST",
    expectedUserID: owner,
    body: {
      account: ref.account,
      thread: ref.thread,
      messageId,
      ...(text === undefined ? { draft: ref.draft } : { text }),
    },
  })
}
