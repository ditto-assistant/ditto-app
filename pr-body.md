## Summary

- Keep voice recordings recoverable when transcription fails by preserving the post-recording state and continuing to show attach/transcribe actions.
- Show clearer recoverable messaging for transcription failures, including a specific message for 400 "audio too long" responses.
- Clear stale transcription errors before retries so a successful retry returns to idle cleanly.

## Testing

- `npx vitest run src/components/InlineVoiceRecorder.test.tsx src/api/transcription.test.ts src/hooks/useVoiceRecorder.test.ts`
- `bun typecheck`

Closes #977
