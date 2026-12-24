import { type Component, createMemo, Show, untrack } from "solid-js"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { DittoHTTPError } from "@/types/errors"
import { pendingQuestion } from "@/api/recipes"
import { useAnswerRecipeRun, useRecipeRunDetail } from "@/hooks/useRecipes"
import { RunQuestionForm } from "./RunQuestionForm"

/**
 * The question a run is stopped on, inside the notification that says so.
 * Renders nothing when the run is not waiting on a question (it was answered
 * elsewhere, or it is waiting on an approval, which the run page handles).
 */
export const NotificationRunQuestion: Component<{
  recipeId: string
  runId: string
  stepRunId: string
  /** An answer sent from here was accepted. */
  onAnswered?: () => void
}> = (props) => {
  const run = useRecipeRunDetail(() => props.runId)
  const question = createMemo(() => {
    if (
      run.isError &&
      run.error instanceof DittoHTTPError &&
      [401, 403, 404].includes(run.error.status)
    )
      return
    const detail = untrackedQueryData(run)
    if (detail?.id !== props.runId || detail.recipeId !== props.recipeId) return
    const q = pendingQuestion(detail)
    return q?.stepRun.id === props.stepRunId ? q : undefined
  })
  const answer = useAnswerRecipeRun()
  return (
    <Show when={question()?.stepRun.id} keyed>
      {(stepRunId) => (
        <RunQuestionForm
          embedded
          notification
          form={untrack(() => question()!.form)}
          pending={answer.isPending}
          onAnswer={(answers) => {
            // Not on send: a refused answer leaves the question open, and
            // its row must not read as settled.
            return answer
              .mutate({
                stepRunId,
                runId: props.runId,
                recipeId: props.recipeId,
                answers,
              })
              .then(
                () => props.onAnswered?.(),
                () => {}
              )
          }}
        />
      )}
    </Show>
  )
}
