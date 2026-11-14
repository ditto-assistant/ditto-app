import {
  ECHO_BLANK,
  type EchoQuestion,
  type EchoRound,
  type EchoSubject,
} from "@/api/echo"

/** One question's outcome as the progress pips and share grid draw it. */
export type EchoMark = "right" | "wrong" | "disputed" | "open"

export function echoMark(question: EchoQuestion): EchoMark {
  const result = question.result
  if (!result) return "open"
  if (result.correct) return "right"
  return result.disputed ? "disputed" : "wrong"
}

const GRID: Record<EchoMark, string> = {
  right: "🟩",
  wrong: "🟥",
  disputed: "🟨",
  open: "⬜",
}

/**
 * The shareable result: a number, a score and coloured squares. It carries no
 * subject, prompt or answer, so posting it reveals nothing private.
 */
export function echoShareText(round: EchoRound): string {
  const squares = round.questions.map((q) => GRID[echoMark(q)]).join("")
  const streak = round.streak.current > 1 ? ` · ${round.streak.current}🔥` : ""
  return `Echo #${round.number} ${round.score}/${round.questions.length}${streak}\n${squares}`
}

/** The prompt split around its blank, for drawing the slot inline. */
export function splitPrompt(prompt: string): [string, string] {
  const at = prompt.indexOf(ECHO_BLANK)
  if (at < 0) return [prompt, ""]
  return [prompt.slice(0, at), prompt.slice(at + ECHO_BLANK.length)]
}

/** The first question still to answer, or the length when all are done. */
export function nextOpenIndex(round: EchoRound): number {
  const at = round.questions.findIndex((q) => !q.result)
  return at < 0 ? round.questions.length : at
}

export interface EchoRecallView {
  strongest?: EchoSubject
  fading?: EchoSubject
}

const rate = (s: EchoSubject) => (s.total ? s.correct / s.total : 0)

/**
 * The subject remembered best and the one fading most, over recent rounds.
 * A fading subject is below half; one guess is not a trend for either.
 */
export function echoRecall(subjects: EchoSubject[]): EchoRecallView {
  const ranked = subjects.filter((s) => s.total > 0)
  const strongest = ranked.find((s) => rate(s) >= 0.5)
  const fading = [...ranked]
    .reverse()
    .find((s) => rate(s) < 0.5 && s.subject !== strongest?.subject)
  return { strongest, fading }
}

/** Keys 1–4 pick a choice; anything else is not a game key. */
export function choiceForKey(key: string, choices: number): number | null {
  const n = Number.parseInt(key, 10)
  if (!Number.isInteger(n) || String(n) !== key) return null
  return n >= 1 && n <= choices ? n - 1 : null
}
