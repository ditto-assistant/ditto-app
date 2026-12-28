import { msg } from "@/i18n"
import type { useT } from "@/i18n"

type Translate = ReturnType<typeof useT>

// The chat rebuilds a card when it closes and when its thread is opened again.
// The code an approval was answered with is only in that answer, so it is kept
// here for the rest of the session.
const noticeCodes = new Map<string, string>()

/** The code the last approval of this card was answered with, if any. */
export const toolApprovalNoticeCode = (cardKey: string): string | undefined =>
  noticeCodes.get(cardKey)

export function rememberToolApprovalNotice(
  cardKey: string,
  code: string | undefined
): void {
  if (code) noticeCodes.set(cardKey, code)
  else noticeCodes.delete(cardKey)
}

/**
 * Why an approved call did not run, chosen by the server's machine code
 * (DITTO-4686): right before a call runs, the server compares it with its
 * card. Undefined for any other code.
 */
export function toolApprovalNoticeText(
  t: Translate,
  code: string | null | undefined
): string | undefined {
  switch (code) {
    case "tool_approval_tool_changed":
      return t(
        msg(
          "This tool has changed since the card appeared. Nothing was run. Please check it again."
        )
      )
    case "tool_approval_tool_address_changed":
      return t(
        msg(
          "This tool now runs at another address. Nothing was run. Please check it again."
        )
      )
    case "tool_approval_tool_options_changed":
      return t(
        msg(
          "What this tool accepts or how it behaves has changed. Nothing was run. Please check it again."
        )
      )
    case "tool_approval_check_again":
      return t(
        msg(
          "Ditto now checks a tool once more right before it runs. Nothing was run yet. Please check this one and approve it again."
        )
      )
    case "tool_approval_tool_unchecked":
      return t(
        msg(
          "This tool's server didn't answer. Nothing was run. You can try again in a moment."
        )
      )
    case "tool_approval_tool_reconnect":
      return t(
        msg(
          "This tool needs to be reconnected first. Nothing was run. Reconnect it, then approve again."
        )
      )
    case "tool_approval_tool_keeps_changing":
      return t(
        msg(
          "This tool keeps changing, so this request is closed. Nothing was run. You can ask for it again."
        )
      )
    case "tool_approval_tool_server_gone":
      return t(
        msg(
          "This tool's server is no longer there, so this request is closed. Nothing was run."
        )
      )
    case "tool_approval_tool_unverifiable":
      return t(
        msg(
          "This tool couldn't be checked, so this request is closed. Nothing was run."
        )
      )
    case "tool_approval_call_differs":
      return t(
        msg(
          "This request no longer matches its card, so it is closed. Nothing was run. You can ask for it again."
        )
      )
    default:
      return undefined
  }
}
