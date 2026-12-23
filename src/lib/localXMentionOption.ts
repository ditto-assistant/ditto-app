import { msg, type TranslateFn } from "@/i18n"
import { appMentionToken } from "@/lib/contextMentions"
import {
  formatXAccountLabel,
  type XLocalConnectedAccountHint,
} from "@/lib/xLocalAuth"

/**
 * The composer's mention id for X connected in Ditto Desktop. Deliberately not
 * "x" or "twitter": those are cloud toolkit slugs, and an @ mention of one asks
 * the backend to hotload that toolkit. The local account's tools are the
 * approval-gated x_* drafts, which run on the device.
 */
export const LOCAL_X_MENTION_ID = "x-local"

/** Minimal shape of a composer @ Apps entry; matches MentionOption. */
export interface LocalXMentionOption {
  key: string
  kind: "app"
  label: string
  /** What the composer inserts; distinct from a cloud X app's "@X". */
  displayLabel: string
  detail: string
  token: string
  iconKind: "x"
  contextMention: { type: "app"; id: string; token: string }
}

/**
 * One "X" entry in the composer's @ Apps list when Ditto Desktop has X
 * connected; the detail names every connected account.
 */
export function localXMentionOptions(
  accounts: readonly XLocalConnectedAccountHint[],
  t: TranslateFn
): LocalXMentionOption[] {
  if (!accounts.length) return []
  const names = accounts
    .map((account) =>
      account.username
        ? formatXAccountLabel(account.username, t)
        : t(msg("X account ID {{id}}"), { id: account.id })
    )
    .join(", ")
  const token = appMentionToken(LOCAL_X_MENTION_ID)
  return [
    {
      key: `app:${LOCAL_X_MENTION_ID}`,
      kind: "app",
      label: "X",
      displayLabel: t(msg("X on this computer")),
      detail: t(msg("{{accounts}} · connected on this computer"), {
        accounts: names,
      }),
      token,
      iconKind: "x",
      contextMention: { type: "app", id: LOCAL_X_MENTION_ID, token },
    },
  ]
}
