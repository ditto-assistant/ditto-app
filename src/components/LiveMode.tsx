import {
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  CircleAlert,
  Loader2,
  Megaphone,
  Mic,
  MicOff,
  NotebookPen,
  Phone,
  RotateCcw,
  Square,
  WifiOff,
  X,
  XCircle,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import LiveModeFace from "@/components/LiveModeFace"
import VideoPreview from "@/components/VideoPreview"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  type ApprovalResolution,
  type PendingApproval,
  useLiveMode,
} from "@/contexts/LiveModeContext"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

function approvalHeading(
  approval: PendingApproval,
  t: ReturnType<typeof useT>
): string {
  if (approval.name === "file_feedback_for_team") {
    return t(msg("Send feedback to the Ditto team?"))
  }
  return t(msg("Allow {{name}}?"), { name: approval.name })
}

function approvalArgString(
  approval: PendingApproval,
  key: string
): string | null {
  const value = approval.args[key]
  return typeof value === "string" && value.trim() !== "" ? value : null
}

function approvalTitle(approval: PendingApproval): string | null {
  return approvalArgString(approval, "title")
}

function approvalSummary(approval: PendingApproval): string | null {
  return approvalArgString(approval, "summary")
}

function resolutionHeading(
  resolution: ApprovalResolution,
  t: ReturnType<typeof useT>
): string {
  switch (resolution.status) {
    case "sending":
      return t(msg("Sending feedback…"))
    case "declining":
      return t(msg("Declining feedback…"))
    case "sent":
      return t(msg("Feedback sent to the Ditto team"))
    case "declined":
      return t(msg("Feedback wasn’t sent"))
    case "interrupted":
      return t(msg("Action interrupted — result not confirmed"))
    case "canceled":
      return t(msg("Approval canceled — feedback wasn’t sent"))
    case "expired":
      return t(msg("Approval expired — feedback wasn’t sent"))
    case "failed":
      return t(msg("Feedback couldn’t be sent"))
  }
}

function resolutionDescription(
  resolution: ApprovalResolution,
  t: ReturnType<typeof useT>
): string {
  switch (resolution.status) {
    case "sending":
    case "declining":
      return t(msg("Waiting for the server to confirm the result."))
    case "sent":
      return t(msg("Your report was filed successfully."))
    case "declined":
      return t(msg("You declined the request."))
    case "interrupted":
      return t(
        msg(
          "The connection changed after this action started. Its result has not been confirmed."
        )
      )
    case "canceled":
      return t(msg("The connection changed before this request was approved."))
    case "expired":
      return t(msg("No approval was received before the request timed out."))
    case "failed":
      return t(msg("The server confirmed that filing the report failed."))
  }
}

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

function CallControlNotice(props: { show: boolean }) {
  return (
    <Show when={props.show}>
      <p
        role="status"
        aria-live="polite"
        class="mx-auto w-full max-w-prose px-4 py-2 text-sm leading-5 text-muted-foreground"
      >
        <T>Call is still active. You can ask a new question or end the call.</T>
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
  createEffect(() => {
    if (!props.liveMode.isActive()) return
    const startedAt = Date.now()
    setElapsedSeconds(0)
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    onCleanup(() => window.clearInterval(timer))
  })

  createEffect(() => {
    transcript()
    if (transcriptRef) transcriptRef.scrollTop = transcriptRef.scrollHeight
  })

  createEffect(() => {
    props.liveMode.meetingSummary()
    if (notesRef) notesRef.scrollTop = notesRef.scrollHeight
  })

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
            onClick={props.liveMode.stopLiveMode}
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
  const t = useT()
  const liveMode = useLiveMode()

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let transcriptContainerRef: HTMLDivElement | undefined

  // Auto-scroll transcripts to bottom
  createEffect(() => {
    // Access transcripts to track reactively
    liveMode.transcripts()
    if (transcriptContainerRef) {
      transcriptContainerRef.scrollTop = transcriptContainerRef.scrollHeight
    }
  })

  const stateLabel = createMemo(() => {
    switch (liveMode.state()) {
      case "connecting":
        return t(msg("Connecting..."))
      case "reconnecting":
        return t(msg("Reconnecting..."))
      case "listening":
        return t(msg("Listening..."))
      case "speaking":
        return t(msg("Speaking..."))
      case "tool_calling":
        return t(msg("Thinking..."))
      case "resume_unavailable":
        return t(msg("Connection lost"))
      default:
        return ""
    }
  })

  const stateDotClass = createMemo(() => {
    switch (liveMode.state()) {
      case "connecting":
      case "reconnecting":
        return "bg-amber-400 animate-pulse"
      case "listening":
        return "bg-blue-500 animate-pulse"
      case "speaking":
        return "bg-emerald-500"
      case "tool_calling":
        return "bg-orange-500 animate-pulse"
      case "resume_unavailable":
        return "bg-destructive"
      default:
        return "bg-muted-foreground"
    }
  })

  return (
    <Show
      when={liveMode.isActive() && liveMode.mode() === "live"}
      fallback={
        <Show when={liveMode.isActive() && liveMode.mode() === "meeting"}>
          <MeetingModeView liveMode={liveMode} />
        </Show>
      }
    >
      <div class="fixed inset-0 z-300 bg-background/95 backdrop-blur-sm flex flex-col">
        {/* Header with state indicator */}
        <div
          class="flex items-center justify-between px-4 pb-4"
          style={{
            "padding-top": "calc(env(safe-area-inset-top, 0px) + 1rem)",
          }}
        >
          <div class="flex items-center gap-2" role="status" aria-live="polite">
            <div class={cn("h-2.5 w-2.5 rounded-full", stateDotClass())} />
            <span class="text-sm text-muted-foreground">{stateLabel()}</span>
          </div>
        </div>

        <RecoveryNotice
          show={liveMode.recoveryNeedsInput()}
          unmute={liveMode.recoveryNeedsUnmute()}
        />
        <TranscriptNotice show={liveMode.transcriptMayBeIncomplete()} />
        <CallControlNotice show={liveMode.callControlNotice()} />

        {/* Paper Ditto reflects the live voice state in the center. */}
        <div
          class={cn(
            "min-h-0 flex-1 flex items-center justify-center overflow-hidden",
            liveMode.cameraOn() && "[@media(max-height:500px)]:hidden"
          )}
        >
          <LiveModeFace
            state={liveMode.state()}
            amplitude={liveMode.speechAmplitude()}
          />
        </div>

        {/* The preview occupies its own row so it cannot cover the transcript or controls. */}
        <VideoPreview
          cameraOn={liveMode.cameraOn()}
          cameraBusy={liveMode.cameraBusy()}
          cameraAvailable={liveMode.cameraAvailable()}
          cameras={liveMode.cameras()}
          selectedCameraId={liveMode.selectedCameraId()}
          getVideoElement={liveMode.getVideoElement}
          selectCamera={liveMode.selectCamera}
          flipCamera={liveMode.flipCamera}
        />

        {/* Transcripts - scrolling at bottom */}
        <div
          ref={transcriptContainerRef}
          class="max-h-[30vh] overflow-y-auto px-4 pb-2"
        >
          <For each={liveMode.transcripts()}>
            {(line) => (
              <div
                class={cn(
                  "text-sm py-1",
                  line.role === "user"
                    ? "text-muted-foreground"
                    : "text-foreground"
                )}
              >
                <span class="font-medium">
                  {line.role === "user" ? <T>You</T> : "Ditto"}:
                </span>{" "}
                {line.text}
              </div>
            )}
          </For>
        </div>

        {/* User approval card: a tool call is parked server-side until the
          user taps Approve/Decline (or it times out as a denial). */}
        <Show when={liveMode.pendingApproval()}>
          {(approval) => (
            <div class="flex justify-center px-4 pb-2">
              <div
                role="alertdialog"
                aria-label={approvalHeading(approval(), t)}
                class="w-full max-w-md rounded-lg border border-border bg-card p-4 shadow-lg"
              >
                <div class="flex items-start gap-3">
                  <Megaphone size={18} class="mt-0.5 text-muted-foreground" />
                  <div class="min-w-0 flex-1">
                    <h3 class="font-medium">
                      {approvalHeading(approval(), t)}
                    </h3>
                    <Show when={approvalTitle(approval())}>
                      <p class="mt-1 text-sm font-medium">
                        {approvalTitle(approval())}
                      </p>
                    </Show>
                    <Show when={approvalSummary(approval())}>
                      <p class="mt-0.5 text-sm text-muted-foreground">
                        {approvalSummary(approval())}
                      </p>
                    </Show>
                    <p class="mt-2 text-xs text-muted-foreground">
                      <T>
                        Only tapping Approve sends this. Voice commands cannot
                        approve it.
                      </T>
                    </p>
                    <div class="mt-3 flex gap-2">
                      <Button
                        size="sm"
                        class="min-h-11 flex-1"
                        onClick={() => liveMode.respondToApproval(true)}
                      >
                        <Check size={16} /> <T>Approve</T>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        class="min-h-11 flex-1"
                        onClick={() => liveMode.respondToApproval(false)}
                      >
                        <X size={16} /> <T>Decline</T>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </Show>

        <Show when={liveMode.state() === "resume_unavailable"}>
          <div class="flex justify-center px-4 pb-2">
            <div
              role="alert"
              class="w-full max-w-md rounded-lg border border-destructive/40 bg-card p-4 shadow-lg"
            >
              <div class="flex items-start gap-3">
                <WifiOff size={18} class="mt-0.5 text-destructive" />
                <div class="min-w-0 flex-1">
                  <h3 class="font-medium">
                    <T>This call couldn’t be resumed</T>
                  </h3>
                  <p class="mt-1 text-sm text-muted-foreground">
                    <T>
                      Your transcript is still here. Start a new call when
                      you’re ready, or end Live Mode.
                    </T>
                  </p>
                  <Button
                    size="sm"
                    class="mt-3 min-h-11 w-full"
                    onClick={() => void liveMode.restartLiveMode()}
                  >
                    <RotateCcw size={16} /> <T>Start new call</T>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </Show>

        {/* Terminal approval state. The backend reaches this only after a card
          button response and confirmation of the actual outcome. */}
        <Show when={liveMode.approvalResolution()}>
          {(resolution) => (
            <div class="flex justify-center px-4 pb-2">
              <div
                role={resolution().status === "failed" ? "alert" : "status"}
                aria-live="polite"
                class={cn(
                  "w-full max-w-md rounded-lg border bg-card p-4 shadow-lg",
                  resolution().status === "sent"
                    ? "border-emerald-500/40"
                    : resolution().status === "failed"
                      ? "border-destructive/40"
                      : "border-border"
                )}
              >
                <div class="flex items-start gap-3">
                  <Show
                    when={
                      resolution().status !== "sending" &&
                      resolution().status !== "declining"
                    }
                    fallback={
                      <Loader2
                        size={18}
                        class="mt-0.5 animate-spin text-muted-foreground"
                      />
                    }
                  >
                    <Show
                      when={resolution().status === "sent"}
                      fallback={
                        <Show
                          when={resolution().status === "failed"}
                          fallback={
                            <XCircle
                              size={18}
                              class="mt-0.5 text-muted-foreground"
                            />
                          }
                        >
                          <CircleAlert
                            size={18}
                            class="mt-0.5 text-destructive"
                          />
                        </Show>
                      }
                    >
                      <CheckCircle2 size={18} class="mt-0.5 text-emerald-500" />
                    </Show>
                  </Show>
                  <div class="min-w-0 flex-1">
                    <h3 class="font-medium">
                      {resolutionHeading(resolution(), t)}
                    </h3>
                    <p class="mt-1 text-sm text-muted-foreground">
                      {resolutionDescription(resolution(), t)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </Show>

        {/* Tool call badge (hidden while the approval card is up) */}
        <Show
          when={
            liveMode.activeToolCall() &&
            !liveMode.pendingApproval() &&
            !liveMode.approvalResolution()
          }
        >
          <div class="flex justify-center px-4 pb-2">
            <Badge variant="secondary">
              <T>
                Using <Var>{liveMode.activeToolCall()?.name}</Var>...
              </T>
            </Badge>
          </div>
        </Show>

        {/* Controls */}
        <div class="mt-auto flex shrink-0 items-center justify-center gap-4 p-6 pb-safe">
          <Button
            variant="ghost"
            size="icon"
            onClick={liveMode.toggleMute}
            disabled={liveMode.state() === "resume_unavailable"}
            aria-label={
              liveMode.isMuted()
                ? t(msg("Unmute microphone"))
                : t(msg("Mute microphone"))
            }
            class="h-12 w-12 rounded-full ring-1 ring-border hover:ring-foreground/50 transition-all"
          >
            <Show when={liveMode.isMuted()} fallback={<Mic class="h-5 w-5" />}>
              <MicOff class="h-5 w-5 text-destructive" />
            </Show>
          </Button>

          <Button
            variant="destructive"
            size="lg"
            onClick={liveMode.stopLiveMode}
            aria-label={t(msg("End live mode"))}
            class="rounded-full h-16 w-16 shadow-lg"
          >
            <Phone class="h-6 w-6 rotate-[135deg]" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={liveMode.toggleCamera}
            disabled={!liveMode.cameraOn() && !liveMode.cameraAvailable()}
            aria-pressed={liveMode.cameraOn()}
            aria-busy={liveMode.cameraBusy()}
            aria-label={
              liveMode.cameraOn()
                ? t(msg("Turn off camera"))
                : t(msg("Turn on camera"))
            }
            class={cn(
              "h-12 w-12 rounded-full ring-1 transition-all",
              liveMode.cameraOn()
                ? "ring-green-500/50 bg-green-500/10 hover:bg-green-500/20"
                : "ring-border hover:ring-foreground/50"
            )}
          >
            <Show
              when={liveMode.cameraOn()}
              fallback={<CameraOff class="h-5 w-5" />}
            >
              <Camera class="h-5 w-5 text-green-400" />
            </Show>
          </Button>
        </div>
      </div>
    </Show>
  )
}
