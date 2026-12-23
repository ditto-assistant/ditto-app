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

## The recording outlives every failure

Dictation used to hold its audio only in memory, so a reload, a crash, leaving
the page or a failed transcription could lose a long recording. Now every 3 s
of captured 16 kHz PCM is also kept by `RecordingSafekeeper`
(`src/lib/dictation/recordingSafekeeper.ts`):

| Copy    | Where                                                                                                  | When it is written                                                                                                          | When it is deleted                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Device  | IndexedDB `ditto-dictation-recordings` (`recordingStore.ts`), scoped to the signed-in uid              | Always, while recording; the tail on stop or unmount. A failed write ends the copy there, so it is always a gap-free prefix | When the text reaches the composer, on Cancel while recording, on Audio, on sign-out, or after 7 days |
| Backend | A dictation session (`src/api/dictationSessions.ts`), behind the backend flag `dictation_audio_upload` | Each chunk as it is captured, retried twice                                                                                 | On the same events (best effort), or by the backend after 24 h                                        |

- Successful text is released only after it reaches the composer
  (`releaseRecording`); if the recorder closes first, for example on a thread
  switch while transcribing, the copy stays and is offered back.
- A failed or low-confidence transcription keeps both copies. So does
  unmounting the recorder mid-recording or after a failure, and so does
  **Discard** after a failed transcription: the person never got text, so the
  composer offers the recording back and deleting it there asks first.
- Any session failure other than "no words" (missing chunks, 5xx, network)
  falls back to the WAV, and retries go straight to the WAV. A server that
  advertises a `chunkMaxBytes` below 96,000 gets no uploads.
- When a recording is left behind, the composer shows **Unsent voice
  recording … saved on this device** (`DictationRecoveryNotice`). **Recover**
  re-opens it in the recorder and transcribes it, landing in the usual
  post-recording state on failure. Discarding asks first.
- With uploads on, stop() waits up to 10 s for the chunks to drain and then
  transcribes the server session instead of uploading the WAV. A missing chunk
  (`409 dictation_chunks_missing`), a failed session or a slow network falls
  back to the WAV upload. The server copy is used only when the whole
  recording needs transcribing (nothing was committed live).
- If live text was already committed before a failure, a recovered recording
  contains that audio too, so its transcript can repeat words already in the
  composer. Repeating words is preferable to losing them.
- Storage failures (private windows, quota, no IndexedDB) turn the copy off
  silently. Recording itself never fails because of them.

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
