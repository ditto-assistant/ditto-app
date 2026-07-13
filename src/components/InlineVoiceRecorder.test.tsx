import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { toast } from "sonner-solid"
import { beforeEach, describe, expect, it, vi } from "vitest"
import InlineVoiceRecorder from "./InlineVoiceRecorder"

const mockTrack = vi.fn()
const mockTriggerHaptic = vi.fn()
const mockEnsureAIDataConsent = vi.fn(async () => true)
const mockAudioFile = new File(["audio"], "voice.webm", { type: "audio/webm" })
let mockRecorderError: string | null =
  "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."

const mockRecorder = {
  phase: () => ({ state: "post-recording" as const, audioFile: mockAudioFile }),
  error: () => mockRecorderError,
  recordingTime: () => 0,
  frequencyData: () => new Uint8Array(0),
  startRecording: vi.fn(async () => {}),
  stopRecording: vi.fn(),
  cancel: vi.fn(),
  getAudioFile: vi.fn(() => mockAudioFile),
  transcribe: vi.fn(async () => null),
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
    mockRecorderError =
      "Transcription failed. Your audio has been saved. Audio is too long to transcribe. You can attach and send it instead."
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
})
