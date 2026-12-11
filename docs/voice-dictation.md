# Voice dictation: failure handling

`useRealtimeDictation` (composer dictation) and `useVoiceRecorder` (record,
then transcribe) share one rule: **a recording is never dropped without the
person seeing why.** If transcription cannot produce trustworthy text, the
recorder stays open in `post-recording` with the audio attached, and the person
chooses what happens next.

| Outcome of `transcribeAudio`                                          | What the recorder does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text                                                                  | Merges it into the composer and closes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Error (network, 5xx, too long)                                        | Keeps the audio, shows "Transcription failed. Your audio has been saved…", offers **Text** (retry), **Audio** (attach the recording) and **Discard**.                                                                                                                                                                                                                                                                                                                                                                                 |
| No words: an empty `text`, or the backend's `422 transcription_empty` | Returns `TranscriptionEmptyError`. The recorder keeps the audio and shows "No words were recognized. Your recording is saved…". It used to close with nothing inserted.                                                                                                                                                                                                                                                                                                                                                               |
| `lowConfidence: true` (backend flag `voice_transcription_fallback`)   | Shows the text in the composer but does **not** send it. It keeps the audio, shows a warning and adds **Keep text**. Retrying replaces that text rather than appending it again, and keeping text from a truncated recording still shows the truncation warning. Choosing **Audio** sends the recording without the tentative text (`discardBatchText`), and the text preview is a polite live region. `useVoiceRecorder`, which never shows text before inserting it, keeps the audio and asks for a retry or the recording instead. |

`TranscriptionEmptyError`, its copy and the low-confidence warning live in
`src/lib/dictation/transcriptionErrors.ts`, so hooks whose tests mock
`@/api/transcription` can still recognise the error.

The backend side, including the OpenAI fallback model and the 2026-12-10
incident that prompted this, is in the backend repository's
`docs/voice-transcription.md`.

## Testing

`src/api/transcription.test.ts`, `src/hooks/useRealtimeDictation.test.ts` and
`src/hooks/useVoiceRecorder.test.ts` cover each row above. The dictation tests
dispose their recorder and reset the transcription mock with `onTestFinished`,
so a failing case cannot leak a queued result into the next test.
