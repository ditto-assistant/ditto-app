import { fireEvent, render, screen } from "@solidjs/testing-library"

import { toast } from "@/lib/toast"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import InlineVoiceRecorder from "./InlineVoiceRecorder"
import type { RealtimeDictationStatus } from "@/hooks/useRealtimeDictation"
import type { VoicePhase } from "@/hooks/useVoiceRecorder"
import type { JSX } from "@solidjs/web"

const mockTrack = vi.fn()
const mockTriggerHaptic = vi.fn()
const mockEnsureAIDataConsent = vi.fn(async () => true)
const mockOpenNativeAppSettings = vi.fn(async () => true)
const mockAudioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
const mockWavFile = new File(["wav"], "voice-dictation.wav", {
  type: "audio/wav",
})

let mockRecorderPhase: VoicePhase = {
  state: "post-recording",
  audioFile: mockAudioFile,
}
let mockRecorderError: string | null =
  "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."
let mockPermissionError: {
  reason: "denied"
  title: string
  message: string
  canOpenSettings: boolean
} | null = null

const mockRecorder = {
  phase: () => mockRecorderPhase,
  error: () => mockRecorderError,
  permissionError: () => mockPermissionError,
  recordingTime: () => 0,
  frequencyData: () => new Uint8Array(0),
  startRecording: vi.fn(async () => {}),
  stopRecording: vi.fn(),
  cancel: vi.fn(),
  getAudioFile: vi.fn(() => mockAudioFile),
  transcribe: vi.fn(async (): Promise<string | null> => null),
}

let dictationStatusSignal: ReturnType<
  typeof createSignal<RealtimeDictationStatus>
>
let dictationPartialSignal: ReturnType<typeof createSignal<string>>
let dictationLiveTextSignal: ReturnType<typeof createSignal<string>>
let dictationFallbackNoticeSignal: ReturnType<
  typeof createSignal<string | null>
>
let dictationErrorSignal: ReturnType<typeof createSignal<string | null>>
let dictationLowConfidenceSignal: ReturnType<typeof createSignal<boolean>>
let dictationPermissionErrorSignal: ReturnType<
  typeof createSignal<typeof mockPermissionError>
>
let dictationBaseText = ""
let dictationCommittedSegments: string[] = []
let dictationWaveformSamples = [0, 0.25, 0.7, 0.4, 0.1]
let capturedOnLiveText: ((text: string) => void) | undefined
let capturedCreateSafekeeper: unknown

const mockDictation = {
  status: () => dictationStatusSignal[0](),
  transcript: () => ({
    baseText: dictationBaseText,
    committedSegments: dictationCommittedSegments,
    partialText: dictationPartialSignal[0](),
  }),
  liveText: () => dictationLiveTextSignal[0](),
  partialText: () => dictationPartialSignal[0](),
  recordingTime: () => 4,
  levelBars: () => [20, 45, 70, 50, 25],
  waveformSamples: () => dictationWaveformSamples,
  fallbackNotice: () => dictationFallbackNoticeSignal[0](),
  truncationWarning: () => null,
  error: () => dictationErrorSignal[0](),
  lowConfidence: () => dictationLowConfidenceSignal[0](),
  permissionError: () => dictationPermissionErrorSignal[0](),
  fallbackAudioFile: () => mockWavFile,
  start: vi.fn(async () => {}),
  stop: vi.fn(async (): Promise<string | null> => "Plan my afternoon"),
  cancel: vi.fn(() => "Existing draft"),
  retryBatchTranscribe: vi.fn(
    async (): Promise<string | null> => "Retried transcript"
  ),
  acceptTranscript: vi.fn((): string | null => "Kept transcript"),
  discardBatchText: vi.fn((): string => "Draft before batch"),
  getFallbackAudioFile: vi.fn(() => mockWavFile),
  restore: vi.fn(async (): Promise<string | null> => "Recovered words"),
  releaseRecording: vi.fn(),
  detachRecording: vi.fn(() => ({
    discard: mockRecordingDiscard,
    keep: mockRecordingKeep,
  })),
}

const mockCreateSafekeeper = vi.fn(() => null)
const mockRecordingDiscard = vi.fn()
const mockRecordingKeep = vi.fn()

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => mockRecorder,
}))

vi.mock("@/hooks/useRealtimeDictation", () => ({
  useRealtimeDictation: (opts?: {
    onLiveText?: (text: string) => void
    createSafekeeper?: unknown
  }) => {
    capturedOnLiveText = opts?.onLiveText
    capturedCreateSafekeeper = opts?.createSafekeeper
    return mockDictation
  },
}))

vi.mock("@/hooks/useDictationSafekeeper", () => ({
  useDictationSafekeeper: () => ({
    createSafekeeper: mockCreateSafekeeper,
    ownerUid: () => "uid-1",
  }),
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    ensureAIDataConsent: mockEnsureAIDataConsent,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => mockTrack(...args),
}))

vi.mock("@/lib/nativeAppSettings", () => ({
  openNativeAppSettings: () => mockOpenNativeAppSettings(),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: (...args: unknown[]) => mockTriggerHaptic(...args),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: () => void
    "aria-label"?: string
    "data-testid"?: string
    disabled?: boolean
  }) => (
    <button
      onClick={props.onClick}
      aria-label={props["aria-label"]}
      data-testid={props["data-testid"]}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipTrigger: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: (props: { children: JSX.Element }) => <>{props.children}</>,
}))

vi.mock("lucide-solid", () => ({
  AlertCircle: () => <span />,
  ArrowUp: () => <span />,
  AudioWaveform: () => <span />,
  Check: () => <span />,
  Loader2: () => <span />,
  PenLine: () => <span />,
  Square: () => <span />,
  X: () => <span />,
}))

describe("InlineVoiceRecorder", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capturedOnLiveText = undefined
    dictationBaseText = ""
    dictationCommittedSegments = []
    dictationWaveformSamples = [0, 0.25, 0.7, 0.4, 0.1]
    mockEnsureAIDataConsent.mockResolvedValue(true)
    mockOpenNativeAppSettings.mockResolvedValue(true)
    mockRecorderPhase = {
      state: "post-recording",
      audioFile: mockAudioFile,
    }
    mockRecorderError =
      "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."
    mockPermissionError = null

    dictationStatusSignal = createSignal<RealtimeDictationStatus>("streaming")
    dictationPartialSignal = createSignal("")
    dictationLiveTextSignal = createSignal("")
    dictationFallbackNoticeSignal = createSignal<string | null>(null)
    dictationErrorSignal = createSignal<string | null>(null)
    dictationLowConfidenceSignal = createSignal(false)
    dictationPermissionErrorSignal =
      createSignal<typeof mockPermissionError>(null)
    mockDictation.stop.mockResolvedValue("Plan my afternoon")
  })

  it("streams live dictation with compact level indicator and commits final text on stop", async () => {
    const onLiveText = vi.fn()
    const onDictationComplete = vi.fn()
    const onAttachAudio = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        dictation
        initialText="Today:"
        onAttachAudio={onAttachAudio}
        onTranscribe={vi.fn()}
        onLiveText={onLiveText}
        onDictationComplete={onDictationComplete}
        onCancel={vi.fn()}
      />
    ))

    await vi.waitFor(() => {
      expect(mockEnsureAIDataConsent).toHaveBeenCalledWith(
        "voice_transcription"
      )
      expect(mockDictation.start).toHaveBeenCalledWith("Today:")
    })

    expect(screen.getByTestId("dictation-level-indicator")).toBeInTheDocument()
    expect(screen.getByTestId("dictation-status-label")).toHaveTextContent(
      "Listening…"
    )

    // Partial transcript streams live into composer
    capturedOnLiveText?.("Today: Plan my")
    dictationPartialSignal[1]("Plan my")
    flush()
    expect(onLiveText).toHaveBeenCalledWith("Today: Plan my")
    expect(screen.getByTestId("dictation-status-label")).toHaveTextContent(
      "Dictating live"
    )

    fireEvent.click(screen.getByLabelText("Stop recording"))
    await vi.waitFor(() => {
      expect(onDictationComplete).toHaveBeenCalledWith("Plan my afternoon")
    })
    expect(onAttachAudio).not.toHaveBeenCalled()
    // The text is in the composer, so the recording's copies go.
    expect(mockRecordingDiscard).toHaveBeenCalledOnce()
  })

  it("hands the recorder a safety-copy factory for every dictation", async () => {
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() => expect(mockDictation.start).toHaveBeenCalled())
    expect(capturedCreateSafekeeper).toBe(mockCreateSafekeeper)
  })

  it("re-opens a saved recording instead of the microphone and delivers its text", async () => {
    const onDictationComplete = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        initialText="Draft"
        recoverRecordingId="rec-42"
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={onDictationComplete}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() => {
      expect(mockEnsureAIDataConsent).toHaveBeenCalledWith(
        "voice_transcription"
      )
      expect(mockDictation.restore).toHaveBeenCalledWith("rec-42", "Draft")
    })
    expect(mockDictation.start).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(onDictationComplete).toHaveBeenCalledWith("Recovered words")
    )
  })

  it("appends a recovered transcript when the composer is not live-driven", async () => {
    const onTranscribe = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        recoverRecordingId="rec-9"
        onAttachAudio={vi.fn()}
        onTranscribe={onTranscribe}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() =>
      expect(onTranscribe).toHaveBeenCalledWith("Recovered words")
    )
    expect(mockDictation.restore).toHaveBeenCalledWith("rec-9", "")
    expect(mockRecordingDiscard).toHaveBeenCalledOnce()
  })

  it("detaches the recording before delivery so a closing recorder cannot keep it", async () => {
    const order: string[] = []
    mockDictation.detachRecording.mockImplementationOnce(() => {
      order.push("detach")
      return {
        discard: vi.fn(() => {
          order.push("discard")
        }),
        keep: mockRecordingKeep,
      }
    })
    render(() => (
      <InlineVoiceRecorder
        dictation
        recoverRecordingId="rec-order"
        onAttachAudio={vi.fn()}
        onTranscribe={() => order.push("deliver")}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() => expect(order).toContain("discard"))
    expect(order).toEqual(["detach", "deliver", "discard"])
  })

  it("starts the microphone on Try Again after a failed recovery", async () => {
    const onRecoveryEnded = vi.fn()
    mockDictation.restore.mockResolvedValueOnce(null)
    dictationStatusSignal[1]("error")
    dictationErrorSignal[1]("That recording is no longer on this device.")
    render(() => (
      <InlineVoiceRecorder
        dictation
        recoverRecordingId="rec-gone"
        onRecoveryEnded={onRecoveryEnded}
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() => expect(mockDictation.restore).toHaveBeenCalled())
    await vi.waitFor(() => expect(onRecoveryEnded).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByLabelText("Try microphone again"))
    await vi.waitFor(() => expect(mockDictation.start).toHaveBeenCalled())
    expect(mockDictation.restore).toHaveBeenCalledTimes(1)
  })

  it("renders both Stop and Send Now buttons with scrolling waveform and sends immediately on Send Now", async () => {
    const onDictationComplete = vi.fn()
    const onDictationSend = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        dictation
        initialText="Today:"
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={onDictationComplete}
        onDictationSend={onDictationSend}
        onCancel={vi.fn()}
      />
    ))

    await vi.waitFor(() => {
      expect(mockDictation.start).toHaveBeenCalledWith("Today:")
    })

    const waveform = screen.getByTestId("dictation-level-indicator")
    expect(waveform).toHaveAttribute("data-waveform", "true")
    expect(waveform.querySelectorAll(".dictation-waveform-bar").length).toBe(5)
    expect(screen.getByLabelText("Stop recording")).toBeInTheDocument()
    const sendBtn = screen.getByTestId("dictation-send-button")
    expect(sendBtn).toBeInTheDocument()
    expect(sendBtn).toHaveAttribute("aria-label", "Send dictated message")
    expect(sendBtn).toHaveTextContent("Send")

    fireEvent.click(sendBtn)
    await vi.waitFor(() => {
      expect(mockDictation.stop).toHaveBeenCalledOnce()
      expect(onDictationSend).toHaveBeenCalledWith("Plan my afternoon")
    })
    expect(onDictationComplete).not.toHaveBeenCalled()
  })

  it("shows visible Connecting... feedback while live dictation connects and hides it once streaming", async () => {
    dictationStatusSignal[1]("connecting")

    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={vi.fn()}
        onDictationSend={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const connectingLabel = screen.getByTestId("dictation-status-label")
    expect(connectingLabel).toHaveTextContent("Connecting…")
    expect(connectingLabel).not.toHaveClass("sr-only")

    dictationStatusSignal[1]("streaming")
    flush()

    const streamingLabel = screen.getByTestId("dictation-status-label")
    expect(streamingLabel).toHaveTextContent("Listening…")
    expect(streamingLabel).toHaveClass("sr-only")
  })

  it("keeps the bar geometry and cross-fades to Transcribing... while finalizing", async () => {
    dictationStatusSignal[1]("finalizing")

    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={vi.fn()}
        onDictationSend={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    expect(screen.getByTestId("dictation-finalizing-label")).toHaveTextContent(
      "Transcribing…"
    )
    expect(screen.getByLabelText("Stop recording")).toBeDisabled()
    expect(screen.getByLabelText("Send dictated message")).toBeDisabled()
    expect(screen.getByLabelText("Cancel recording")).not.toBeDisabled()
  })

  it("restores pre-dictation draft when live dictation is canceled", async () => {
    const onRestoreText = vi.fn()
    const onCancel = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        dictation
        initialText="Existing draft"
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onRestoreText={onRestoreText}
        onCancel={onCancel}
      />
    ))

    await vi.waitFor(() => {
      expect(mockDictation.start).toHaveBeenCalledOnce()
    })

    fireEvent.click(screen.getByLabelText("Cancel recording"))
    expect(mockDictation.cancel).toHaveBeenCalledOnce()
    expect(onRestoreText).toHaveBeenCalledWith("Existing draft")
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it("surfaces fallback notice and manual retry recovery when streaming falls back and batch fails", async () => {
    dictationStatusSignal[1]("fallback-recording")
    dictationFallbackNoticeSignal[1](
      "Live dictation unavailable. Recording will transcribe when you stop."
    )
    mockDictation.stop.mockResolvedValueOnce(null)

    const onDictationComplete = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={onDictationComplete}
        onCancel={vi.fn()}
      />
    ))

    expect(screen.getByTestId("dictation-fallback-notice")).toHaveTextContent(
      "Live dictation unavailable"
    )
    expect(screen.getByTestId("inline-voice-recorder")).toHaveAttribute(
      "data-dictation-mode",
      "fallback"
    )

    // Simulate batch failure entering post-recording recovery
    dictationStatusSignal[1]("post-recording")
    dictationErrorSignal[1](
      "Transcription failed. Your audio has been saved. Temporary error"
    )
    flush()

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Transcription failed. Your audio has been saved."
    )
    fireEvent.click(screen.getByLabelText("Transcribe to text"))
    await vi.waitFor(() => {
      expect(mockDictation.retryBatchTranscribe).toHaveBeenCalledOnce()
      expect(onDictationComplete).toHaveBeenCalledWith("Retried transcript")
    })
  })

  it("offers Keep text only for a low-confidence transcript and completes with it", async () => {
    dictationStatusSignal[1]("post-recording")
    dictationErrorSignal[1]("Transcription failed. Your audio has been saved.")
    const onDictationComplete = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={onDictationComplete}
        onCancel={vi.fn()}
      />
    ))

    expect(screen.queryByTestId("dictation-keep-transcript")).toBeNull()

    dictationLowConfidenceSignal[1](true)
    dictationErrorSignal[1](
      "This transcript looks shorter than your recording."
    )
    flush()

    const keep = screen.getByTestId("dictation-keep-transcript")
    expect(keep).toHaveAccessibleName("Keep text")
    // Audio and retry stay available alongside it: nothing is lost.
    expect(screen.getByLabelText("Attach audio recording")).toBeInTheDocument()
    expect(screen.getByLabelText("Transcribe to text")).toBeInTheDocument()

    fireEvent.click(keep)
    expect(mockDictation.acceptTranscript).toHaveBeenCalledOnce()
    expect(onDictationComplete).toHaveBeenCalledWith("Kept transcript")
    expect(mockRecordingDiscard).toHaveBeenCalledOnce()
  })

  it("shows the low-confidence transcript when the composer is not receiving live text", async () => {
    dictationStatusSignal[1]("post-recording")
    dictationLowConfidenceSignal[1](true)
    dictationLiveTextSignal[1]("only a few words")
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const preview = screen.getByTestId("dictation-low-confidence-preview")
    expect(preview).toHaveTextContent("only a few words")
    expect(preview).toHaveAttribute("aria-live", "polite")
  })

  it("drops tentative low-confidence text when sending the recording instead", async () => {
    dictationStatusSignal[1]("post-recording")
    dictationLowConfidenceSignal[1](true)
    const onAttachAudio = vi.fn()
    const onRestoreText = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={onAttachAudio}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onRestoreText={onRestoreText}
        onCancel={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByLabelText("Attach audio recording"))
    expect(mockDictation.discardBatchText).toHaveBeenCalledOnce()
    expect(onRestoreText).toHaveBeenCalledWith("Draft before batch")
    expect(onAttachAudio).toHaveBeenCalledWith(mockWavFile)
    // The recording leaves as audio, so its safety copies are released.
    expect(mockDictation.releaseRecording).toHaveBeenCalledOnce()
  })

  it("aborts live dictation when AI data consent is denied", async () => {
    mockEnsureAIDataConsent.mockResolvedValue(false)
    const onCancel = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onCancel={onCancel}
      />
    ))

    await vi.waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(
        "AI processing permission is required before transcription."
      )
      expect(onCancel).toHaveBeenCalledOnce()
    })
    expect(mockDictation.start).not.toHaveBeenCalled()
  })

  it("does not start dictation if unmounted while AI data consent is pending", async () => {
    let resolveConsent!: (granted: boolean) => void
    mockEnsureAIDataConsent.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveConsent = resolve
      })
    )

    const { unmount } = render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    await vi.waitFor(() => {
      expect(mockEnsureAIDataConsent).toHaveBeenCalledWith(
        "voice_transcription"
      )
    })

    unmount()
    resolveConsent(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(mockDictation.start).not.toHaveBeenCalled()
  })

  it("preserves committed live segments when attaching fallback audio after batch failure", async () => {
    dictationBaseText = "Draft"
    dictationCommittedSegments = ["First sentence."]
    dictationStatusSignal[1]("post-recording")
    dictationErrorSignal[1](
      "Transcription failed. Your audio has been saved. Temporary error"
    )

    const onRestoreText = vi.fn()
    const onAttachAudio = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        dictation
        initialText="Draft"
        onAttachAudio={onAttachAudio}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onRestoreText={onRestoreText}
        onCancel={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByLabelText("Attach audio recording"))

    expect(mockDictation.cancel).toHaveBeenCalledOnce()
    expect(onRestoreText).toHaveBeenCalledWith("Draft First sentence.")
    expect(onAttachAudio).toHaveBeenCalledWith(mockWavFile)
  })

  it("keeps attach/transcribe actions visible when audio-message transcription fails", () => {
    const onAttachAudio = vi.fn()
    const onTranscribe = vi.fn()
    const onCancel = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        onAttachAudio={onAttachAudio}
        onTranscribe={onTranscribe}
        onCancel={onCancel}
      />
    ))

    expect(
      screen.getByText(
        "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Audio")).toBeInTheDocument()
    expect(screen.getByText("Text")).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Attach audio recording"))

    expect(mockRecorder.cancel).toHaveBeenCalledOnce()
    expect(onAttachAudio).toHaveBeenCalledWith(mockAudioFile)
    expect(onTranscribe).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it("does not transcribe audio message when AI data consent is denied", async () => {
    mockEnsureAIDataConsent.mockResolvedValue(false)
    const onAttachAudio = vi.fn()
    const onTranscribe = vi.fn()
    const onCancel = vi.fn()

    render(() => (
      <InlineVoiceRecorder
        onAttachAudio={onAttachAudio}
        onTranscribe={onTranscribe}
        onCancel={onCancel}
      />
    ))

    fireEvent.click(screen.getByLabelText("Transcribe to text"))

    await vi.waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith(
        "AI processing permission is required before transcription."
      )
    })
    expect(mockEnsureAIDataConsent).toHaveBeenCalledWith("voice_transcription")
    expect(mockRecorder.transcribe).not.toHaveBeenCalled()
    expect(onTranscribe).not.toHaveBeenCalled()
  })

  it("offers transcription and raw audio after a successful audio-message recording", () => {
    mockRecorderError = null

    render(() => (
      <InlineVoiceRecorder
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    expect(screen.getByLabelText("Transcribe to text")).toBeInTheDocument()
    expect(screen.getByLabelText("Attach audio recording")).toBeInTheDocument()
  })

  it("keeps transcription enabled when raw audio is unsupported", () => {
    mockRecorderError = null

    render(() => (
      <InlineVoiceRecorder
        audioAttachmentDisabledReason="Text-only model does not support audio input"
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    expect(screen.getByLabelText("Attach audio recording")).toBeDisabled()
    expect(screen.getByLabelText("Transcribe to text")).toBeEnabled()
    expect(screen.getByTestId("inline-voice-recorder")).toHaveTextContent(
      "Text-only model does not support audio input"
    )
  })

  it("offers Settings recovery and retry after native microphone denial", async () => {
    mockRecorderPhase = { state: "idle" }
    mockRecorderError =
      "Microphone access is disabled for Ditto. Open Settings to grant microphone permission."
    mockPermissionError = {
      reason: "denied",
      title: "Microphone Permission Needed",
      message: mockRecorderError,
      canOpenSettings: true,
    }

    render(() => (
      <InlineVoiceRecorder
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }))
    await vi.waitFor(() => {
      expect(mockOpenNativeAppSettings).toHaveBeenCalledOnce()
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Try microphone again" })
    )
    expect(mockRecorder.startRecording).toHaveBeenCalledTimes(2)
  })

  it("renders a full baseline waveform before dictation audio samples arrive", () => {
    dictationWaveformSamples = []

    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onLiveText={vi.fn()}
        onDictationComplete={vi.fn()}
        onDictationSend={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const waveform = screen.getByTestId("dictation-level-indicator")
    expect(waveform).toHaveAttribute("data-waveform", "true")
    expect(waveform.querySelectorAll(".dictation-waveform-bar").length).toBe(16)
  })

  it("renders a centered recording waveform during audio message recording", () => {
    mockRecorderPhase = { state: "recording" }
    mockRecorderError = null

    render(() => (
      <InlineVoiceRecorder
        onAttachAudio={vi.fn()}
        onTranscribe={vi.fn()}
        onCancel={vi.fn()}
      />
    ))

    const waveform = screen.getByTestId("voice-recording-waveform")
    expect(waveform).toBeInTheDocument()
    expect(waveform).toHaveAttribute("data-waveform", "true")
  })
})
