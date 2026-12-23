import { AudioWaveform, X } from "lucide-solid"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, useT } from "@/i18n"
import { DICTATION_SAMPLE_RATE } from "@/lib/dictation/pcmAudio"
import {
  deleteRecording,
  listRecordings,
  onRecordingsChanged,
  type StoredRecording,
} from "@/lib/dictation/recordingStore"

interface DictationRecoveryNoticeProps {
  /** Signed-in account; recordings from other accounts are never shown. */
  uid: string | undefined
  /** Re-read the device store when this changes (e.g. the recorder closed). */
  refreshKey: unknown
  onRecover: (recordingId: string) => void
}

function formatDuration(samples: number, sampleRate: number): string {
  const seconds = Math.max(1, Math.round(samples / (sampleRate || 1)))
  const mins = Math.floor(seconds / 60)
  return `${mins}:${(seconds % 60).toString().padStart(2, "0")}`
}

/**
 * Offers back a dictation recording that never reached the composer: the tab
 * was closed or reloaded mid-recording, or transcription failed and the
 * person left. The audio is on this device only (recordingStore).
 */
export default function DictationRecoveryNotice(
  props: DictationRecoveryNoticeProps
) {
  const t = useT()
  const confirm = useConfirmationDialog()
  const [recording, setRecording] = createSignal<StoredRecording | null>(null)
  let readSeq = 0
  let recheckTimer: ReturnType<typeof setTimeout> | undefined

  const refresh = (uid: string | undefined) => {
    const seq = ++readSeq
    if (recheckTimer !== undefined) clearTimeout(recheckTimer)
    recheckTimer = undefined
    if (!uid) {
      setRecording(null)
      return
    }
    void listRecordings(uid).then((list) => {
      if (seq !== readSeq) return
      setRecording(list.recordings[0] ?? null)
      // A recording left by a tab that just closed or reloaded looks live for
      // a few seconds; look again once it is offerable.
      if (list.recheckAt !== null) {
        const delay = Math.max(250, list.recheckAt - Date.now() + 250)
        recheckTimer = setTimeout(() => refresh(props.uid), delay)
      }
    })
  }

  // Another tab (or this one) stopped, recovered or deleted a recording.
  onCleanup(onRecordingsChanged(() => refresh(props.uid)))
  onCleanup(() => {
    readSeq += 1
    if (recheckTimer !== undefined) clearTimeout(recheckTimer)
  })

  createEffect(
    () => [props.uid, props.refreshKey] as const,
    ([uid]) => {
      refresh(uid)
    }
  )

  const handleDiscard = async (id: string) => {
    // A saved recording may be the only copy of a long thought: confirm.
    const ok = await confirm.requestConfirmation({
      title: t(msg("Discard this recording?")),
      content: t(
        msg("The audio is deleted from this device and cannot be recovered.")
      ),
      confirmLabel: t(msg("Discard")),
      variant: "destructive",
    })
    if (!ok) return
    // Refresh shows the truth either way, so a failed delete leaves the
    // recording offered rather than hidden.
    await deleteRecording(id).catch(() => {})
    refresh(props.uid)
  }

  return (
    <Show when={recording()}>
      {(current) => (
        <div
          role="status"
          aria-live="polite"
          data-testid="dictation-recovery-notice"
          // The composer body is a three-column grid with an overlay behind
          // its rows: span every column (auto-placed, it was squeezed into
          // the narrow first one) and sit above the overlay, like the reply
          // and edit banners.
          class="relative z-[2] col-span-full flex w-full min-w-0 items-center gap-2 rounded-[22px] border border-border bg-card px-2.5 py-1.5 text-sm"
        >
          <AudioWaveform
            class="h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1 leading-snug text-foreground">
            {t(
              msg("Unsent voice recording ({{duration}}) saved on this device"),
              {
                duration: formatDuration(
                  current().samples,
                  current().sampleRate || DICTATION_SAMPLE_RATE
                ),
              }
            )}
          </span>
          <Button
            variant="outline"
            class="min-h-11 shrink-0"
            data-testid="dictation-recovery-recover"
            onClick={() => props.onRecover(current().id)}
          >
            {t(msg("Recover"))}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="h-11 w-11 shrink-0 rounded-full"
            data-testid="dictation-recovery-discard"
            aria-label={t(msg("Discard saved recording"))}
            onClick={() => void handleDiscard(current().id)}
          >
            <X class="h-5 w-5" />
          </Button>
        </div>
      )}
    </Show>
  )
}
