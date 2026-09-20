# Live Mode demo speech

Synthetic fixture speech, not a recording of a user or a production model.
Generated locally with macOS `say`: Daniel (prompt), Samantha (reply), 175 words/minute.
The scripted text lives in `src/simulator/scenarios/liveMode.ts`.

- `prompt.wav`: mono, 24 kHz, signed 16-bit PCM WAV.
- `reply.pcm`: raw little-endian signed 16-bit PCM, mono, 24 kHz; attenuated
  to 20% of the synthesized level so the existing playback-amplitude mapping
  has a useful mouth range.

The reply passes through the production Web Audio queue and amplitude meter.
These are demonstration voices, not a claim about the production voice.
