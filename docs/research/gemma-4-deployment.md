# Gemma 4 Deployment Research for Ditto

> Research date: April 3, 2026

## Table of Contents

1. [Gemma 4 Model Overview](#gemma-4-model-overview)
2. [Deployment Strategy Summary](#deployment-strategy-summary)
3. [Web Deployment (Browser)](#web-deployment-browser)
4. [Capacitor Mobile Deployment](#capacitor-mobile-deployment)
5. [Backend/Server Deployment](#backendserver-deployment)
6. [Recommended Architecture for Ditto](#recommended-architecture-for-ditto)
7. [Implementation Roadmap](#implementation-roadmap)

---

## Gemma 4 Model Overview

Gemma 4 is Google's latest open-weight model family (Apache 2.0), released in four sizes:

| Model | Total Params | Active Params | Context | Modalities | Target |
|-------|-------------|---------------|---------|------------|--------|
| **E2B** | 5.1B (w/ embeddings) | 2.3B effective | 128K | Text, Image, Audio | Mobile / Edge / IoT |
| **E4B** | 8B (w/ embeddings) | 4.5B effective | 128K | Text, Image, Audio | Mobile / Edge |
| **26B A4B** (MoE) | 25.2B total | 3.8B active (8/128 experts) | 256K | Text, Image | Consumer GPU |
| **31B** (Dense) | 30.7B | 30.7B | 256K | Text, Image | Workstation / Server |

### Key Architecture Features

- **Hybrid attention**: Alternating sliding-window (512-1024 tokens) + global attention for memory efficiency
- **Per-Layer Embeddings (PLE)**: Token-specific conditioning, maximizes parameter efficiency on-device
- **Shared KV Cache**: Reduces compute and memory during inference
- **Variable aspect ratio vision encoder**: Configurable token budgets (70-1120 tokens)
- **Native audio support** (E2B & E4B only): ASR, speech translation built-in
- **Multilingual**: 140+ languages

### Available Formats

| Format | Provider | Models |
|--------|----------|--------|
| **GGUF** | [ggml-org](https://huggingface.co/collections/ggml-org/gemma-4) / [Unsloth](https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF) | E2B, E4B, 26B A4B |
| **ONNX** | [onnx-community](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX) | E2B |
| **LiteRT-LM** | [Google AI Edge](https://ai.google.dev/edge/litert-lm/overview) | E2B (2.58GB), E4B (3.65GB) |
| **MLX** | [mlx-community](https://hf.co/mlx-community/gemma-4) | All sizes |
| **SafeTensors** | [google](https://huggingface.co/google/gemma-4-E2B) | All sizes |

### GGUF Quantization Sizes (E2B)

| Quantization | File Size | Notes |
|-------------|-----------|-------|
| Q2_K | ~2.3 GB | Lowest quality, smallest size |
| Q4_K_M | ~3.1 GB | Good balance of quality/size |
| Q5_K_M | ~3.4 GB | Higher quality |
| Q8_0 | ~5.1 GB | Near-lossless |
| BF16 | ~9.3 GB | Full precision |

---

## Deployment Strategy Summary

```
                    ┌─────────────────────────────────┐
                    │         Ditto App                │
                    │   (SolidJS + Capacitor)          │
                    └─────────┬───────────────────────┘
                              │
              ┌───────────────┼───────────────┐
              │               │               │
     ┌────────▼──────┐ ┌─────▼──────┐ ┌──────▼──────────┐
     │  Web Browser  │ │  Android   │ │     iOS         │
     │  (WebGPU)     │ │  (Native)  │ │   (Native)      │
     └───────┬───────┘ └─────┬──────┘ └──────┬──────────┘
             │               │               │
     ┌───────▼───────┐ ┌─────▼──────┐ ┌──────▼──────────┐
     │Transformers.js│ │ LiteRT-LM  │ │  LiteRT-LM      │
     │  + ONNX       │ │ (Kotlin)   │ │  (Swift - TBD)  │
     │  E2B model    │ │ GPU + NPU  │ │  GPU accel      │
     └───────────────┘ └────────────┘ └─────────────────┘
```

### Decision Matrix

| Deployment Target | Best Approach | Model | Size | Expected Performance |
|-------------------|---------------|-------|------|---------------------|
| **Web (desktop browser)** | Transformers.js + WebGPU | E2B ONNX | ~3 GB download | 10-30 tok/s (device-dependent) |
| **Android (Capacitor)** | LiteRT-LM via Capacitor plugin | E2B LiteRT | 2.58 GB | 52 tok/s GPU (Samsung S26) |
| **iOS (Capacitor)** | LiteRT-LM via Capacitor plugin | E2B LiteRT | 2.58 GB | 57 tok/s GPU (iPhone 17 Pro) |
| **Backend (existing)** | Add to backend model roster | 26B A4B or 31B | N/A | Server-speed |

---

## Web Deployment (Browser)

### Option A: Transformers.js + WebGPU (Recommended)

Transformers.js v4 (released Feb 2026) rewrote its runtime in C++ with a WebGPU backend, providing 3-10x speedups over v3. Gemma 4 has **day-0 Transformers.js support**.

**Live demo**: [Gemma 4 WebGPU on HuggingFace Spaces](https://huggingface.co/spaces/webml-community/Gemma-4-WebGPU)

**ONNX model**: `onnx-community/gemma-4-E2B-it-ONNX`

**Integration approach**:

```typescript
// Install: npm install @huggingface/transformers
import { pipeline } from "@huggingface/transformers";

// Initialize (downloads model on first use, ~3GB)
const generator = await pipeline(
  "text-generation",
  "onnx-community/gemma-4-E2B-it-ONNX",
  { device: "webgpu" }
);

// Generate
const output = await generator("Hello, how are you?", {
  max_new_tokens: 256,
});
```

**WebGPU Browser Support** (as of late 2025):
- Chrome: Supported (since v113)
- Edge: Supported
- Firefox: Supported (Windows v141+, macOS ARM v145+)
- Safari: Supported (Safari 26+, iOS 26+)
- **~82.7% global coverage** as of Nov 2025

**Constraints**:
- Realistic max model size in browser: **~3B parameters** (quantized) on mainstream hardware
- E2B at Q4 (~3GB) fits comfortably; E4B (~3.65GB) is borderline
- Should run in a **Web Worker** to avoid blocking the UI thread
- Model cached in IndexedDB/Cache API after first download

### Option B: WebLLM (MLC AI)

WebLLM is the most mature WebGPU browser LLM engine. Retains up to **80% of native GPU performance** on the same device.

- **Gemma support**: Yes (Gemma 2B variants confirmed; Gemma 4 depends on MLC compilation)
- **Performance**: 40-180 tok/s for Q4 models in 0.5B-3B range on modern hardware
- **API**: Fully OpenAI-compatible (streaming, JSON mode, logit control)
- **Pros**: Best raw performance, widest model support, mature streaming
- **Cons**: Requires MLC-specific model compilation, WebGPU-only (no fallback)

### Option C: Wllama (llama.cpp WASM) - Universal Fallback

[Wllama](https://github.com/ngxson/wllama) compiles llama.cpp to WASM, running GGUF models on CPU with **no WebGPU required**. Works in any modern browser.

- **Gemma support**: Any GGUF model works, including Gemma 4 E2B
- **Performance**: ~5-15 tok/s (CPU-only, significantly slower than WebGPU)
- **Constraints**: 2GB ArrayBuffer limit per chunk; split larger models into 512MB chunks
- **Best for**: Fallback when WebGPU unavailable; lightweight models (270M-1B)

### Option D: MediaPipe LLM Inference API (Web)

Google's own on-device LLM API also works in the browser via WebGPU + Web Workers.

- **Gemma support**: Gemma 3n E2B/E4B, Gemma 3 1B (Gemma 4 support TBD)
- **Performance**: Gemma 3 1B at 2,585 tok/s prefill (heavily optimized)
- **Model format**: LiteRT format (not GGUF/ONNX)
- **Limitation**: WebGPU-only, no WASM fallback

### WebGPU in Capacitor WebView

**Nuanced situation** ([Capacitor issue #8044](https://github.com/ionic-team/capacitor/issues/8044)):

- **Android WebView**: Since it shares the Chrome engine, **WebGPU may be available** on Android 12+ with Qualcomm/ARM GPUs. Needs testing per device.
- **iOS WKWebView**: Inherits Safari's engine. With Safari 26 / iOS 26 supporting WebGPU, **WKWebView should gain support on iOS 26+**. Needs verification.
- **Capacitor config**: May need configuration updates to expose WebGPU properly.
- **Bottom line**: Test on target devices. If WebView WebGPU works, browser-based inference (Transformers.js/WebLLM) could work in Capacitor without a native plugin. If not, fall back to wllama (CPU) or a native plugin.

### Web Library Comparison

| Library | WebGPU Required | Performance | Gemma 4 Ready | Model Format | Best For |
|---------|----------------|-------------|---------------|-------------|----------|
| **Transformers.js** | Yes (for speed) | 10-30 tok/s | Yes (day-0) | ONNX | Simplest integration |
| **WebLLM** | Yes (mandatory) | 40-180 tok/s | Needs MLC compile | MLC | Best performance |
| **Wllama** | No (CPU WASM) | 5-15 tok/s | Yes (any GGUF) | GGUF | Universal fallback |
| **MediaPipe LLM** | Yes (mandatory) | Very fast | TBD | LiteRT | Google-optimized |

### Web Implementation Plan for Ditto

1. **Detect WebGPU availability** via `navigator.gpu`
2. **Offer optional on-device mode** in settings (user-initiated model download)
3. **Download E2B ONNX model** with progress indicator (~3GB)
4. **Cache model** in browser storage (IndexedDB/Cache API)
5. **Run inference in Web Worker** to keep UI responsive
6. **Stream tokens** back to main thread via `postMessage`
7. **Integrate with existing chat flow** as an alternative to the backend SSE path
8. **Fallback chain**: WebGPU (Transformers.js) -> WASM (wllama, smaller model) -> backend API

---

## Capacitor Mobile Deployment

### The WebView Problem

Capacitor apps run in a WebView (WKWebView on iOS, Android System WebView on Android). **Neither supports WebGPU.** This means in-browser inference libraries (Transformers.js, WebLLM) cannot use GPU acceleration in the Capacitor mobile app.

### Existing Plugin: @capgo/capacitor-llm

Before building a custom plugin, consider [`@capgo/capacitor-llm`](https://github.com/Cap-go/capacitor-llm) — a community Capacitor plugin that already bridges on-device LLM inference:

- **Android**: Uses MediaPipe `tasks-genai` under the hood
- **iOS**: Apple Intelligence as default (iOS 26+), MediaPipe fallback for custom models (experimental)
- **Web**: Supports Gemma models via `.task` files
- **API**: `createChat()`, `sendMessage()`, `setModel()`, `downloadModel()`, `getReadiness()`
- **Model download**: Supports runtime model downloads (important since models are 2-3 GB)
- **Current status**: Tested with Gemma 3 (270M, 1B); Gemma 4 E2B/E4B support needs verification

```bash
npm install @capgo/capacitor-llm && npx cap sync
```

**Trade-offs vs custom plugin**:
- Pro: Already built, maintained, handles platform differences
- Con: May need updates for Gemma 4 `.task`/`.litertlm` format; iOS support is experimental
- Recommendation: **Try this first.** If it works with Gemma 4 E2B, it saves 2-4 weeks of custom plugin development.

### Alternative: Custom Capacitor Plugin with LiteRT-LM

If `@capgo/capacitor-llm` doesn't meet requirements, build a custom plugin. LiteRT-LM is Google's production-ready, open-source inference framework for on-device LLMs. It supports Gemma 4 E2B and E4B with GPU/NPU acceleration.

#### LiteRT-LM Performance on Gemma 4 E2B (2.58 GB)

| Device | Prefill (tok/s) | Decode (tok/s) | TTFT | Memory |
|--------|----------------|----------------|------|--------|
| Samsung S26 Ultra (GPU) | 3,808 | 52 | ~0.1s | ~1.5 GB |
| Samsung S26 Ultra (CPU) | 557 | 47 | ~0.7s | ~1.5 GB |
| iPhone 17 Pro (GPU) | 2,878 | 57 | ~0.1s | ~1.5 GB |
| iPhone 17 Pro (CPU) | 532 | 25 | ~0.2s | ~1.5 GB |
| MacBook Pro M4 (GPU) | 7,835 | 160 | ~0.1s | ~1.5 GB |
| Raspberry Pi 5 (CPU) | 133 | 7.6 | ~1.9s | ~1.5 GB |

#### Plugin Architecture

```
capacitor-litert-lm/
├── package.json
├── src/
│   ├── index.ts                  # JS/TS entry point
│   ├── definitions.ts            # TypeScript interface
│   └── web.ts                    # Web fallback (use Transformers.js)
├── android/
│   └── src/main/java/.../
│       └── LiteRTLMPlugin.kt     # Kotlin wrapper around LiteRT-LM
├── ios/
│   └── Plugin/
│       └── LiteRTLMPlugin.swift  # Swift wrapper (when Swift API ships)
```

#### TypeScript Interface

```typescript
export interface LiteRTLMPlugin {
  // Model lifecycle
  loadModel(options: {
    modelPath: string;
    backend?: "cpu" | "gpu" | "npu";
  }): Promise<{ success: boolean }>;

  unloadModel(): Promise<void>;

  isModelLoaded(): Promise<{ loaded: boolean }>;

  // Inference
  sendMessage(options: {
    message: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ response: string }>;

  // Streaming via events
  addListener(
    eventName: "onToken",
    listener: (data: { text: string; done: boolean }) => void
  ): Promise<PluginListenerHandle>;

  // Model management
  downloadModel(options: {
    modelUrl: string;
    destinationPath: string;
  }): Promise<{ path: string }>;

  getDownloadProgress(): Promise<{ progress: number }>;
}
```

#### Android Implementation (Kotlin)

```kotlin
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.ai.edge.litert.lm.*

@CapacitorPlugin(name = "LiteRTLM")
class LiteRTLMPlugin : Plugin() {
    private var engine: Engine? = null
    private var conversation: Conversation? = null

    @PluginMethod
    fun loadModel(call: PluginCall) {
        val modelPath = call.getString("modelPath") ?: return call.reject("No model path")
        val backendStr = call.getString("backend", "gpu")

        val backend = when (backendStr) {
            "gpu" -> Backend.GPU()
            "npu" -> Backend.NPU()
            else -> Backend.CPU()
        }

        val config = EngineConfig(
            modelPath = modelPath,
            backend = backend,
        )
        engine = Engine(config)
        engine?.initialize()
        conversation = engine?.createConversation()

        val ret = JSObject()
        ret.put("success", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun sendMessage(call: PluginCall) {
        val message = call.getString("message") ?: return call.reject("No message")
        val response = conversation?.sendMessage(message)

        // Stream tokens back to JS via events
        // In practice, use streaming API:
        conversation?.sendMessageAsync(message) { partialResult, done ->
            val data = JSObject()
            data.put("text", partialResult)
            data.put("done", done)
            notifyListeners("onToken", data)
        }
        call.resolve()
    }

    @PluginMethod
    fun unloadModel(call: PluginCall) {
        conversation = null
        engine?.close()
        engine = null
        call.resolve()
    }
}
```

#### Gradle Dependencies

```groovy
// android/build.gradle
dependencies {
    implementation 'com.google.ai.edge.litert:litert-lm:+'  // Use latest version
}
```

#### iOS Considerations

- LiteRT-LM Swift API is listed as **"In Development"** (Coming Soon)
- **Workaround options**:
  1. Use the **C++ API** via an Objective-C++ bridge in the Capacitor plugin
  2. Use **MediaPipe LLM Inference API** (Swift, stable) as an alternative
  3. Wait for the Swift API to ship

#### Model Delivery Strategy

1. **Do NOT bundle with app** (2.58 GB would exceed app store limits)
2. **Download on first use** with progress UI
3. **Store in app documents directory**:
   - Android: `context.filesDir` or `getExternalFilesDir(null)`
   - iOS: `FileManager.default.urls(for: .documentDirectory)`
4. **Version models** to support updates without re-downloading unchanged files
5. **Check available storage** before download (need ~3 GB free)

#### Android AICore (Alternative for Android)

Google also offers **AICore Developer Preview** — a system-level service on supported Android devices:
- Gemma 4 E2B and E4B available through AICore
- Uses the **ML Kit Prompt API** for integration
- Up to 4x faster than MediaPipe, 60% less battery consumption
- Leverages hardware accelerators from Google, MediaTek, Qualcomm
- Falls back to CPU on non-AICore devices
- Limitation: Only available on AICore-enabled devices (Pixel 9+, select Samsung/others)

#### Device Requirements

- **Minimum RAM**: 4 GB (6+ GB recommended)
- **Minimum storage**: 3 GB free
- **Android**: API 26+ (Android 8.0+), GPU delegate requires Adreno 6xx+ or Mali-G7x+
- **iOS**: iPhone 12+ (A14 Bionic+) for GPU acceleration

---

## Backend/Server Deployment

### Option A: Add Gemma 4 to Ditto's Backend Model Roster

The simplest approach - add Gemma 4 as another model option served from the backend, alongside existing models (GPT-4o, Claude, etc.).

**Recommended backend model**: **26B A4B (MoE)** - only 3.8B active params gives fast inference while delivering near-31B quality.

**Backend options**:
- **Ollama**: `ollama run gemma4:26b` (simplest). Available tags:
  - `gemma4:e2b` (7.2 GB download)
  - `gemma4:e4b` (9.6 GB download, also `gemma4:latest`)
  - `gemma4:26b` (18 GB download)
  - `gemma4:31b` (20 GB download)
- **llama.cpp server**: `llama-server -hf ggml-org/gemma-4-26B-A4B-it-GGUF:Q4_K_M` (OpenAI-compatible API)
- **vLLM**: Production-grade serving with batching and paged attention (day-one Gemma 4 support)
- **Vertex AI**: Managed deployment on Google Cloud, supports fine-tuning with TRL
- **NVIDIA**: Optimized NVFP4 quantization available at `nvidia/Gemma-4-31B-IT-NVFP4` for RTX GPUs

### Option B: Hybrid (On-Device + Backend Fallback)

Best user experience - use on-device for quick/simple tasks, backend for complex ones:

```
User sends message
    │
    ▼
Is on-device model loaded?
    │
    ├── No → Route to backend (existing SSE flow)
    │
    └── Yes → Is this a complex task? (long context, tool use, image analysis)
              │
              ├── Yes → Route to backend
              │
              └── No → Run on-device Gemma 4 E2B
                        │
                        └── Timeout/Error? → Fallback to backend
```

---

## Recommended Architecture for Ditto

### Phase 1: Backend Integration (Low Effort)

Add Gemma 4 26B A4B as a backend model option. This requires:
- Adding the model to the backend model registry
- No frontend changes needed (existing SSE flow handles it)

### Phase 2: Web On-Device (Medium Effort)

Add optional on-device inference for the web app:

1. Create a `useOnDeviceModel` hook that manages model download, loading, and inference
2. Add a settings toggle for "On-Device Mode"
3. Use Transformers.js + WebGPU with Gemma 4 E2B ONNX
4. Run inference in a Web Worker
5. Stream tokens to the UI via the same rendering path as backend SSE
6. Fall back to backend when WebGPU unavailable

**Estimated model download**: ~3 GB (one-time, cached)
**Browser requirements**: WebGPU support (~83% of browsers)

### Phase 3: Mobile On-Device (Higher Effort)

Build a custom Capacitor plugin wrapping LiteRT-LM:

1. **Android plugin** (Kotlin): Wrap LiteRT-LM Engine API
2. **iOS plugin** (Swift/C++): Use C++ API or wait for Swift API
3. **Model download manager**: Download `.litertlm` model on first use
4. **Device capability detection**: Check RAM, GPU, storage before offering on-device
5. **Streaming bridge**: Use Capacitor's `notifyListeners` for token streaming
6. **Web fallback**: Plugin's `web.ts` falls through to Transformers.js or backend

---

## Implementation Roadmap

### Phase 1: Backend (1-2 days)
- [ ] Deploy Gemma 4 26B A4B on backend infrastructure
- [ ] Register model in `/api/v2/services/prompt` endpoint
- [ ] Test with existing frontend (no frontend changes needed)

### Phase 2: Web On-Device (1-2 weeks)
- [ ] Add `@huggingface/transformers` dependency
- [ ] Create Web Worker for inference (`src/workers/onDeviceInference.ts`)
- [ ] Build `useOnDeviceModel` hook with download/load/infer lifecycle
- [ ] Add "On-Device Mode" toggle in settings UI
- [ ] Integrate with `useConversationHistory` for streaming display
- [ ] Add WebGPU detection and graceful fallback
- [ ] Test across browsers (Chrome, Firefox, Safari, Edge)

### Phase 3: Mobile On-Device (1-4 weeks)
- [ ] **Try `@capgo/capacitor-llm` first** (1 week):
  - [ ] Install plugin, test with Gemma 4 E2B `.task`/`.litertlm` model
  - [ ] Verify streaming works on Android and iOS
  - [ ] If it works: integrate with Ditto chat flow, skip custom plugin
- [ ] **If custom plugin needed** (2-4 additional weeks):
  - [ ] Create `capacitor-litert-lm` plugin scaffold
  - [ ] Implement Android Kotlin plugin with LiteRT-LM
  - [ ] Implement iOS plugin (C++ bridge or MediaPipe fallback)
- [ ] Build model download manager with progress UI
- [ ] Add device capability detection (RAM, GPU, storage)
- [ ] Integrate with Ditto's existing streaming chat flow
- [ ] Test on target devices (various Android/iOS hardware)
- [ ] Handle edge cases: background/foreground, memory pressure, storage limits

---

## Key References

- [Gemma 4 Blog Post](https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/)
- [Gemma 4 on the Edge - Google Developers Blog](https://developers.googleblog.com/en/bring-state-of-the-art-agentic-skills-to-the-edge-with-gemma-4/)
- [Gemma 4 on Hugging Face](https://huggingface.co/blog/gemma4)
- [LiteRT-LM Overview](https://ai.google.dev/edge/litert-lm/overview)
- [LiteRT-LM GitHub](https://github.com/google-ai-edge/LiteRT-LM)
- [Gemma 4 WebGPU Demo](https://huggingface.co/spaces/webml-community/Gemma-4-WebGPU)
- [Transformers.js](https://huggingface.co/docs/transformers.js/en/index)
- [GGUF Models (ggml-org)](https://huggingface.co/collections/ggml-org/gemma-4)
- [GGUF Models (Unsloth)](https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF)
- [ONNX Models](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX)
- [Capacitor WebGPU Feature Request](https://github.com/ionic-team/capacitor/issues/8044)
- [@capgo/capacitor-llm Plugin](https://github.com/Cap-go/capacitor-llm)
- [Gemma 4 Model Card](https://ai.google.dev/gemma/docs/core/model_card_4)
- [Android AICore Developer Preview](https://android-developers.googleblog.com/2026/04/AI-Core-Developer-Preview.html)
- [Google AI Edge Gallery (App Store / Play Store)](https://ai.google.dev/edge)
- [Ollama Gemma 4](https://ollama.com/library/gemma4)
- [NVIDIA Gemma 4 NVFP4](https://huggingface.co/nvidia/Gemma-4-31B-IT-NVFP4)
- [Gemma 4 on Arm](https://newsroom.arm.com/blog/gemma-4-on-arm-optimized-on-device-ai)
