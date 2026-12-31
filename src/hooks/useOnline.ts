import { type Accessor, createSignal, onSettled } from "solid-js"

const readOnline = (): boolean =>
  typeof navigator === "undefined" || navigator.onLine !== false

/**
 * Reactive: whether the browser reports a network. This is what a send checks
 * too (SendMessage's offlineSendBlock).
 *
 * Not TanStack's `onlineManager`: it assumes "online" until the first event,
 * so a page opened while offline never learns that it is.
 */
export function useOnline(): Accessor<boolean> {
  const [online, setOnline] = createSignal(readOnline())
  onSettled(() => {
    const update = () => setOnline(readOnline())
    window.addEventListener("online", update)
    window.addEventListener("offline", update)
    update()
    return () => {
      window.removeEventListener("online", update)
      window.removeEventListener("offline", update)
    }
  })
  return online
}
