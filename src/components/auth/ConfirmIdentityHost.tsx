import type { User } from "firebase/auth"
import { createSignal, lazy, Loading, onCleanup, Show, untrack } from "solid-js"
import { setConfirmIdentityHandler } from "@/lib/confirmIdentity"
import { handleLazyLoadError } from "@/lib/updateService"

const loadDialog = () => import("@/components/auth/ConfirmIdentityDialog")
const ConfirmIdentityDialog = lazy(loadDialog)

/** Shows "Confirm it's you" when a step asks for it. Renders nothing before. */
export function ConfirmIdentityHost() {
  const [request, setRequest] = createSignal<{
    user: User | undefined
    finish: (user: User | null) => void
  } | null>(null)
  let gone = false
  const unregister = setConfirmIdentityHandler(async (user) => {
    // First, so that a part that can't load fails the step, not the screen.
    try {
      await loadDialog()
    } catch (error) {
      handleLazyLoadError(error)
      throw error
    }
    if (gone) return null
    // One question at a time: a newer one replaces an open one.
    untrack(request)?.finish(null)
    return new Promise((resolve) => {
      setRequest({
        user,
        finish: (confirmed) => {
          setRequest(null)
          resolve(confirmed)
        },
      })
    })
  })
  onCleanup(() => {
    gone = true
    unregister()
    untrack(request)?.finish(null)
  })
  return (
    <Show when={request()} keyed>
      {(current) => (
        <Loading>
          <ConfirmIdentityDialog user={current.user} onDone={current.finish} />
        </Loading>
      )}
    </Show>
  )
}
