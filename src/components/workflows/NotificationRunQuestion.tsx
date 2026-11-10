import { type Component, createMemo, Show, untrack } from "solid-js"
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
  /** An answer sent from here was accepted. */
  onAnswered?: () => void
}> = (props) => {
  const run = useRecipeRunDetail(() => props.runId)
  const question = createMemo(() =>
    run.isSuccess ? pendingQuestion(run.data) : undefined
  )
  const answer = useAnswerRecipeRun()
  return (
    <Show when={question()?.stepRun.id} keyed>
      {(_stepRunId) => (
        <RunQuestionForm
          embedded
          notification
          form={untrack(() => question()!.form)}
          pending={answer.isPending}
          onAnswer={(answers) => {
            // Not on send: a refused answer leaves the question open, and
            // its row must not read as settled.
            void answer
              .mutate({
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
