/**
 * Claude Code's `AskUserQuestion` tool, as it arrives on an inference trace.
 *
 * The harness sends the questions as tool-call arguments and, once the person
 * has chosen, sends the selections back as a *prose* tool result:
 *
 *   Your questions have been answered: "<question>"="<label>", "<question2>"=…
 *   You can now continue with these answers in mind.
 *
 * That sentence is the only record of what was answered, and the trace view
 * used to show it as a raw blob next to a raw JSON argument dump. Parsing it
 * back into question/answer pairs is what lets the trace show the exchange.
 *
 * Answers are matched by anchoring on the exact question text from the call, so
 * questions and answers containing quotes, commas or newlines still split
 * correctly (verified against 111 recorded exchanges).
 */

export interface AskUserQuestionOption {
  label: string
  description?: string
}

export interface AskUserQuestion {
  question: string
  header?: string
  multiSelect?: boolean
  options: AskUserQuestionOption[]
}

export interface AskUserAnswer {
  /** Offered option labels the person picked. */
  selected: string[]
  /** Free text they typed instead of, or alongside, an option. */
  custom?: string
  /** Text they added under "Other" when no option was selected. */
  notes?: string
  /** The option preview they were looking at when they chose. */
  preview?: string
  /** They closed the prompt without answering. */
  dismissed?: boolean
}

export type AskUserQuestionStatus =
  | "answered"
  | "pending"
  | "dismissed"
  | "interrupted"

export interface AskUserQuestionExchange {
  questions: AskUserQuestion[]
  /** Answer per question, aligned by index; null when that one went unanswered. */
  answers: (AskUserAnswer | null)[]
  status: AskUserQuestionStatus
  /** Why the harness never collected an answer, when status is "interrupted". */
  interruption?: string
  /** Answer prose that could not be matched back to a question. */
  unmatched?: string
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const resultText = (output: unknown): string => {
  if (typeof output === "string") return output
  const content = record(output)?.content
  return typeof content === "string" ? content : ""
}

const ASK_USER_QUESTION_TOOL = "AskUserQuestion"

export function isAskUserQuestionTool(name?: string): boolean {
  return name === ASK_USER_QUESTION_TOOL
}

/** The harness's answer prose, recognizable without the originating call. */
export function isAskUserQuestionResult(output: unknown): boolean {
  return /^(Your questions have been answered|The user answered): "/.test(
    resultText(output)
  )
}

/** Trailing instructions the harness appends after the last answer. */
const TRAILERS = [
  ". You can now continue with these answers in mind.",
  ". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.",
  ". Read the answers carefully - they may request clarification, changes, or that you not proceed - and follow what they actually say.",
]

const NO_OPTION = "(no option selected)"
const NOTES = " notes: "
const PREVIEW = " selected preview:\n"
const DISMISSED = "[User dismissed"

const text = (value: unknown): string =>
  typeof value === "string" ? value : ""

/** Tool arguments arrive as a JSON string, already-parsed JSON, or mid-stream. */
const asObject = (value: unknown): Record<string, unknown> | null => {
  if (typeof value !== "string") return record(value)
  const trimmed = value.trim()
  if (!trimmed.startsWith("{")) return null
  try {
    return record(JSON.parse(trimmed))
  } catch {
    // still streaming: not valid JSON yet
    return null
  }
}

/** Reads the questions out of an AskUserQuestion tool call. */
export function parseAskUserQuestions(args: unknown): AskUserQuestion[] | null {
  const parsed = asObject(args)
  const raw = parsed?.questions
  if (!Array.isArray(raw)) return null
  const questions: AskUserQuestion[] = []
  for (const entry of raw) {
    const question = record(entry)
    if (!question) continue
    const options = Array.isArray(question.options) ? question.options : []
    questions.push({
      question: text(question.question),
      header: text(question.header) || undefined,
      multiSelect: question.multiSelect === true,
      options: options.flatMap((value) => {
        const option = record(value)
        const label = text(option?.label)
        if (!label) return []
        return [
          {
            label,
            description: text(option?.description) || undefined,
          },
        ]
      }),
    })
  }
  return questions.length > 0 ? questions : null
}

/** Splits "label a, label b" only when every piece is a real offered option. */
const splitSelection = (
  value: string,
  labels: string[]
): string[] | undefined => {
  if (labels.includes(value)) return [value]
  const pieces = value.split(",").map((piece) => piece.trim())
  if (pieces.length > 1 && pieces.every((piece) => labels.includes(piece)))
    return pieces
  return undefined
}

const parseAnswerValue = (
  value: string,
  question: AskUserQuestion
): AskUserAnswer => {
  let body = value
  let preview: string | undefined
  const previewAt = body.indexOf(PREVIEW)
  if (previewAt >= 0) {
    preview = body.slice(previewAt + PREVIEW.length)
    body = body.slice(0, previewAt)
  }
  if (body.startsWith('"') && body.endsWith('"') && body.length > 1)
    body = body.slice(1, -1)

  if (body.startsWith(DISMISSED)) return { selected: [], dismissed: true }

  let notes: string | undefined
  const notesAt = body.indexOf(NOTES)
  if (notesAt >= 0) {
    notes = body.slice(notesAt + NOTES.length).trim() || undefined
    body = body.slice(0, notesAt)
  }
  if (body.startsWith(NO_OPTION)) body = body.slice(NO_OPTION.length).trim()

  const labels = question.options.map((option) => option.label)
  const selected = body ? splitSelection(body, labels) : undefined
  return {
    selected: selected ?? [],
    custom: selected || !body ? undefined : body,
    notes,
    preview,
  }
}

const stripTrailer = (value: string): string => {
  for (const trailer of TRAILERS)
    if (value.endsWith(trailer)) return value.slice(0, -trailer.length)
  return value
}

/**
 * Matches the harness's answer sentence back onto the questions that were
 * asked. Every answer is located by its own question text, so an answer that
 * itself contains `", "` or a quoted phrase cannot bleed into its neighbour.
 */
function parseAskUserAnswers(
  output: unknown,
  questions: AskUserQuestion[]
): { answers: (AskUserAnswer | null)[]; unmatched?: string } {
  const answers: (AskUserAnswer | null)[] = questions.map(() => null)
  const content = resultText(output)
  if (!content) return { answers }

  const anchors = questions
    .map((question, index) => {
      const anchor = `"${question.question}"=`
      const at = question.question ? content.indexOf(anchor) : -1
      return { at, index, length: anchor.length }
    })
    .filter((anchor) => anchor.at >= 0)
    .sort((a, b) => a.at - b.at)

  if (anchors.length === 0) {
    const prose = stripTrailer(content).trim()
    return { answers, unmatched: prose || undefined }
  }

  anchors.forEach((anchor, position) => {
    const next = anchors[position + 1]
    // ", " joins one answer to the next question's opening quote.
    const end = next ? next.at - 2 : content.length
    const value = content.slice(anchor.at + anchor.length, end)
    answers[anchor.index] = parseAnswerValue(
      next ? value : stripTrailer(value),
      questions[anchor.index]
    )
  })
  return { answers }
}

const isErrorResult = (output: unknown): string | undefined => {
  const content = resultText(output)
  if (
    /^Tool permission request failed|^Error: |^The user doesn't want/.test(
      content
    )
  )
    return content
  const wrapped = record(output)
  if (wrapped?.is_error === true && content) return content
  return undefined
}

/**
 * Builds the question-and-answer exchange for one AskUserQuestion tool call.
 * `result` is the paired tool result, when the trace recorded one.
 */
export function parseAskUserQuestionExchange(
  args: unknown,
  result?: unknown
): AskUserQuestionExchange | null {
  const questions = parseAskUserQuestions(args)
  if (!questions) return null
  if (result === undefined || result === null || resultText(result) === "")
    return { questions, answers: questions.map(() => null), status: "pending" }

  const interruption = isErrorResult(result)
  if (interruption)
    return {
      questions,
      answers: questions.map(() => null),
      status: "interrupted",
      interruption,
    }

  const { answers, unmatched } = parseAskUserAnswers(result, questions)
  const given = answers.filter((answer) => answer !== null)
  const status: AskUserQuestionStatus =
    given.length > 0 && given.every((answer) => answer?.dismissed)
      ? "dismissed"
      : given.length > 0 || unmatched
        ? "answered"
        : "pending"
  return { questions, answers, status, unmatched }
}

/** True when the person supplied anything at all for this question. */
export function hasAnswerContent(answer: AskUserAnswer | null): boolean {
  if (!answer) return false
  return (
    answer.selected.length > 0 ||
    !!answer.custom ||
    !!answer.notes ||
    !!answer.dismissed
  )
}

/** Short summary for a collapsed row, e.g. "Backend target: Shared QA lane". */
export function summarizeAskUserQuestion(
  exchange: AskUserQuestionExchange
): string {
  const parts: string[] = []
  exchange.questions.forEach((question, index) => {
    const answer = exchange.answers[index]
    if (!hasAnswerContent(answer)) return
    const value = answer!.dismissed
      ? "dismissed"
      : answer!.selected.length > 0
        ? answer!.selected.join(", ")
        : answer!.custom || answer!.notes || ""
    if (!value) return
    parts.push(question.header ? `${question.header}: ${value}` : value)
  })
  return parts.join(" · ")
}
