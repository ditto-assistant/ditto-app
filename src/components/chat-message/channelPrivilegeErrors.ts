import { msg } from "@/i18n"
import type { useT } from "@/i18n"

type Translate = ReturnType<typeof useT>

/**
 * Copy for the refusals a chat app's sending permission can cause
 * (DITTO-3802, DITTO-3839), chosen by the server's machine code: an
 * allowlist, never the wire text. Undefined for any other code.
 */
export function channelPrivilegeRefusalText(
  t: Translate,
  code: string | undefined
): string | undefined {
  switch (code) {
    case "channel_privilege_human_only":
      return t(
        msg(
          "Approve sending permission changes in the Ditto app. Nothing was changed."
        )
      )
    case "channel_privilege_as_is":
      return t(
        msg(
          "A sending permission change is approved exactly as shown, once. Approve it without Always allow or edits."
        )
      )
    case "channel_privilege_review_individually":
      return t(
        msg(
          "Review this sending permission change on its own card. Nothing was changed."
        )
      )
    case "channel_level_decides":
      return t(
        msg(
          "This chat app's sending permission decides these sends, so Always allow isn't available. Change the permission in Settings instead."
        )
      )
    default:
      return undefined
  }
}
