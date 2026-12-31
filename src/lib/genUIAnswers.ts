import { createSignal } from "solid-js"

/**
 * What the user answered on each Gen UI card, keyed by uiId.
 *
 * Two writers: the composer's claim handler records live submits the moment
 * they send, and ChatFeed's collector records durable answers from history —
 * the backend stamps `a2ui` on the answering turn's text part (backend#2224),
 * so the answer text plus its action label survive reloads. The card renders
 * this as its "You answered" footer.
 */
export type GenUIAnswer = {
  label: string
  response: string
  /** The action that sent it. Tells a skipped card from an answered one. */
  actionId?: string
}

/**
 * The action id a card sends when the person skips it. The card adds this
 * button itself, so the question is never a dead end when it is the wrong one.
 */
export const GEN_UI_SKIP_ACTION_ID = "skip_question"

export const isGenUISkip = (answer: GenUIAnswer): boolean =>
  answer.actionId === GEN_UI_SKIP_ACTION_ID

/** The action id a card sends when the person types an answer of their own. */
export const GEN_UI_FREE_TEXT_ACTION_ID = "free_text_reply"

const [answers, setAnswers] = createSignal<ReadonlyMap<string, GenUIAnswer>>(
  new Map()
)

export function registerGenUIAnswer(uiId: string, answer: GenUIAnswer): void {
  if (!uiId || !answer.response) return
  setAnswers((current) => {
    const existing = current.get(uiId)
    if (
      existing &&
      existing.response === answer.response &&
      existing.label === answer.label &&
      existing.actionId === answer.actionId
    ) {
      return current
    }
    const next = new Map(current)
    next.set(uiId, answer)
    return next
  })
}

export function genUIAnswerFor(uiId: string): GenUIAnswer | undefined {
  return answers().get(uiId)
}

/** Test-only reset. */
export function clearGenUIAnswers(): void {
  setAnswers(new Map())
}
