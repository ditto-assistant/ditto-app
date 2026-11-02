export type LiveModeVadGateEvent =
  | { type: "activity_start" }
  | { type: "activity_end" }
  | { type: "audio"; frame: Float32Array }

export class LiveModeVadGate {
  private readonly maxBufferedFrames: number
  private bufferedFrames: Float32Array[] = []
  private speechStarted = false
  private speechActive = false

  constructor(maxBufferedFrames: number) {
    this.maxBufferedFrames = Math.max(0, Math.floor(maxBufferedFrames))
  }

  handleFrame(frame: Float32Array): LiveModeVadGateEvent[] {
    const copied = new Float32Array(frame)
    if (this.speechActive) {
      return [{ type: "audio", frame: copied }]
    }

    if (this.maxBufferedFrames > 0) {
      this.bufferedFrames.push(copied)
      while (this.bufferedFrames.length > this.maxBufferedFrames) {
        this.bufferedFrames.shift()
      }
    }
    return []
  }

  startSpeech(): LiveModeVadGateEvent[] {
    if (this.speechActive) return []

    this.speechStarted = false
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
  }

  markSpeechStarted(): void {
    this.speechStarted = true
  }

  commitPendingSpeech(): LiveModeVadGateEvent[] {
    if (this.speechActive) return this.reset()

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
}
