import { createSignal } from "solid-js"
import { localFallbackThreadTitle } from "@/lib/threadTitleDisplay"

/**
 * Which threads are waiting on a generated title, so their sidebar rows can
 * shimmer instead of showing the writer default they are stored with.
 *
 * A module-level signal, like `usePendingAgentThread`: the thread is created in
 * the send path and the rows that render it live in several sidebars, none of
 * which is an ancestor of the composer. Entries are small and short-lived —
 * one per thread whose first message is in flight.
 *
 * `fallback` is kept alongside so a thread the titler gave up on still shows
 * something about its own content instead of "Untitled chat". It is display
 * state only; nothing here is persisted, and a reload correctly falls back to
 * whatever the backend has stored.
 */
interface ThreadTitleState {
  /** A title request is in flight; the row shimmers. */
  generating: boolean
  /** Local stand-in from the opening prompt, shown if generating fails. */
  fallback: string
}

const [titleStates, setTitleStates] = createSignal<
  Readonly<Record<string, ThreadTitleState>>
>({})

/**
 * Marks a thread as awaiting its title and records the opening prompt as the
 * local stand-in. Call this the moment the thread exists, before the title
 * request is sent, so the row never renders its stored default.
 */
export function markThreadTitlePending(threadID: string, prompt: string) {
  if (!threadID) return
  setTitleStates((prev) => ({
    ...prev,
    [threadID]: {
      generating: true,
      fallback: localFallbackThreadTitle(prompt),
    },
  }))
}

/**
 * Ends the shimmer for a thread. `titled` says a real title landed, so the
 * local stand-in is dropped too and the row reads the stored title; otherwise
 * the stand-in is kept and shown in place of the neutral label.
 */
export function resolveThreadTitlePending(threadID: string, titled: boolean) {
  if (!threadID) return
  setTitleStates((prev) => {
    const current = prev[threadID]
    if (!current) return prev
    if (titled) {
      const { [threadID]: _dropped, ...rest } = prev
      return rest
    }
    return { ...prev, [threadID]: { ...current, generating: false } }
  })
}

/**
 * Drops one thread's entry. Called once a real title exists for it: the
 * stand-in can never win again, so keeping the entry only leaves the map
 * describing threads that are no longer in flight.
 */
export function forgetThreadTitleState(threadID: string) {
  if (!threadID) return
  setTitleStates((prev) => {
    if (!(threadID in prev)) return prev
    const { [threadID]: _dropped, ...rest } = prev
    return rest
  })
}

/** Drops every entry; used when the account or workspace scope resets. */
export function clearThreadTitlePending() {
  setTitleStates({})
}

/** Whether a title request for this thread is still in flight. */
export function isThreadTitlePending(threadID: string | null | undefined) {
  if (!threadID) return false
  return titleStates()[threadID]?.generating === true
}

/** The local stand-in for a thread, or "" when there is none. */
export function threadTitleFallback(threadID: string | null | undefined) {
  if (!threadID) return ""
  return titleStates()[threadID]?.fallback ?? ""
}

export { titleStates as threadTitleStates }
