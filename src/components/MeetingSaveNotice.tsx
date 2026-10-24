import { createSignal, Show } from "solid-js"
import { fetchMemoryByPairID } from "@/api/getSingleMemory"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useAuth } from "@/hooks/useAuth"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { T } from "@/i18n"

/** Keeps the backend's save receipt visible independently of the live overlay. */
export function MeetingSaveNotice() {
  const live = useLiveMode()
  const auth = useAuth()
  const [opening, setOpening] = createSignal(false)
  const [openFailed, setOpenFailed] = createSignal(false)
  async function openMeeting() {
    const saved = live.meetingSave?.()
    if (!saved?.pairId || saved.uid !== auth.user()?.uid || opening()) return
    setOpening(true)
    setOpenFailed(false)
    try {
      const memory = await fetchMemoryByPairID(saved.pairId, saved.kgId)
      if (saved.uid === auth.user()?.uid) setPendingMemory(memory)
    } catch {
      setOpenFailed(true)
    } finally {
      setOpening(false)
    }
  }
  return (
    <Show when={live.meetingSave?.()}>
      {(saved) => (
        <section
          class="mx-3 my-3 rounded-xl border border-border bg-muted/40 p-4 text-sm"
          aria-label="Meeting save status"
        >
          <div role="status" aria-live="polite">
            <p class="font-medium">
              {saved().status === "saving" ? (
                <T>Saving meeting…</T>
              ) : saved().status === "saved" ? (
                <T>Meeting saved</T>
              ) : saved().status === "empty" ? (
                <T>No meeting transcript was captured</T>
              ) : saved().status === "failed" ? (
                <T>Meeting could not be saved</T>
              ) : (
                <T>Meeting save has not been confirmed</T>
              )}
            </p>
            <Show when={saved().title}>
              <p class="mt-1">{saved().title}</p>
            </Show>
            <p class="mt-1 text-muted-foreground">
              {saved().graphLabel} · {saved().threadLabel}
            </p>
            <p class="mt-1 text-muted-foreground">
              {saved().status === "saved" ? (
                <T>
                  Notes and the captured transcript are in the chat where you
                  started this meeting.
                </T>
              ) : saved().status === "saving" ? (
                <T>You can keep using Ditto while this finishes.</T>
              ) : (
                <T>Check the starting chat before recording again.</T>
              )}
            </p>
          </div>
          <Show when={saved().status === "saved"}>
            <button
              type="button"
              class="mt-3 rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
              disabled={opening()}
              onClick={() => void openMeeting()}
            >
              {opening() ? <T>Opening…</T> : <T>Open meeting</T>}
            </button>
          </Show>
          <Show when={openFailed()}>
            <p role="alert" class="mt-2">
              <T>Could not open the meeting. Please try again.</T>
            </p>
          </Show>
          <Show when={saved().status !== "saving"}>
            <button
              type="button"
              class="ml-3 mt-3 rounded-md px-3 py-2 text-muted-foreground"
              onClick={live.dismissMeetingSave}
            >
              <T>Dismiss</T>
            </button>
          </Show>
        </section>
      )}
    </Show>
  )
}
