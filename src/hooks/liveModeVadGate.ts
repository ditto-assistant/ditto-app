export type LiveModeVadGateEvent =
  | { type: "activity_start" }
  | { type: "activity_end" }
  | { type: "audio"; frame: Float32Array }

export class LiveModeVadGate {
  private readonly maxBufferedFrames: number
  private bufferedFrames: Float32Array[] = []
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

    this.speechActive = true
    const events: LiveModeVadGateEvent[] = [{ type: "activity_start" }]
    for (const frame of this.bufferedFrames) {
      events.push({ type: "audio", frame })
    }
    this.bufferedFrames = []
    return events
  }

  endSpeech(): LiveModeVadGateEvent[] {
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
  }

  reset(): LiveModeVadGateEvent[] {
    const events = this.endSpeech()
    this.bufferedFrames = []
    this.speechActive = false
    return events
  }

  isSpeechActive(): boolean {
    return this.speechActive
  }
}
