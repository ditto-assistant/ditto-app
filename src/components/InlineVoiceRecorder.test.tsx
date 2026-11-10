import { fireEvent, render, screen } from "@solidjs/testing-library"

import { toast } from "@/lib/toast"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import InlineVoiceRecorder from "./InlineVoiceRecorder"
import type { VoicePhase } from "@/hooks/useVoiceRecorder"
import type { JSX } from "@solidjs/web"

const mockTrack = vi.fn()
const mockTriggerHaptic = vi.fn()
const mockEnsureAIDataConsent = vi.fn(async () => true)
const mockOpenNativeAppSettings = vi.fn(async () => true)
const mockAudioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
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

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => mockRecorder,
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
    disabled?: boolean
  }) => (
    <button
      onClick={props.onClick}
      aria-label={props["aria-label"]}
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
  AudioWaveform: () => <span />,
  Loader2: () => <span />,
  PenLine: () => <span />,
  Square: () => <span />,
  X: () => <span />,
}))

describe("InlineVoiceRecorder", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnsureAIDataConsent.mockResolvedValue(true)
    mockOpenNativeAppSettings.mockResolvedValue(true)
    mockRecorderPhase = {
      state: "post-recording",
      audioFile: mockAudioFile,
    }
    mockRecorderError =
      "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."
    mockPermissionError = null
  })

  it("inserts a dictation transcript after stopping without attaching audio", async () => {
    mockRecorderError = null
    mockRecorder.transcribe.mockResolvedValueOnce("Plan my afternoon")
    const onTranscribe = vi.fn()
    const onAttachAudio = vi.fn()
    render(() => (
      <InlineVoiceRecorder
        dictation
        onAttachAudio={onAttachAudio}
        onTranscribe={onTranscribe}
        onCancel={vi.fn()}
      />
    ))
    await vi.waitFor(() => {
      expect(onTranscribe).toHaveBeenCalledWith("Plan my afternoon")
    })
    expect(mockEnsureAIDataConsent).toHaveBeenCalledWith("voice_transcription")
    expect(mockRecorder.transcribe).toHaveBeenCalledOnce()
    expect(onAttachAudio).not.toHaveBeenCalled()
  })

  it("keeps a failed dictation for manual retry instead of transcribing in a loop", async () => {
    const [phase, setPhase] = createSignal<VoicePhase>({
      state: "post-recording",
      audioFile: mockAudioFile,
    })
    const phaseSpy = vi.spyOn(mockRecorder, "phase").mockImplementation(phase)
    try {
      render(() => (
        <InlineVoiceRecorder
          dictation
          onAttachAudio={vi.fn()}
          onTranscribe={vi.fn()}
          onCancel={vi.fn()}
        />
      ))
      await vi.waitFor(() => {
        expect(mockRecorder.transcribe).toHaveBeenCalledOnce()
      })
      setPhase({ state: "transcribing", audioFile: mockAudioFile })
      flush()
      setPhase({ state: "post-recording", audioFile: mockAudioFile })
      flush()
      expect(mockRecorder.transcribe).toHaveBeenCalledOnce()
      expect(screen.getByLabelText("Transcribe to text")).toBeEnabled()
      fireEvent.click(screen.getByLabelText("Transcribe to text"))
      await vi.waitFor(() => {
        expect(mockRecorder.transcribe).toHaveBeenCalledTimes(2)
      })
    } finally {
      phaseSpy.mockRestore()
    }
  })

  it("keeps attach/transcribe actions visible when transcription fails", () => {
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

  it("does not transcribe when AI data consent is denied", async () => {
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

  it("offers transcription and raw audio after a successful recording", () => {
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
})
