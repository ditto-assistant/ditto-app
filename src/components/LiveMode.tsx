import { NotebookPen, Square } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { LiveModeApprovalDialog } from "@/components/LiveModeApprovalDialog"
import { Button } from "@/components/ui/button"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { T } from "@/i18n"
import { returnFocusAfterLiveEnd } from "@/lib/liveEndFocus"

function formatMeetingTime(elapsedSeconds: number): string {
  const hours = Math.floor(elapsedSeconds / 3600)
  const minutes = Math.floor((elapsedSeconds % 3600) / 60)
  const seconds = elapsedSeconds % 60
  const clock = `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`
  return hours > 0 ? `${hours.toString().padStart(2, "0")}:${clock}` : clock
}

function TranscriptNotice(props: { show: boolean }) {
  return (
    <Show when={props.show}>
      <p
        role="status"
        aria-live="polite"
        class="mx-auto w-full max-w-prose px-4 py-2 text-sm leading-5 text-muted-foreground"
      >
        <T>
          Your call can continue, but some speech may be missing from the
          transcript.
        </T>
      </p>
    </Show>
  )
}

function RecoveryNotice(props: { show: boolean; unmute: boolean }) {
  return (
    <Show when={props.show || props.unmute}>
      <p
        role="status"
        aria-live="polite"
        class="mx-auto w-full max-w-prose px-4 py-2 text-sm leading-5 text-muted-foreground"
      >
        <Show
          when={props.unmute}
          fallback={
            <T>
              Connection recovered. Please tell me what you’d like to do next.
            </T>
          }
        >
          <T>Connection recovered. Unmute to continue.</T>
        </Show>
      </p>
    </Show>
  )
}

function MeetingModeView(props: { liveMode: ReturnType<typeof useLiveMode> }) {
  const [elapsedSeconds, setElapsedSeconds] = createSignal(0)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let transcriptRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let notesRef: HTMLDivElement | undefined

  const transcript = createMemo(() =>
    props.liveMode.transcripts().filter((line) => line.role === "user")
  )
  createEffect(
    () => props.liveMode.isActive(),
    (active) => {
      if (!active) return
      const startedAt = Date.now()
      setElapsedSeconds(0)
      const timer = window.setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))
      }, 1000)
      return () => window.clearInterval(timer)
    }
  )

  createEffect(transcript, () => {
    if (transcriptRef) transcriptRef.scrollTop = transcriptRef.scrollHeight
  })

  createEffect(
    () => props.liveMode.meetingSummary(),
    () => {
      if (notesRef) notesRef.scrollTop = notesRef.scrollHeight
    }
  )

  return (
    <div class="fixed inset-0 z-300 flex flex-col bg-background text-foreground">
      <header
        class="border-b border-border px-4 pb-4 sm:px-6"
        style={{
          "padding-top": "calc(env(safe-area-inset-top, 0px) + 1rem)",
        }}
      >
        <div class="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <NotebookPen class="h-5 w-5" aria-hidden="true" />
              <h1 class="text-xl font-semibold tracking-tight">
                <T>Meeting Mode</T>
              </h1>
            </div>
            <p class="mt-1 text-sm text-muted-foreground">
              <T>Ditto is listening quietly and taking notes.</T>
            </p>
          </div>
          <div
            class="flex shrink-0 items-center gap-2 font-mono text-sm tabular-nums"
            role="status"
            aria-live="polite"
          >
            <span class="h-2.5 w-2.5 rounded-full bg-destructive motion-safe:animate-pulse" />
            <span>{formatMeetingTime(elapsedSeconds())}</span>
          </div>
        </div>
      </header>
      <RecoveryNotice
        show={props.liveMode.recoveryNeedsInput()}
        unmute={props.liveMode.recoveryNeedsUnmute()}
      />
      <TranscriptNotice show={props.liveMode.transcriptMayBeIncomplete()} />

      <main class="mx-auto grid min-h-0 w-full max-w-6xl flex-1 grid-cols-1 grid-rows-2 md:grid-cols-[minmax(0,1.15fr)_minmax(20rem,0.85fr)] md:grid-rows-1">
        <section class="flex min-h-0 flex-col border-b border-border md:border-r md:border-b-0">
          <div class="flex items-baseline justify-between gap-4 px-4 py-4 sm:px-6">
            <h2 class="text-base font-semibold">
              <T>Live transcript</T>
            </h2>
            <span class="text-xs text-muted-foreground">
              <T>Real time</T>
            </span>
          </div>
          <div
            ref={transcriptRef}
            role="log"
            aria-label="Live transcript"
            aria-live="polite"
            class="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6"
          >
            <Show
              when={transcript().length > 0}
              fallback={
                <p class="max-w-prose pt-8 text-sm leading-6 text-muted-foreground">
                  <T>Start talking. The transcript will appear here.</T>
                </p>
              }
            >
              <div class="space-y-4">
                <For each={transcript()}>
                  {(line) => (
                    <p class="max-w-[72ch] text-[15px] leading-6">
                      {line.text}
                    </p>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </section>

        <section class="flex min-h-0 flex-col bg-muted/20">
          <div class="px-4 py-4 sm:px-6">
            <h2 class="text-base font-semibold">
              <T>Meeting notes</T>
            </h2>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>Refreshed about every two minutes of conversation</T>
            </p>
          </div>
          <div
            ref={notesRef}
            role="log"
            aria-label="Meeting notes"
            aria-live="polite"
            class="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6"
          >
            <Show
              when={props.liveMode.meetingSummary()}
              fallback={
                <p class="max-w-prose pt-8 text-sm leading-6 text-muted-foreground">
                  <T>
                    Your first summary will appear after about two minutes of
                    conversation.
                  </T>
                </p>
              }
            >
              {(summary) => (
                <p class="max-w-[72ch] whitespace-pre-wrap text-sm leading-6">
                  {summary()}
                </p>
              )}
            </Show>
          </div>
        </section>
      </main>

      <footer class="border-t border-border px-4 py-4 pb-safe sm:px-6">
        <div class="mx-auto flex w-full max-w-6xl flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
          <p class="text-sm text-muted-foreground">
            <T>A final summary will be saved to this chat.</T>
          </p>
          <Button
            variant="destructive"
            size="lg"
            onClick={(event) => {
              returnFocusAfterLiveEnd(event)
              props.liveMode.stopLiveMode()
            }}
            aria-label="End meeting"
            class="min-h-12 rounded-full px-6"
          >
            <Square class="h-4 w-4 fill-current" />
            <T>End meeting</T>
          </Button>
        </div>
      </footer>
    </div>
  )
}

export default function LiveMode() {
  const liveMode = useLiveMode()

  return (
    <>
      <Show
        when={
          liveMode.isActive() &&
          liveMode.mode() === "live" &&
          liveMode.pendingApproval()
        }
      >
        {(approval) => (
          <LiveModeApprovalDialog
            approval={approval()}
            onDecision={liveMode.respondToApproval}
          />
        )}
      </Show>
      <Show when={liveMode.isActive() && liveMode.mode() === "meeting"}>
        <MeetingModeView liveMode={liveMode} />
      </Show>
    </>
  )
}
