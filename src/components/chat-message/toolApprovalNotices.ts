import { msg } from "@/i18n"
import type { useT } from "@/i18n"
import type { ToolApproval } from "@/api/chatToolApprovals"

type Translate = ReturnType<typeof useT>

type NoticeRow = { status: string } & Pick<
  ToolApproval,
  "note" | "noteCode" | "toolHost" | "toolDescription"
>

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
    default:
      return undefined
  }
}

/** The codes that closed the card without running anything. */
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
  return (
    openToolApprovalText(t, row.noteCode) ??
    t(
      msg(
        "This request wasn't run and is open again. Please check it before you approve."
      )
    )
  )
}

type Answer = { code: string; row?: string }

const rowMark = (row: NoticeRow): string =>
  JSON.stringify([row.status, row.noteCode, row.toolHost, row.toolDescription])

// Some codes are only in the answer to an approval, and the chat rebuilds a
// card when its thread is opened again, so the last answer of each card is kept
// for this session. A decision clears it.
const answers = new Map<string, Answer>()
const MAX_ANSWERS = 200

/**
 * `row` is the card's row as it was when the answer arrived. Without it, the
 * first row the answer is read with counts as that.
 */
export function rememberToolApprovalAnswer(
  uid: string,
  approvalId: string,
  code: string | undefined,
  row?: NoticeRow
): void {
  const key = `${uid}:${approvalId}`
  answers.delete(key)
  if (!code) return
  answers.set(key, { code, row: row && rowMark(row) })
  const oldest = answers.keys().next().value
  if (answers.size > MAX_ANSWERS && oldest) answers.delete(oldest)
}

/**
 * The code the last approval of this open card was answered with, unless the
 * server's row has changed since or already says the same.
 */
export function toolApprovalAnswer(
  uid: string,
  approvalId: string,
  row: NoticeRow | undefined
): string | undefined {
  const answer = answers.get(`${uid}:${approvalId}`)
  if (!row || !answer || answer.code === row.noteCode) return undefined
  answer.row ??= rowMark(row)
  return answer.row === rowMark(row) ? answer.code : undefined
}

// The tool itself is not known to be different, so trying again is enough.
const RETRY_CODES = new Set([
  "tool_approval_tool_unchecked",
  "tool_approval_tool_reconnect",
])

/** What an approval was just answered with, for a list without its row. */
export function toolApprovalAnswerText(
  t: Translate,
  uid: string,
  approvalId: string
): { text: string; closed: boolean; mustCheck: boolean } | undefined {
  const code = answers.get(`${uid}:${approvalId}`)?.code
  const closed = closedToolApprovalText(t, code)
  if (closed) return { text: closed, closed: true, mustCheck: false }
  const open = openToolApprovalText(t, code)
  return open && code
    ? { text: open, closed: false, mustCheck: !RETRY_CODES.has(code) }
    : undefined
}

/** The same reasons as on the card, as one text for the notifications. */
export function toolApprovalNoticeSummary(
  t: Translate,
  uid: string,
  approvalId: string,
  row: NoticeRow
): string | undefined {
  const parts = [
    reopenedToolApprovalText(t, row),
    openToolApprovalText(t, toolApprovalAnswer(uid, approvalId, row)),
  ].filter(Boolean)
  return parts.length ? parts.join(" ") : undefined
}

/** What there is to check about a tool before it can be approved again. */
export type ToolApprovalCheck = { host: string; description: string }

/**
 * Set while a pending call has to be checked again because its tool is
 * different or was not compared yet. Empty until the server's row says what
 * the tool is now.
 */
export function toolApprovalCheck(
  uid: string,
  approvalId: string,
  row: NoticeRow
): ToolApprovalCheck | undefined {
  if (wasReopened(row))
    return {
      host: visibleToolHost(row.toolHost),
      description: visibleToolText(row.toolDescription),
    }
  const code = toolApprovalAnswer(uid, approvalId, row)
  return code && !RETRY_CODES.has(code)
    ? { host: "", description: "" }
    : undefined
}

// Characters that are not visible or that change the reading direction.
const HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\n\t])\p{Cc}/gu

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
