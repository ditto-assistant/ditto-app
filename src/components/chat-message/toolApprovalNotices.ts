import { createSignal } from "solid-js"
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

const openAgainText = (t: Translate): string =>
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

type Answer = {
  code: string
  /** The card's `noteCode` before the approval, if known. Another is newer. */
  noteCode?: string
  /** When the card's row had last been read before the approval. */
  readAt?: number
}

// Some codes are only in the answer to an approval, so the last answer of each
// card is kept for this session. The card and the notifications read it here.
const answers = new Map<string, Answer>()
const MAX_ANSWERS = 200
const [answersChanged, noteAnswersChanged] = createSignal(0, {
  ownedWrite: true,
})

/** Keeps the answer to an approval if it says why the call did not run. */
export function rememberToolApprovalAnswer(
  uid: string,
  approvalId: string,
  code: string | undefined,
  before?: Omit<Answer, "code">
): void {
  const key = `${uid}:${approvalId}`
  const known = answers.delete(key)
  const same = (text: string) => text
  if (
    code &&
    (openToolApprovalText(same, code) ?? closedToolApprovalText(same, code))
  ) {
    answers.set(key, { code, ...before })
    const oldest = answers.keys().next().value
    if (answers.size > MAX_ANSWERS && oldest) answers.delete(oldest)
  } else if (!known) return
  noteAnswersChanged((count) => count + 1)
}

export function toolApprovalAnswer(
  uid: string,
  approvalId: string
): Answer | undefined {
  answersChanged()
  return answers.get(`${uid}:${approvalId}`)
}

/** What the last approval was answered with, and whether that closed it. */
export function toolApprovalAnswerText(
  t: Translate,
  uid: string,
  approvalId: string
): { text: string; closed: boolean } | undefined {
  const code = toolApprovalAnswer(uid, approvalId)?.code
  const closed = closedToolApprovalText(t, code)
  const text = closed ?? openToolApprovalText(t, code)
  return text ? { text, closed: !!closed } : undefined
}

/** What to say about the last answer in addition to the open card's own note. */
export const answerInAddition = (
  t: Translate,
  answer: Answer | undefined,
  row: NoticeRow | undefined
): string | undefined =>
  answer &&
  answer.code !== row?.noteCode &&
  (answer.noteCode ?? row?.noteCode ?? "") === (row?.noteCode ?? "")
    ? openToolApprovalText(t, answer.code)
    : undefined

// The tool itself is not known to be different, so trying again is enough.
const RETRY_CODES = new Set([
  "tool_approval_tool_unchecked",
  "tool_approval_tool_reconnect",
])

/** Whether a call can only be approved on its card, which says what changed. */
export function approvedOnCardOnly(
  uid: string,
  approvalId: string,
  row?: NoticeRow
): boolean {
  const answer = toolApprovalAnswer(uid, approvalId)
  return wasReopened(row) || (!!answer && !RETRY_CODES.has(answer.code))
}

/** Why a call was not run, for its notification. `row` while it is open. */
export function toolApprovalNotificationText(
  t: Translate,
  uid: string,
  approvalId: string,
  row: NoticeRow | undefined
): string | undefined {
  const answer = toolApprovalAnswer(uid, approvalId)
  if (!row) return closedToolApprovalText(t, answer?.code)
  const texts = [
    reopenedToolApprovalText(t, row),
    answerInAddition(t, answer, row),
  ].filter(Boolean)
  if (texts.length) return texts.join(" ")
  // Closed by its answer, yet still open on the server.
  return closedToolApprovalText(t, answer?.code) && openAgainText(t)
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
