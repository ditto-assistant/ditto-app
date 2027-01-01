import { createEffect, lazy, Loading, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import {
  readSignedOutChats,
  setSignedOutChatsOpen,
  signedOutChatsOpen,
} from "./signedOutChats"

const SignedOutChatsDialog = lazy(() => import("./SignedOutChatsDialog"))

/**
 * Looks once per sign-in for chats made signed out, so the account menu offers
 * them only when there are some, and hosts the window that shows them.
 */
export default function SignedOutChatsController() {
  const { user } = useAuth()
  const uid = () => user()?.uid ?? null
  createEffect(uid, (current) => {
    setSignedOutChatsOpen(false)
    if (current) void readSignedOutChats(current)
  })
  return (
    <Show when={signedOutChatsOpen() ? uid() : null}>
      {(current) => (
        <Loading fallback={null}>
          <SignedOutChatsDialog
            uid={current()}
            onClose={() => setSignedOutChatsOpen(false)}
          />
        </Loading>
      )}
    </Show>
  )
}
