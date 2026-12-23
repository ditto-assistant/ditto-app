import { createSignal } from "solid-js"

// Over a full-view artifact the conversation floats as a mini chat. When the
// artifact opens its own chat (Edit with Ditto), that chat takes over and the
// mini chat steps aside, so the artifact never shows two chats at once
// (FB-152). The mini chat comes back, draft and scroll intact, when the
// artifact chat closes.
//
// Holders are counted so two previews (or a remount racing a cleanup) cannot
// release each other's claim. The write can land in an effect cleanup that
// runs inside an owned scope, hence ownedWrite.
const [holders, setHolders] = createSignal(0, { ownedWrite: true })

export const floatingChatYielded = (): boolean => holders() > 0

/** Claims the floating chat's place; call the returned function to give it back. */
export function yieldFloatingChat(): () => void {
  setHolders((count) => count + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    setHolders((count) => Math.max(0, count - 1))
  }
}
