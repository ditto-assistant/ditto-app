/**
 * The recording produced no words. Callers must keep the audio and say so,
 * rather than inserting an empty transcript (voice incident 2026-12-10).
 */
export class TranscriptionEmptyError extends Error {
  constructor() {
    super("No words were recognized in this recording.")
    this.name = "TranscriptionEmptyError"
  }
}

export function isTranscriptionEmptyError(error: unknown): boolean {
  return error instanceof Error && error.name === "TranscriptionEmptyError"
}

export const NO_SPEECH_ERROR =
  "No words were recognized. Your recording is saved: try again or send it as audio."

/** For recorders that do not show the transcript before inserting it. */
export const LOW_CONFIDENCE_RECORDING_WARNING =
  "This transcription may be incomplete. Your recording is saved: try again or send it as audio."

export const LOW_CONFIDENCE_WARNING =
  "This transcript looks shorter than your recording. Your recording is saved: keep the text, try again, or send it as audio."
