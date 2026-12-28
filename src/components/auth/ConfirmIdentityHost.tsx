import type { User } from "firebase/auth"
import { createSignal, lazy, Loading, onCleanup, Show } from "solid-js"
import {
  type Confirmed,
  type ConfirmStep,
  setConfirmIdentityHandler,
} from "@/lib/confirmIdentity"
import { handleLazyLoadError } from "@/lib/updateService"

const loadDialog = () => import("@/components/auth/ConfirmIdentityDialog")
const ConfirmIdentityDialog = lazy(loadDialog)

type Question = {
  user: User
  step: ConfirmStep
  finish: (confirmed: Confirmed | null) => void
}

/** Shows "Confirm it's you" when a step asks for it. Renders nothing before. */
export function ConfirmIdentityHost() {
  const [shown, setShown] = createSignal<Question | null>(null)
  let open: Question | null = null
  let gone = false
  const unregister = setConfirmIdentityHandler(async (user, step) => {
    // First, so that a part that can't load fails the step, not the screen.
    try {
      await loadDialog()
    } catch (error) {
      handleLazyLoadError(error)
      throw error
    }
    if (gone) return null
    // One question at a time: a newer one replaces an open one.
    open?.finish(null)
    return new Promise((resolve) => {
      const question: Question = {
        user,
        step,
        // A late answer to a closed question must not close the next one.
        finish: (confirmed) => {
          if (open === question) {
            open = null
            setShown(null)
          }
          resolve(confirmed)
        },
      }
      open = question
      setShown(question)
    })
  })
  onCleanup(() => {
    gone = true
    unregister()
    open?.finish(null)
  })
  return (
    <Show when={shown()} keyed>
      {(question) => (
        <Loading>
          <ConfirmIdentityDialog
            user={question.user}
            step={question.step}
            onDone={question.finish}
          />
        </Loading>
      )}
    </Show>
  )
}
