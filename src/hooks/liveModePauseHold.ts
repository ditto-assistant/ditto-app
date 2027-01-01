/** How long a quiet spell ends the speaker's turn until they show they pause. */
export const LIVE_MODE_BASE_PAUSE_HOLD_MS = 600
/** The longest quiet spell a learned hold waits through. */
export const LIVE_MODE_MAX_PAUSE_HOLD_MS = 1500

/** Room above the longest recent pause, since pauses vary. */
const PAUSE_MARGIN_MS = 200
/** Speech needed after a pause before it counts: a cough teaches nothing. */
const RESUMED_SPEECH_MS = 250
/** Turns after which an old pause stops slowing replies. */
const REMEMBERED_TURNS = 5

interface LiveModePauseHoldOptions {
  frameMs: number
  /** The detector's own thresholds, so both measure the same pause. */
  speechThreshold: number
  quietThreshold: number
}

/**
 * Decides how much quiet ends a turn, from how this speaker pauses.
 *
 * A fixed hold is a bad trade: short ones answer people who stop to think,
 * long ones make every reply late. So the hold starts short and grows only
 * after the speaker carries on following a longer pause, whether or not that
 * pause already cost them an interruption. It shrinks back once they stop
 * pausing. Quiet longer than the maximum is a new turn, not a pause.
 */
export class LiveModePauseHold {
  private readonly options: LiveModePauseHoldOptions
  private turn = 0
  private pauses: { ms: number; turn: number }[] = []
  private followsUserSpeech = false
  private quietFrames = 0
  private framesSinceSpeech = 0
  private candidateMs: number | null = null
  private resumedFrames = 0

  constructor(options: LiveModePauseHoldOptions) {
    this.options = options
  }

  get holdMs(): number {
    const longest = Math.max(0, ...this.pauses.map((pause) => pause.ms))
    if (longest === 0) return LIVE_MODE_BASE_PAUSE_HOLD_MS
    return Math.min(longest + PAUSE_MARGIN_MS, LIVE_MODE_MAX_PAUSE_HOLD_MS)
  }

  /**
   * @param turnActive Whether the gate accepted this speech as the user's.
   * Ditto's own voice or a backchannel that never confirms must not count.
   */
  handleFrame(speechProbability: number, turnActive: boolean): void {
    const { frameMs, speechThreshold, quietThreshold } = this.options
    if (speechProbability < speechThreshold) {
      this.framesSinceSpeech++
      if (speechProbability < quietThreshold) this.quietFrames++
      return
    }

    const pauseMs = this.quietFrames * frameMs
    // Whole frames, rounded down as the detector does, so every pause that can
    // end a turn can also be learned from.
    if (
      this.quietFrames >= Math.floor(LIVE_MODE_BASE_PAUSE_HOLD_MS / frameMs)
    ) {
      const elapsedMs = this.framesSinceSpeech * frameMs
      const samePersonPaused =
        this.followsUserSpeech && elapsedMs <= LIVE_MODE_MAX_PAUSE_HOLD_MS
      this.candidateMs = samePersonPaused ? pauseMs : null
      this.resumedFrames = 0
    }
    this.followsUserSpeech = turnActive
    this.quietFrames = 0
    this.framesSinceSpeech = 0

    if (this.candidateMs === null || !turnActive) return
    this.resumedFrames++
    if (this.resumedFrames * frameMs < RESUMED_SPEECH_MS) return
    this.pauses.push({ ms: this.candidateMs, turn: this.turn })
    this.candidateMs = null
  }

  endTurn(): void {
    this.turn++
    this.pauses = this.pauses.filter(
      (pause) => this.turn - pause.turn < REMEMBERED_TURNS
    )
  }

  /** Call when frames stop arriving (mute, new capture): that gap is no pause. */
  forgetCurrentPause(): void {
    this.followsUserSpeech = false
    this.quietFrames = 0
    this.framesSinceSpeech = 0
    this.candidateMs = null
    this.resumedFrames = 0
  }
}
