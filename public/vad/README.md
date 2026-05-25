# Live Mode VAD Assets

These files are served from `/vad/` so Live Mode client-side VAD can load its
model and ONNX Runtime files from the app origin instead of a runtime CDN.

Source packages pinned by `bun.lock`:

- `@ricky0123/vad-web@0.0.30`
- `onnxruntime-web@1.26.0`

When updating either package, regenerate these assets from the installed package
contents:

```sh
cp node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js public/vad/
cp node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx public/vad/
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs public/vad/
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm public/vad/
```
