# Live Mode VAD Assets

The worklet and speech model are served from `/vad/` so Live Mode client-side
VAD can load them from the app origin instead of a runtime CDN.

The ONNX Runtime loader and WebAssembly binary are imported from the installed
`onnxruntime-web` package with Vite's `?url` asset handling in
`src/hooks/useLiveModeAudio.ts`. This keeps development and production on the
same package version and avoids importing executable modules from `public/`.

Source packages pinned by `bun.lock`:

- `@ricky0123/vad-web@0.0.30`
- `onnxruntime-web@1.26.0`

When updating either package, regenerate these assets from the installed package
contents:

```sh
cp node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js public/vad/
cp node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx public/vad/
```
