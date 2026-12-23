import {
  AlertCircle,
  ArrowUp,
  AudioWaveform,
  Check,
  Loader2,
  PenLine,
  Square,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import {
  clearPartialTranscript,
  renderDictationTranscript,
} from "@/lib/dictation/transcriptMerge"
import { useDictationSafekeeper } from "@/hooks/useDictationSafekeeper"
import { useRealtimeDictation } from "@/hooks/useRealtimeDictation"
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"

const BAR_COUNT = 24
const DICTATION_BASELINE_BARS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
] as const
const NOISE_FLOOR = 0.06
const VISUAL_GAIN = 2.4

interface InlineVoiceRecorderProps {
  /** Dictation streams live partial text directly into the composer. */
  dictation?: boolean
  /** Existing composer draft when dictation begins, restored on Cancel. */
  initialText?: string
  audioAttachmentDisabledReason?: string
  onAttachAudio: (file: File) => void
  /** Legacy/batch transcription callback that appends text to the composer. */
  onTranscribe: (text: string) => void
  /** Live dictation update callback writing merged text into the composer. */
  onLiveText?: (text: string) => void
  /** Live dictation finish callback with final merged composer text. */
  onDictationComplete?: (finalText: string) => void
  /** Live dictation finish-and-send callback with final merged composer text. */
  onDictationSend?: (finalText: string) => void
  /** Disable the inline Send Now dictation button when composer cannot send. */
  sendDisabled?: boolean
  /** Live dictation cancel callback restoring pre-dictation composer text. */
  onRestoreText?: (text: string) => void
  /**
   * Open a recording an earlier visit left on this device instead of the
   * microphone, and transcribe it.
   */
  recoverRecordingId?: string
  /** The recovery found nothing to open; later attempts are ordinary dictation. */
  onRecoveryEnded?: () => void
  onCancel: () => void
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

function LiveDictationBar(props: InlineVoiceRecorderProps) {
  const t = useT()
  const { ensureAIDataConsent } = useAIDataConsent()
  const { createSafekeeper, ownerUid } = useDictationSafekeeper()
  const dictation = useRealtimeDictation({
    onLiveText: (text) => props.onLiveText?.(text),
    createSafekeeper,
    ownerUid,
  })

  const [pendingAction, setPendingAction] = createSignal<
    "stop" | "send" | null
  >(null)

  let disposed = false
  let recoveryAttempted = false
  onCleanup(() => {
    disposed = true
  })

  const startLiveSession = async () => {
    const consentGranted = await ensureAIDataConsent("voice_transcription")
    if (disposed) return
    if (!consentGranted) {
      toast.info(
        t(msg("AI processing permission is required before transcription."))
      )
      props.onCancel()
      return
    }
    // Recover once: if the saved recording is gone, Try Again starts the
    // microphone rather than repeating the same failed restore.
    const recoverId = recoveryAttempted ? undefined : props.recoverRecordingId
    if (recoverId) {
      recoveryAttempted = true
      track("compose", {
        action: "recover_recording",
        context: "voice_dictation",
      })
      const finalText = await dictation.restore(
        recoverId,
        props.initialText ?? ""
      )
      if (disposed) return
      if (finalText !== null) {
        deliverFinalText(finalText)
      } else if (dictation.status() === "error") {
        // Nothing recovered (gone or unreadable): the next attempt is a normal
        // dictation, so the parent drives the composer live again.
        props.onRecoveryEnded?.()
      }
      return
    }
    track("compose", { action: "record_start", context: "voice_dictation" })
    await dictation.start(props.initialText ?? "")
  }

  onSettled(() => {
    void startLiveSession()
  })

  const notifyIfTruncated = () => {
    const warning = dictation.truncationWarning()
    if (warning) {
      toast.info(warning)
    }
  }

  // The text is in the composer now, so the recording's safety copies can go.
  // Text that never gets here (the recorder closed first) keeps its copy.
  // Delivering usually closes this recorder synchronously, which runs the
  // hook's cleanup, so the recording is detached first and discarded only
  // once delivery returned.
  function deliverFinalText(
    finalText: string,
    deliver: (text: string) => void = (text) => {
      if (props.onDictationComplete) props.onDictationComplete(text)
      else props.onTranscribe(text)
    }
  ) {
    notifyIfTruncated()
    const recording = dictation.detachRecording()
    try {
      deliver(finalText)
    } catch (err) {
      recording.keep()
      throw err
    }
    recording.discard()
  }

  const isFinalizing = () => dictation.status() === "finalizing"
  const isConnecting = () => dictation.status() === "connecting"

  const handleStop = async () => {
    if (pendingAction() !== null || isFinalizing()) return
    setPendingAction("stop")
    track("compose", {
      action: "record_stop",
      context: "voice_dictation",
      duration: dictation.recordingTime(),
    })
    const finalText = await dictation.stop()
    if (disposed) return
    setPendingAction(null)
    if (finalText !== null) deliverFinalText(finalText)
  }

  const handleSendNow = async () => {
    if (pendingAction() !== null || isFinalizing() || props.sendDisabled) return
    setPendingAction("send")
    track("compose", {
      action: "send_now",
      context: "voice_dictation",
      duration: dictation.recordingTime(),
    })
    const finalText = await dictation.stop()
    if (disposed) return
    setPendingAction(null)
    if (finalText !== null) {
      deliverFinalText(finalText, (text) => {
        if (props.onDictationSend) props.onDictationSend(text)
        else if (props.onDictationComplete) props.onDictationComplete(text)
        else props.onTranscribe(text)
      })
    }
  }

  const handleCancel = () => {
    setPendingAction(null)
    track("compose", { action: "cancel", context: "voice_dictation" })
    const restored = dictation.cancel()
    props.onRestoreText?.(restored)
    props.onCancel()
  }

  const handleRetryMic = () => {
    void startLiveSession()
  }

  const handleRetryBatch = async () => {
    const finalText = await dictation.retryBatchTranscribe()
    if (disposed) return
    if (finalText !== null) deliverFinalText(finalText)
  }

  const handleKeepTranscript = () => {
    const finalText = dictation.acceptTranscript()
    if (finalText === null) return
    track("compose", {
      action: "keep_low_confidence",
      context: "voice_dictation",
    })
    deliverFinalText(finalText)
  }

  const handleAttachFallbackAudio = () => {
    const file = dictation.getFallbackAudioFile()
    if (file) {
      // Sending the recording replaces tentative low-confidence text; only
      // text the person already had (or live-committed) goes with it.
      const committedText = dictation.lowConfidence()
        ? dictation.discardBatchText()
        : renderDictationTranscript(
            clearPartialTranscript(dictation.transcript())
          ).stableText
      // The recording goes with the message, so its safety copies go.
      dictation.releaseRecording()
      dictation.cancel()
      props.onRestoreText?.(committedText)
      props.onAttachAudio(file)
    }
  }

  const statusLabel = () => {
    const current = dictation.status()
    if (current === "finalizing") return t(msg("Transcribing…"))
    if (current === "connecting") return t(msg("Connecting…"))
    if (current === "fallback-recording") return t(msg("Recording…"))
    if (current === "streaming") {
      return dictation.partialText()
        ? t(msg("Dictating live"))
        : t(msg("Listening…"))
    }
    return t(msg("Listening…"))
  }

  const visibleWaveformSamples = createMemo(() => {
    const samples = dictation.waveformSamples()
    return samples.length > 0 ? samples : [...DICTATION_BASELINE_BARS]
  })

  return (
    <div
      class="flex flex-col gap-1.5 w-full relative min-h-11 flex-shrink-0 rounded-lg border border-border bg-card px-2.5 py-1.5"
      data-testid="inline-voice-recorder"
      data-dictation="true"
      data-dictation-finalizing={isFinalizing() ? "true" : undefined}
      data-dictation-mode={
        dictation.status() === "fallback-recording" ||
        dictation.status() === "post-recording"
          ? "fallback"
          : "live"
      }
    >
      <Switch
        fallback={
          <div class="flex items-center gap-2 w-full justify-center py-1 text-sm text-foreground">
            <Loader2 class="h-4 w-4 animate-spin shrink-0 text-primary" />
            <span>
              <T>Requesting microphone access...</T>
            </span>
          </div>
        }
      >
        {/* Microphone or pipeline error state */}
        <Match when={dictation.status() === "error"}>
          <div class="flex flex-col gap-2 w-full py-1">
            <div
              class="flex items-start gap-2 text-sm text-destructive"
              role="alert"
            >
              <AlertCircle class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{dictation.error()}</span>
            </div>
            <div class="flex items-center justify-end gap-2">
              <Show when={dictation.permissionError()?.canOpenSettings}>
                <Button
                  variant="outline"
                  class="min-h-11"
                  onClick={() => void openNativeAppSettings()}
                  aria-label={t(msg("Open Settings"))}
                >
                  <T>Open Settings</T>
                </Button>
              </Show>
              <Button
                variant="outline"
                class="min-h-11"
                onClick={handleRetryMic}
                aria-label={t(msg("Try microphone again"))}
              >
                <T>Try Again</T>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="h-11 w-11 shrink-0 rounded-full"
                onClick={handleCancel}
                aria-label={t(msg("Dismiss error"))}
              >
                <X class="h-5 w-5" />
              </Button>
            </div>
          </div>
        </Match>

        {/* Active streaming, connecting, fallback recording, or finalizing wrap-up */}
        <Match
          when={
            dictation.status() === "connecting" ||
            dictation.status() === "streaming" ||
            dictation.status() === "fallback-recording" ||
            dictation.status() === "finalizing"
          }
        >
          <Show when={dictation.fallbackNotice()}>
            {(notice) => (
              <div
                role="status"
                class="flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground"
                data-testid="dictation-fallback-notice"
              >
                <AlertCircle
                  class="h-3.5 w-3.5 shrink-0 text-amber-500"
                  aria-hidden="true"
                />
                <span class="min-w-0 flex-1 leading-snug">{notice()}</span>
              </div>
            )}
          </Show>

          <Show when={!props.onLiveText && dictation.liveText()}>
            <div
              class="text-sm text-foreground px-1 py-0.5 break-words"
              data-testid="dictation-inline-preview"
            >
              {dictation.liveText()}
            </div>
          </Show>

          <div class="flex items-center gap-2.5 w-full min-w-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="inline-dictation-cancel h-10 w-10 shrink-0 rounded-full"
                  onClick={handleCancel}
                  aria-label={t(msg("Cancel recording"))}
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <T>Cancel</T>
              </TooltipContent>
            </Tooltip>

            {/* Scrolling right-to-left voice-memo waveform that cross-fades to Connecting.../Transcribing... */}
            <div class="relative flex flex-1 items-center min-w-0 h-9 overflow-hidden">
              <div
                role="img"
                aria-label={t(msg("Audio level indicator"))}
                class={
                  isFinalizing() || isConnecting()
                    ? "dictation-waveform-track flex items-center justify-end gap-[3px] w-full h-full px-1 transition-opacity duration-200 opacity-20"
                    : "dictation-waveform-track flex items-center justify-end gap-[3px] w-full h-full px-1 transition-opacity duration-200"
                }
                data-testid="dictation-level-indicator"
                data-waveform="true"
              >
                <For each={visibleWaveformSamples()}>
                  {(sample) => (
                    <span
                      class="dictation-waveform-bar shrink-0 rounded-full transition-[height] duration-75 ease-out"
                      style={{
                        height: `${Math.max(3, Math.round(3 + sample * 19))}px`,
                      }}
                    />
                  )}
                </For>
              </div>

              <Show when={isFinalizing()}>
                <div
                  class="dictation-finalizing-overlay absolute inset-0 flex items-center justify-center pointer-events-none"
                  data-testid="dictation-finalizing-label"
                  role="status"
                  aria-live="polite"
                >
                  <span class="text-sm font-medium text-muted-foreground tracking-tight">
                    <T>Transcribing…</T>
                  </span>
                </div>
              </Show>

              <Show
                when={isConnecting()}
                fallback={
                  <span class="sr-only" data-testid="dictation-status-label">
                    {statusLabel()}
                  </span>
                }
              >
                <div
                  class="dictation-connecting-overlay absolute inset-0 flex items-center justify-center gap-1.5 pointer-events-none text-sm font-medium text-muted-foreground tracking-tight"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin shrink-0"
                    aria-hidden="true"
                  />
                  <span data-testid="dictation-status-label">
                    {statusLabel()}
                  </span>
                </div>
              </Show>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="secondary"
                    size="icon"
                    class="inline-dictation-stop h-10 w-10 shrink-0 rounded-full"
                    disabled={isFinalizing() || pendingAction() !== null}
                    onClick={() => void handleStop()}
                    aria-label={t(msg("Stop recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <Square class="h-3.5 w-3.5 fill-current rounded-[2px]" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Stop recording</T>
                </TooltipContent>
              </Tooltip>

              <Show when={props.onDictationSend}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="default"
                      class="inline-dictation-send h-10 shrink-0 rounded-full px-3.5 gap-1.5"
                      disabled={
                        isFinalizing() ||
                        pendingAction() !== null ||
                        Boolean(props.sendDisabled)
                      }
                      onClick={() => void handleSendNow()}
                      data-testid="dictation-send-button"
                      aria-label={t(msg("Send dictated message"))}
                      onPointerDown={() => triggerHaptic(HapticPattern.Medium)}
                    >
                      <ArrowUp class="h-4 w-4 stroke-[2.25] shrink-0" />
                      <span class="text-sm font-medium leading-none">
                        <T>Send</T>
                      </span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <T>Send now</T>
                  </TooltipContent>
                </Tooltip>
              </Show>
            </div>
          </div>
        </Match>

        {/* Fallback batch failure recovery */}
        <Match when={dictation.status() === "post-recording"}>
          <div class="flex flex-col gap-2 w-full py-1">
            <Show when={dictation.error()}>
              <p class="text-sm text-destructive text-center" role="alert">
                {dictation.error()}
              </p>
            </Show>
            {/* Without onLiveText the composer never received the text, so
                show it here before the person decides to keep it. */}
            <Show when={dictation.lowConfidence() && !props.onLiveText}>
              <p
                class="text-sm text-foreground whitespace-pre-wrap break-words"
                data-testid="dictation-low-confidence-preview"
                role="status"
                aria-live="polite"
              >
                {dictation.liveText()}
              </p>
            </Show>

            <div class="flex items-center justify-center gap-2 w-full">
              <Show when={dictation.lowConfidence()}>
                <Button
                  variant="ghost"
                  class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                  onClick={handleKeepTranscript}
                  data-testid="dictation-keep-transcript"
                  aria-label={t(msg("Keep text"))}
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <Check class="h-4 w-4" />
                  <span class="text-sm font-medium">
                    <T>Keep text</T>
                  </span>
                </Button>
              </Show>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={handleAttachFallbackAudio}
                    disabled={!!props.audioAttachmentDisabledReason}
                    aria-label={t(msg("Attach audio recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <AudioWaveform class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Audio</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {props.audioAttachmentDisabledReason || <T>Attach audio</T>}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={() => void handleRetryBatch()}
                    aria-label={t(msg("Transcribe to text"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <PenLine class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Text</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Transcribe to text</T>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-10 w-10 shrink-0 rounded-full"
                    onClick={handleCancel}
                    aria-label={t(msg("Discard recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <X class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Discard</T>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function AudioMessageRecorder(props: InlineVoiceRecorderProps) {
  const t = useT()
  const recorder = useVoiceRecorder()
  const { ensureAIDataConsent } = useAIDataConsent()

  // Auto-start recording once when mounted
  let hasStarted = false
  onSettled(() => {
    hasStarted = true
    track("compose", { action: "record_start", context: "voice" })
    recorder.startRecording()
  })

  // Auto-dismiss when phase returns to idle (recording flow complete)
  createEffect(
    () => recorder.phase().state,
    (state, previous) => {
      if (previous === undefined) return
      if (hasStarted && state === "idle" && !recorder.error()) {
        props.onCancel()
      }
    }
  )

  const bars = createMemo(() => {
    const data = recorder.frequencyData()
    if (!data || data.length === 0) {
      return new Array(BAR_COUNT).fill(4) as number[]
    }
    const step = Math.max(1, Math.floor(data.length / BAR_COUNT))
    return Array.from({ length: BAR_COUNT }, (_, i) => {
      const start = i * step
      const end = Math.min(data.length, start + step)

      let peak = 0
      for (let idx = start; idx < end; idx += 1) {
        if (data[idx] > peak) peak = data[idx]
      }

      const normalized = peak / 255
      const gated = Math.max(0, normalized - NOISE_FLOOR)
      const boosted = Math.min(1, gated * VISUAL_GAIN)

      const eased = Math.pow(boosted, 0.7)
      return Math.max(4, eased * 100)
    })
  })

  const handleStop = () => {
    track("compose", {
      action: "record_stop",
      context: "voice",
      duration: recorder.recordingTime(),
    })
    recorder.stopRecording()
  }

  const handleCancel = () => {
    track("compose", { action: "cancel", context: "voice_recording" })
    recorder.cancel()
    props.onCancel()
  }

  const handleRetry = () => {
    void recorder.startRecording()
  }

  const handleAttach = () => {
    const file = recorder.getAudioFile()
    if (file) {
      recorder.cancel()
      props.onAttachAudio(file)
    }
  }

  const handleTranscribe = async () => {
    const consentGranted = await ensureAIDataConsent("voice_transcription")
    if (!consentGranted) {
      toast.info(
        t(msg("AI processing permission is required before transcription."))
      )
      return
    }

    const text = await recorder.transcribe()
    if (text) {
      props.onTranscribe(text)
    }
  }

  return (
    <div
      class="flex items-center w-full relative min-h-12 flex-shrink-0 rounded-lg border border-border bg-card px-3 py-2"
      data-testid="inline-voice-recorder"
    >
      <Switch
        fallback={
          <div class="flex items-center gap-2 w-full justify-center text-sm text-foreground">
            <Loader2 class="h-5 w-5 animate-spin shrink-0 text-primary" />
            <span>
              <T>Requesting microphone access...</T>
            </span>
          </div>
        }
      >
        {/* Error state */}
        <Match when={recorder.error() && recorder.phase().state === "idle"}>
          <div class="flex flex-col gap-2 w-full py-1">
            <div class="text-sm text-destructive" role="alert">
              {recorder.error()}
            </div>
            <div class="flex items-center justify-end gap-2">
              <Show when={recorder.permissionError()?.canOpenSettings}>
                <Button
                  variant="outline"
                  class="min-h-11"
                  onClick={() => void openNativeAppSettings()}
                  aria-label={t(msg("Open Settings"))}
                >
                  <T>Open Settings</T>
                </Button>
              </Show>
              <Button
                variant="outline"
                class="min-h-11"
                onClick={handleRetry}
                aria-label={t(msg("Try microphone again"))}
              >
                <T>Try Again</T>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="h-11 w-11 shrink-0 rounded-full"
                onClick={handleCancel}
                aria-label={t(msg("Dismiss error"))}
              >
                <X class="h-5 w-5" />
              </Button>
            </div>
          </div>
        </Match>

        {/* Recording state */}
        <Match when={recorder.phase().state === "recording"}>
          <div class="flex items-center gap-2 w-full">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 shrink-0 rounded-full"
                  onClick={handleCancel}
                  aria-label={t(msg("Cancel recording"))}
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <T>Cancel</T>
              </TooltipContent>
            </Tooltip>

            <div
              role="img"
              aria-label={t(msg("Audio level visualization"))}
              data-testid="voice-recording-waveform"
              data-waveform="true"
              class="flex items-center gap-[2px] h-8 flex-1 px-1"
            >
              <For each={bars()}>
                {(height) => (
                  <div
                    class="flex-1 bg-primary rounded-full transition-[height] duration-100 ease-out min-w-[2px]"
                    style={{ height: `${Math.max(12, height)}%` }}
                  />
                )}
              </For>
            </div>

            <span class="text-sm font-mono text-muted-foreground tabular-nums shrink-0">
              {formatTime(recorder.recordingTime())}
            </span>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="destructive"
                  size="icon"
                  class="inline-voice-stop h-10 w-10 shrink-0 rounded-full"
                  onClick={handleStop}
                  aria-label={t(msg("Stop recording"))}
                  onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                >
                  <Square class="h-4 w-4 fill-current" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <T>Stop recording</T>
              </TooltipContent>
            </Tooltip>
          </div>
        </Match>

        {/* Post-recording state */}
        <Match when={recorder.phase().state === "post-recording"}>
          <div class="flex flex-col gap-2 w-full">
            <Show when={recorder.error()}>
              <p class="text-sm text-destructive text-center">
                {recorder.error()}
              </p>
            </Show>

            <div class="flex items-center justify-center gap-2 w-full">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={handleAttach}
                    disabled={!!props.audioAttachmentDisabledReason}
                    aria-label={t(msg("Attach audio recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <AudioWaveform class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Audio</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {props.audioAttachmentDisabledReason || <T>Attach audio</T>}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    class="h-11 rounded-full bg-card no-underline ring-1 ring-border shadow-sm shadow-surface hover:scale-[1.03] hover:ring-primary hover:shadow-md transition-all px-3 gap-2"
                    onClick={handleTranscribe}
                    aria-label={t(msg("Transcribe to text"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <PenLine class="h-4 w-4" />
                    <span class="text-sm font-medium">
                      <T>Text</T>
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Transcribe to text</T>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-10 w-10 shrink-0 rounded-full"
                    onClick={handleCancel}
                    aria-label={t(msg("Discard recording"))}
                    onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                  >
                    <X class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <T>Discard</T>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </Match>

        {/* Transcribing state */}
        <Match when={recorder.phase().state === "transcribing"}>
          <div class="flex items-center gap-2 w-full justify-center">
            <Loader2 class="h-5 w-5 animate-spin text-primary" />
            <span class="text-sm text-muted-foreground">
              <T>Transcribing...</T>
            </span>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

export default function InlineVoiceRecorder(props: InlineVoiceRecorderProps) {
  return (
    <Show when={props.dictation} fallback={<AudioMessageRecorder {...props} />}>
      <LiveDictationBar {...props} />
    </Show>
  )
}
