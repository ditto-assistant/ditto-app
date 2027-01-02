export type LiveModeVadGateEvent =
  | { type: "activity_start" }
  | { type: "activity_end" }
  | { type: "audio"; frame: Float32Array }

/**
 * Barge-in confirmation while Ditto is audible (backend#2082, backend#2989).
 *
 * Without it, any 250 ms burst the detector calls speech (a cough, a door,
 * Ditto's own voice leaking past echo cancellation) sends activity_start, and
 * Gemini drops the rest of the reply even though its transcript, generated
 * ahead of playback, is already complete. With it, an interruption needs
 * `confirmSpeechFrames` speech-positive frames within the last
 * `confirmWindowFrames` frames. A start that never confirms is a backchannel
 * ("mm-hmm") and is discarded rather than cutting Ditto off.
 */
export interface LiveModeBargeInConfig {
  confirmSpeechFrames: number
  confirmWindowFrames: number
  speechThreshold: number
  maxPendingFrames: number
}

export interface LiveModeVadFrameContext {
  /** Silero speech probability for this frame, when the detector reports it. */
  speechProbability?: number
  /** Whether Ditto's output is still audible on this device. */
  playbackActive?: boolean
}

export class LiveModeVadGate {
  private readonly maxBufferedFrames: number
  private readonly bargeIn: LiveModeBargeInConfig | null
  private bufferedFrames: Float32Array[] = []
  private speechStarted = false
  private speechActive = false
  private bargeInPending = false
  private recentSpeech: boolean[] = []

  constructor(maxBufferedFrames: number, bargeIn?: LiveModeBargeInConfig) {
    this.maxBufferedFrames = Math.max(0, Math.floor(maxBufferedFrames))
    this.bargeIn = bargeIn ?? null
  }

  handleFrame(
    frame: Float32Array,
    context: LiveModeVadFrameContext = {}
  ): LiveModeVadGateEvent[] {
    const copied = new Float32Array(frame)
    if (this.speechActive) {
      return [{ type: "audio", frame: copied }]
    }

    if (this.bargeInPending && this.bargeIn) {
      this.bufferedFrames.push(copied)
      while (this.bufferedFrames.length > this.bargeIn.maxPendingFrames) {
        this.bufferedFrames.shift()
      }
      this.recentSpeech.push(
        (context.speechProbability ?? 0) >= this.bargeIn.speechThreshold
      )
      while (this.recentSpeech.length > this.bargeIn.confirmWindowFrames) {
        this.recentSpeech.shift()
      }
      const speechFrames = this.recentSpeech.filter(Boolean).length
      // Once Ditto has gone quiet the user is no longer competing with it,
      // so the start needs no further confirmation.
      if (
        !context.playbackActive ||
        speechFrames >= this.bargeIn.confirmSpeechFrames
      ) {
        return this.activate()
      }
      return []
    }

    if (this.maxBufferedFrames > 0) {
      this.bufferedFrames.push(copied)
      while (this.bufferedFrames.length > this.maxBufferedFrames) {
        this.bufferedFrames.shift()
      }
    }
    return []
  }

  /**
   * Begins a speech activity. Pass `requireConfirmation` while Ditto is
   * audible: the start is then held until handleFrame confirms it.
   */
  startSpeech(requireConfirmation = false): LiveModeVadGateEvent[] {
    if (this.speechActive || this.bargeInPending) return []
    if (requireConfirmation && this.bargeIn) {
      this.speechStarted = false
      this.bargeInPending = true
      this.recentSpeech = []
      return []
    }
    return this.activate()
  }

  private activate(): LiveModeVadGateEvent[] {
    this.speechStarted = false
    this.bargeInPending = false
    this.recentSpeech = []
    this.speechActive = true
    const events: LiveModeVadGateEvent[] = [{ type: "activity_start" }]
    for (const frame of this.bufferedFrames) {
      events.push({ type: "audio", frame })
    }
    this.bufferedFrames = []
    return events
  }

  endSpeech(): LiveModeVadGateEvent[] {
    this.speechStarted = false
    this.clearPendingBargeIn()

    if (!this.speechActive) {
      this.bufferedFrames = []
      return []
    }

    this.speechActive = false
    this.bufferedFrames = []
    return [{ type: "activity_end" }]
  }

  discardBufferedFrames(): void {
    this.bufferedFrames = []
    this.speechStarted = false
    this.clearPendingBargeIn()
  }

  markSpeechStarted(): void {
    // TLA+ counterexample: Init -> startWithBargeIn -> markStarted -> commitPending -> frameQuietPlayback -> commitPending.
    // Ignore preliminary start marks once speech is already active or awaiting barge-in confirmation.
    if (this.speechActive || this.bargeInPending) return
    this.speechStarted = true
  }

  commitPendingSpeech(): LiveModeVadGateEvent[] {
    if (this.speechActive) return this.reset()
    if (this.bargeInPending) {
      // An unconfirmed interruption is discarded, never committed: muting
      // must not cut Ditto off on the strength of a backchannel.
      this.speechStarted = false
      this.clearPendingBargeIn()
      this.bufferedFrames = []
      return []
    }

    if (!this.speechStarted || this.bufferedFrames.length === 0) {
      this.bufferedFrames = []
      this.speechStarted = false
      return []
    }

    const events: LiveModeVadGateEvent[] = [{ type: "activity_start" }]
    for (const frame of this.bufferedFrames) {
      events.push({ type: "audio", frame })
    }
    events.push({ type: "activity_end" })

    this.bufferedFrames = []
    this.speechStarted = false
    return events
  }

  reset(): LiveModeVadGateEvent[] {
    const events = this.endSpeech()
    this.bufferedFrames = []
    this.speechStarted = false
    this.speechActive = false
    return events
  }

  isSpeechActive(): boolean {
    return this.speechActive
  }

  isBargeInPending(): boolean {
    return this.bargeInPending
  }

  private clearPendingBargeIn(): void {
    this.bargeInPending = false
    this.recentSpeech = []
  }
}
