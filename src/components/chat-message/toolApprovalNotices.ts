import { msg } from "@/i18n"
import type { useT } from "@/i18n"
import type { ToolApproval } from "@/api/chatToolApprovals"

type Translate = ReturnType<typeof useT>

type NoticeRow = { status: string } & Pick<ToolApproval, "note" | "noteCode">

/**
 * Why an approved call did not run, chosen by the server's machine code
 * (DITTO-4686): right before a call runs, the server compares it with its
 * card. These codes leave the card open, so it can be approved again.
 */
export function openToolApprovalText(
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
    case "tool_approval_arguments_changed":
      return t(
        msg(
          "Ditto filled in a detail that was missing on this card. Nothing was run. Please check it and approve it again."
        )
      )
    case "tool_approval_tool_unchecked":
      return t(
        msg(
          "Couldn't check this tool right now. Nothing was run. You can try again in a moment."
        )
      )
    case "tool_approval_tool_reconnect":
      return t(
        msg(
          "This tool needs to be reconnected first. Nothing was run. Reconnect it, then approve again."
        )
      )
    case "tool_approval_tool_owner_reconnect":
      return t(
        msg(
          "This connection is shared with you, and its owner has to reconnect it first. Nothing was run. You can approve again after that."
        )
      )
    case "approval_text_not_shown":
      return t(msg("Open this request and read it before you approve it."))
    case "tool_approval_not_started":
      return t(
        msg(
          "There was no time left to run this one. Nothing was run. You can approve it again."
        )
      )
    default:
      return undefined
  }
}

/** The call may have run: it did not answer in time. */
export const OUTCOME_UNKNOWN = "tool_approval_outcome_unknown"

/**
 * What an alert says once its request is over. The server writes the alert when
 * the call is held and never rewrites it, so its own words go on asking. Text
 * that describes the call itself stays.
 */
export function settledToolApprovalAlert(
  t: Translate,
  alert: { title: string; body: string }
): { title: string; body: string } {
  return {
    title: alert.title.replace(/^Approval needed:\s*(?=\S)/, ""),
    body: /\bis waiting for you\. It has not run\.$/i.test(alert.body)
      ? t(msg("This request was already decided or has expired."))
      : alert.body,
  }
}

/** The codes that closed the card. But for one, nothing was run. */
export function closedToolApprovalText(
  t: Translate,
  code: string | null | undefined
): string | undefined {
  switch (code) {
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
    case "tool_approval_action_gone":
      return t(
        msg(
          "This action is no longer available, so this request is closed. Nothing was run."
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
    case "memory_changed":
      return t(
        msg(
          "This memory has changed since, so nothing was done. A new request with the current text is in your notifications."
        )
      )
    case "memory_unavailable":
      return t(
        msg(
          "Nothing was changed. The job, its chat or the memory may be gone, or you no longer have access to it."
        )
      )
    case OUTCOME_UNKNOWN:
      return t(
        msg(
          "We don't know whether this ran. Please check before you ask for it again."
        )
      )
    default:
      return undefined
  }
}

/** For a card that is open again without a reason this version knows. */
export const openAgainText = (t: Translate): string =>
  t(
    msg(
      "This request wasn't run and is open again. Please check it before you approve."
    )
  )

/** Whether the server says that this pending card was opened again. */
export const wasReopened = (row: NoticeRow | undefined): boolean =>
  row?.status === "pending" && Boolean(row.noteCode?.trim() || row.note?.trim())

/**
 * What the server keeps on a card it opened again. A code this version does
 * not know gets a general sentence, never the server's own text.
 */
export function reopenedToolApprovalText(
  t: Translate,
  row: NoticeRow | undefined
): string | undefined {
  if (!row || !wasReopened(row)) return undefined
  return openToolApprovalText(t, row.noteCode) ?? openAgainText(t)
}

// The tool itself is not known to be different, so trying again is enough.
const RETRY_CODES = new Set([
  "tool_approval_tool_unchecked",
  "tool_approval_tool_reconnect",
  "tool_approval_tool_owner_reconnect",
  "tool_approval_not_started",
  "approval_text_not_shown",
])

/** Why an approval was answered without a result of the call. */
export type ToolApprovalRefusal = {
  /** The reason, in the app's own words. */
  notRun: string
  /** The answer closed the card. */
  closed: boolean
  /** The call may have run. */
  outcomeUnknown: boolean
  /** The tool may be another one now. Its card says what it is. */
  toolChanged: boolean
}

export function toolApprovalRefusal(
  t: Translate,
  code: string | null | undefined
): ToolApprovalRefusal | undefined {
  const closing = closedToolApprovalText(t, code)
  const notRun = closing ?? openToolApprovalText(t, code)
  return notRun
    ? {
        notRun,
        closed: !!closing,
        outcomeUnknown: code === OUTCOME_UNKNOWN,
        toolChanged: !closing && !RETRY_CODES.has(code ?? ""),
      }
    : undefined
}

// Characters that are not visible or that change the reading direction.
const HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\n\t])\p{Cc}/gu

// Scripts that join letters write words with these two between them.
const JOINING =
  "\\p{Script=Arabic}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Gurmukhi}\\p{Script=Gujarati}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}\\p{Script=Malayalam}\\p{Script=Sinhala}"
// The only invisible characters that stay as they are: one between two letters
// of such a script, one between two emoji, and one selector after an emoji or in a
// keycap. A run of them, or one anywhere else, could carry a hidden text.
const EXPECTED = new RegExp(
  [
    `(?<=[${JOINING}])(?:\\u200c|\\u200d)(?=[${JOINING}])`,
    "(?<=\\p{Extended_Pictographic}\\ufe0f?|\\p{Emoji_Modifier})\\u200d(?=\\p{Extended_Pictographic})",
    "(?<=\\p{Extended_Pictographic})(?:\\ufe0e|\\ufe0f)",
    "(?<=[0-9#*])\\ufe0f(?=\\u20e3)",
  ].join("|"),
  "gu"
)

/**
 * Text that will be stored or published, with every character that can't be
 * seen or that reorders the line written out as [U+202E]. Dropping them, as
 * visibleToolText does, would hide what the person approves.
 */
export function revealHiddenText(text: string): {
  text: string
  hidden: boolean
} {
  const kept = new Set<number>()
  if (/\u200c|\u200d|\ufe0e|\ufe0f/.test(text))
    for (const match of text.matchAll(EXPECTED)) kept.add(match.index)
  let hidden = false
  const shown = text.replace(HIDDEN, (char, offset: number) => {
    if (kept.has(offset) || (char === "\r" && text[offset + 1] === "\n"))
      return char
    hidden = true
    const code = (char.codePointAt(0) ?? 0).toString(16).toUpperCase()
    return `[U+${code.padStart(4, "0")}]`
  })
  return { text: shown, hidden }
}

/** Text from a tool's server as plain, visible characters. */
export const visibleToolText = (text: string | null | undefined): string =>
  (text ?? "")
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(HIDDEN, "")
    .trim()

/** The host a tool's server names, in the ASCII form it is reached at. */
export function visibleToolHost(host: string | null | undefined): string {
  const name = visibleToolText(host).replace(/\s+/g, "")
  if (!name) return ""
  for (const authority of [name, `[${name}]`]) {
    try {
      return new URL(`https://${authority}`).hostname
    } catch {
      // Not a host in this form.
    }
  }
  return encodeURI(name)
}
