import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Address suggestions for an email held on an approval card (DITTO-2469).
 * The server answers only for the approval's owner, only while it is still
 * waiting, and searches only the account the email is sent from (Google
 * Contacts for Gmail, People or Contacts for Outlook) with read-only tools.
 * It never connects anything or asks for new access: an account without a
 * contacts connection answers `not_connected`, and the person types the
 * address instead.
 */
const ApprovalContactsSchema = z.object({
  status: z
    .enum(["ok", "not_connected", "unavailable", "failed"])
    .catch("failed"),
  provider: z.string().nullish(),
  contacts: z
    .array(z.object({ name: z.string().nullish(), email: z.string() }))
    .nullish()
    .catch([]),
})

export type ApprovalContacts = z.infer<typeof ApprovalContactsSchema>
export type ApprovalContact = NonNullable<ApprovalContacts["contacts"]>[number]

/** Which approval the email belongs to. */
export type ApprovalContactsSource = {
  source: "tool" | "composio"
  id: string
}

export function searchApprovalContacts(
  target: ApprovalContactsSource,
  query: string,
  signal?: AbortSignal
): Promise<Result<ApprovalContacts>> {
  return fetchDittoAPI(
    "/api/v5/approval-contacts/search",
    ApprovalContactsSchema,
    {
      method: "POST",
      body: { source: target.source, id: target.id, query },
      signal,
    }
  )
}
