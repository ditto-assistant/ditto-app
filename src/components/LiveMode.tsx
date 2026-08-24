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
  Phone,
  RotateCcw,
  WifiOff,
  X,
  XCircle,
} from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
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
    case "expired":
      return t(msg("No approval was received before the request timed out."))
    case "failed":
      return t(msg("The server confirmed that filing the report failed."))
  }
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
    <Show when={liveMode.isActive()}>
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

        {/* Paper Ditto reflects the live voice state in the center. */}
        <div class="flex-1 flex items-center justify-center">
          <LiveModeFace
            state={liveMode.state()}
            amplitude={liveMode.speechAmplitude()}
          />
        </div>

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

        {/* Video preview */}
        <VideoPreview
          cameraOn={liveMode.cameraOn()}
          getVideoElement={liveMode.getVideoElement}
        />

        {/* Controls */}
        <div class="flex items-center justify-center gap-4 p-6 pb-safe">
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
            disabled={liveMode.state() === "resume_unavailable"}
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
