"use strict"

const os = require("node:os")

const SCHEMA_VERSION = "ditto-local-model-manifest-v1"
const CATALOG_SCHEMA_VERSION = "ditto-local-model-catalog-v1"

const DEFAULT_CATALOG_URL =
  "https://releases.heyditto.ai/local-models/catalog-v1.json"

const ALLOWED_ROLES = new Set([
  "executor",
  "chat",
  "context_packet",
  "reranker",
  "extractor",
  "tools_head",
  "doc_pointer",
])

const ALLOWED_FORMATS = new Set([
  "openai_compatible",
  "mlx",
  "gguf",
  "ollama",
  "onnx",
])

// Strict permissive SPDX allowlist matching sn118-local-model-product-bridge.md §4.
const ALLOWED_LICENSES = new Set([
  "Apache-2.0",
  "MIT",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "Unlicense",
  "CC0-1.0",
  "0BSD",
  "BSL-1.0",
  "Zlib",
])

// Empirical hard quantization floor: NEVER allow 4-bit (or lower) models.
// Only 6-bit, 8-bit, fp8, bf16, fp16, fp32 quantizations are permitted.
const FORBIDDEN_QUANTIZATION_RE =
  /(^|[-_./\s])(q?[1-5](bit|_[0ksm])?|int[1-5]|nf4|fp4|mxfp4|iq[1-4]|4[-_]?bit|5[-_]?bit|4\/6)($|[-_./\s])/i

const ALLOWED_QUANTIZATION_RE =
  /^(mlx-(6|8)bit|q6_k|q6_k_l|q6_k_m|q8_0|q8_k|fp8|bf16|fp16|fp32|int8|int6)$/i

const SAFE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/
const HF_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const HEX_40_RE = /^[0-9a-f]{40}$/
const HEX_64_RE = /^[0-9a-f]{64}$/
const SAFE_RELATIVE_FILE_RE = /^[A-Za-z0-9._/-]{1,240}$/
const SAFE_RUNTIME_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/
const SAFE_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

/** A URL that models or the catalog may be fetched from. */
function assertSafeModelUrl(raw, label) {
  const value = typeof raw === "string" ? raw.trim() : ""
  if (!value) throw new Error(`${label} must be a non-empty string.`)
  if (CONTROL_CHARS_RE.test(value)) {
    throw new Error(`${label} must not contain control characters.`)
  }
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${label} must be a valid URL.`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain credentials.`)
  }
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)
  if (parsed.protocol !== "https:" && !isLoopbackHttp) {
    throw new Error(
      `${label} must use https:// (or loopback http:// for local tests).`
    )
  }
  return parsed.toString()
}

/** A value that becomes an argument of the model server must not be an option. */
function assertSafeArgument(value, label) {
  if (
    typeof value !== "string" ||
    !value ||
    value.startsWith("-") ||
    CONTROL_CHARS_RE.test(value)
  ) {
    throw new Error(`Invalid ${label}.`)
  }
  return value
}

/** Optional trimmed string of `runtime`, checked when present. */
function readRuntimeString(runtime, key, isSafe) {
  const value = typeof runtime[key] === "string" ? runtime[key].trim() : ""
  if (!value) return {}
  if (!isSafe(value)) throw new Error(`Invalid runtime.${key}.`)
  return { [key]: value }
}

function assertQuantizationAllowed(quantization) {
  if (typeof quantization !== "string" || !quantization.trim()) {
    throw new Error("quantization must be a non-empty string.")
  }
  const q = quantization.trim()
  if (FORBIDDEN_QUANTIZATION_RE.test(q) || !ALLOWED_QUANTIZATION_RE.test(q)) {
    throw new Error(
      `Quantization "${q}" violates Ditto's quantization floor (6-bit or 8-bit minimum; 4-bit is forbidden).`
    )
  }
  return q
}

function validateArtifactFile(file, index) {
  if (!isPlainObject(file)) {
    throw new Error(`files[${index}] must be an object.`)
  }
  const relPath = typeof file.path === "string" ? file.path.trim() : ""
  if (
    !relPath ||
    relPath.startsWith("/") ||
    relPath.includes("..") ||
    relPath.includes("\\") ||
    !SAFE_RELATIVE_FILE_RE.test(relPath)
  ) {
    throw new Error(`files[${index}].path is invalid.`)
  }
  const sha256 = typeof file.sha256 === "string" ? file.sha256.trim() : ""
  if (!HEX_64_RE.test(sha256)) {
    throw new Error(`files[${index}].sha256 must be 64-char lowercase hex.`)
  }
  const sizeBytes = Number(file.size_bytes)
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error(`files[${index}].size_bytes must be a positive integer.`)
  }
  const url = typeof file.url === "string" ? file.url.trim() : ""
  if (url) assertSafeModelUrl(url, `files[${index}].url`)
  return {
    path: relPath,
    sha256,
    size_bytes: sizeBytes,
    ...(url ? { url } : {}),
  }
}

/**
 * Strictly validates a `ditto-local-model-manifest-v1` entry while ignoring
 * unknown properties for forward compatibility (matching sn118-local-model-product-bridge.md §2.1).
 */
function validateLocalModelManifest(raw, options = {}) {
  const allowPendingSha256 = Boolean(options?.allowPendingSha256)
  if (!isPlainObject(raw)) {
    throw new Error("Local model manifest must be a JSON object.")
  }
  if (raw.schema_version !== SCHEMA_VERSION) {
    throw new Error(
      `Unsupported manifest schema_version "${String(raw.schema_version)}"; expected "${SCHEMA_VERSION}".`
    )
  }
  const modelId = typeof raw.model_id === "string" ? raw.model_id.trim() : ""
  if (
    !modelId ||
    modelId.includes("..") ||
    modelId.includes("\\") ||
    /\s/.test(modelId) ||
    !SAFE_MODEL_ID_RE.test(modelId)
  ) {
    throw new Error(`Invalid model_id "${String(raw.model_id)}".`)
  }
  const hfRepo = typeof raw.hf_repo === "string" ? raw.hf_repo.trim() : ""
  if (!HF_REPO_RE.test(hfRepo) || hfRepo.includes("..")) {
    throw new Error(`Invalid hf_repo "${String(raw.hf_repo)}"; expected owner/name.`)
  }
  const revision = typeof raw.revision === "string" ? raw.revision.trim() : ""
  if (!HEX_40_RE.test(revision)) {
    throw new Error(
      `Invalid revision "${String(raw.revision)}"; expected 40-char lowercase hex SHA.`
    )
  }
  const role = typeof raw.role === "string" ? raw.role.trim() : ""
  if (!ALLOWED_ROLES.has(role)) {
    throw new Error(`Unsupported role "${String(raw.role)}".`)
  }
  const format = typeof raw.format === "string" ? raw.format.trim() : ""
  if (!ALLOWED_FORMATS.has(format)) {
    throw new Error(`Unsupported format "${String(raw.format)}".`)
  }
  const publishStatus =
    typeof raw.publish_status === "string" && raw.publish_status.trim()
      ? raw.publish_status.trim()
      : undefined
  if (
    publishStatus !== undefined &&
    publishStatus !== "published" &&
    publishStatus !== "pending_catalog_sync"
  ) {
    throw new Error(`Unsupported publish_status "${publishStatus}".`)
  }
  const sha256 = typeof raw.sha256 === "string" ? raw.sha256.trim() : ""
  const isPendingSync =
    allowPendingSha256 && publishStatus === "pending_catalog_sync" && sha256 === ""
  if (!isPendingSync && !HEX_64_RE.test(sha256)) {
    throw new Error(
      `Invalid sha256 "${String(raw.sha256)}"; expected 64-char lowercase hex.`
    )
  }
  const quantization = assertQuantizationAllowed(raw.quantization)
  const contextWindow = Number(raw.context_window)
  if (!Number.isInteger(contextWindow) || contextWindow <= 0 || contextWindow > 1_048_576) {
    throw new Error("context_window must be a positive integer <= 1048576.")
  }
  const memoryMbEstimate = Number(raw.memory_mb_estimate)
  if (!Number.isInteger(memoryMbEstimate) || memoryMbEstimate <= 0 || memoryMbEstimate > 524_288) {
    throw new Error("memory_mb_estimate must be a positive integer MiB value.")
  }
  const license = typeof raw.license === "string" ? raw.license.trim() : ""
  if (!ALLOWED_LICENSES.has(license)) {
    throw new Error(
      `License "${String(raw.license)}" is not in Ditto's permissive open-weight SPDX allowlist.`
    )
  }

  let runtime
  if (raw.runtime !== undefined) {
    if (!isPlainObject(raw.runtime)) {
      throw new Error("runtime must be an object when present.")
    }
    runtime = {}
    if (typeof raw.runtime.base_url === "string" && raw.runtime.base_url.trim()) {
      const parsedBase = new URL(raw.runtime.base_url.trim())
      const host = parsedBase.hostname.toLowerCase()
      const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]"
      if (
        parsedBase.protocol !== "http:" ||
        !isLoopback ||
        parsedBase.username ||
        parsedBase.password ||
        parsedBase.search ||
        parsedBase.hash
      ) {
        throw new Error(
          `runtime.base_url must be a loopback http:// URL (got "${raw.runtime.base_url.trim()}").`
        )
      }
      runtime.base_url = raw.runtime.base_url.trim()
    }
    const isName = (value) => SAFE_RUNTIME_NAME_RE.test(value)
    Object.assign(
      runtime,
      readRuntimeString(raw.runtime, "served_model", (value) => SAFE_MODEL_ID_RE.test(value)),
      readRuntimeString(raw.runtime, "api_key_env", (value) => SAFE_ENV_NAME_RE.test(value)),
      readRuntimeString(
        raw.runtime,
        "artifact_path",
        (value) => !value.startsWith("-") && !CONTROL_CHARS_RE.test(value)
      ),
      // An engine this version does not know is kept and never launched, so a
      // newer catalog can name one without older apps refusing the catalog.
      readRuntimeString(raw.runtime, "engine", isName),
      readRuntimeString(raw.runtime, "tool_call_parser", isName),
      readRuntimeString(raw.runtime, "tool_parser_type", isName)
    )
    if (raw.runtime.timeout_ms !== undefined) {
      const timeoutMs = Number(raw.runtime.timeout_ms)
      if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
        throw new Error("runtime.timeout_ms must be a positive integer.")
      }
      runtime.timeout_ms = timeoutMs
    }
    if (Array.isArray(raw.runtime.engines)) {
      const engines = raw.runtime.engines
        .filter((e) => typeof e === "string" && e.trim())
        .map((e) => e.trim())
      if (!engines.every(isName)) throw new Error("Invalid runtime.engines.")
      if (engines.length > 0) {
        runtime.engines = [...new Set(engines)]
      }
    }
    if (typeof raw.runtime.supports_vision === "boolean") {
      runtime.supports_vision = raw.runtime.supports_vision
    }
  }

  let files
  if (raw.files !== undefined) {
    if (!Array.isArray(raw.files) || raw.files.length === 0) {
      throw new Error("files must be a non-empty array when present.")
    }
    files = raw.files.map((item, idx) => validateArtifactFile(item, idx))
  }

  let sn118Epoch
  if (raw.sn118_epoch !== undefined) {
    const epoch = Number(raw.sn118_epoch)
    if (!Number.isInteger(epoch) || epoch < 0) {
      throw new Error("sn118_epoch must be a non-negative integer.")
    }
    sn118Epoch = epoch
  }

  let weightsSha256
  if (raw.weights_sha256 !== undefined) {
    const w = typeof raw.weights_sha256 === "string" ? raw.weights_sha256.trim() : ""
    if (!HEX_64_RE.test(w)) {
      throw new Error("weights_sha256 must be 64-char lowercase hex.")
    }
    weightsSha256 = w
  }

  let budgetTokens
  if (raw.budget_tokens !== undefined) {
    const bt = Number(raw.budget_tokens)
    if (!Number.isInteger(bt) || bt <= 0) {
      throw new Error("budget_tokens must be a positive integer.")
    }
    budgetTokens = bt
  }

  return {
    schema_version: SCHEMA_VERSION,
    model_id: modelId,
    hf_repo: hfRepo,
    revision,
    role,
    format,
    sha256,
    ...(publishStatus ? { publish_status: publishStatus } : {}),
    quantization,
    context_window: contextWindow,
    memory_mb_estimate: memoryMbEstimate,
    license,
    ...(sn118Epoch !== undefined ? { sn118_epoch: sn118Epoch } : {}),
    ...(typeof raw.display_name === "string" && raw.display_name.trim()
      ? { display_name: raw.display_name.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.family === "string" && raw.family.trim()
      ? { family: raw.family.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.version === "string" && raw.version.trim()
      ? { version: raw.version.trim().slice(0, 64) }
      : {}),
    ...(typeof raw.base_model === "string" && raw.base_model.trim()
      ? { base_model: raw.base_model.trim().slice(0, 160) }
      : {}),
    ...(weightsSha256 ? { weights_sha256: weightsSha256 } : {}),
    ...(budgetTokens !== undefined ? { budget_tokens: budgetTokens } : {}),
    ...(typeof raw.size_bytes === "number" &&
    Number.isInteger(raw.size_bytes) &&
    raw.size_bytes > 0
      ? { size_bytes: raw.size_bytes }
      : {}),
    ...(typeof raw.download_url === "string" && raw.download_url.trim()
      ? { download_url: assertSafeModelUrl(raw.download_url, "download_url") }
      : {}),
    ...(runtime ? { runtime } : {}),
    ...(files ? { files } : {}),
  }
}

function validateModelCatalog(raw, options = {}) {
  if (!isPlainObject(raw)) {
    throw new Error("Model catalog must be a JSON object.")
  }
  if (raw.schema_version !== CATALOG_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported catalog schema_version "${String(raw.schema_version)}"; expected "${CATALOG_SCHEMA_VERSION}".`
    )
  }
  if (!Array.isArray(raw.models) || raw.models.length === 0) {
    throw new Error("Model catalog must contain a non-empty models array.")
  }
  const models = raw.models.map((entry) => validateLocalModelManifest(entry, options))
  const seen = new Set()
  for (const m of models) {
    const key = `${m.model_id}@${m.revision}`
    if (seen.has(key)) {
      throw new Error(`Duplicate model entry "${key}" in catalog.`)
    }
    seen.add(key)
  }
  return {
    schema_version: CATALOG_SCHEMA_VERSION,
    catalog_version:
      typeof raw.catalog_version === "string" && raw.catalog_version.trim()
        ? raw.catalog_version.trim()
        : "2026.12.30",
    published_at:
      typeof raw.published_at === "string" && raw.published_at.trim()
        ? raw.published_at.trim()
        : new Date().toISOString(),
    models,
  }
}

/**
 * Hardware-tier auto-recommendation matching empirical Apple Silicon MLX & GGUF envelopes.
 * - >= 32 GB Apple Silicon -> 9B MLX 8-bit (VLM) primary, 2B MLX 8-bit compact option
 * - 16 GB Apple Silicon -> 2B MLX 6-bit (or 8-bit)
 * - Non-Apple-Silicon -> GGUF Q8_0 / Q6_K
 */
function detectHardwareProfile({
  totalMemBytes = os.totalmem(),
  arch = process.arch,
  platform = process.platform,
} = {}) {
  const totalRamGb = Math.max(1, Math.round(totalMemBytes / (1024 ** 3)))
  const isAppleSilicon = platform === "darwin" && arch === "arm64"

  let tier = "entry"
  let preferredFormat = isAppleSilicon ? "mlx" : "gguf"
  let recommendedExecutorId = ""
  let recommendedQuantization = ""
  let companionMode = "bundled_potion"
  let rationale = ""

  if (isAppleSilicon && totalRamGb >= 32) {
    tier = "apple_silicon_high"
    preferredFormat = "mlx"
    recommendedExecutorId = "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit"
    recommendedQuantization = "mlx-8bit"
    companionMode = "local_mlx_8bit"
    rationale =
      "32 GB+ Apple Silicon unified memory supports the 9B 8-bit multimodal executor (~10.5 GB) alongside 8-bit MLX companion retrieval models."
  } else if (isAppleSilicon && totalRamGb >= 16) {
    tier = "apple_silicon_standard"
    preferredFormat = "mlx"
    recommendedExecutorId = "ditto/qwen35-2b-codemode-executor:v5.1-mlx-6bit"
    recommendedQuantization = "mlx-6bit"
    companionMode = "local_mlx_8bit"
    rationale =
      "16 GB Apple Silicon unified memory runs the 2B 6-bit/8-bit MLX executor with prefix caching while leaving headroom for macOS."
  } else if (isAppleSilicon) {
    tier = "apple_silicon_entry"
    preferredFormat = "mlx"
    recommendedExecutorId = "ditto/qwen35-2b-codemode-executor:v5.1-mlx-6bit"
    recommendedQuantization = "mlx-6bit"
    companionMode = "bundled_potion"
    rationale =
      "Entry Apple Silicon runs the 2B 6-bit MLX executor (~1.7 GB) with bundled local recall."
  } else if (totalRamGb >= 32) {
    tier = "cross_platform_high"
    preferredFormat = "gguf"
    recommendedExecutorId = "ditto/qwen35-9b-codemode-executor:v6.5-fp8-gguf-q8_0"
    recommendedQuantization = "Q8_0"
    companionMode = "bundled_potion"
    rationale =
      "32 GB+ non-Apple-Silicon hosts run the 9B Q8_0 GGUF executor via llama-server or Ollama."
  } else {
    tier = "cross_platform_standard"
    preferredFormat = "gguf"
    recommendedExecutorId =
      totalRamGb >= 16
        ? "ditto/qwen35-2b-codemode-executor:v5.1-gguf-q8_0"
        : "ditto/qwen35-2b-codemode-executor:v5.1-gguf-q6_k"
    recommendedQuantization = totalRamGb >= 16 ? "Q8_0" : "Q6_K"
    companionMode = "bundled_potion"
    rationale =
      "Non-Apple-Silicon hosts run the 2B GGUF executor (Q8_0 or Q6_K; never 4-bit) via llama-server or Ollama."
  }

  return {
    platform,
    arch,
    totalMemBytes,
    totalRamGb,
    isAppleSilicon,
    tier,
    preferredFormat,
    recommendedExecutorId,
    recommendedQuantization,
    companionMode,
    rationale,
  }
}

function recommendModelsForHardware(catalog, hardware = detectHardwareProfile()) {
  const models = Array.isArray(catalog?.models) ? catalog.models : []
  const executors = models.filter(
    (m) => m.role === "executor" || m.role === "chat"
  )
  const exact = executors.find((m) => m.model_id === hardware.recommendedExecutorId)
  const compatibleFormat = executors.filter((m) =>
    hardware.isAppleSilicon
      ? m.format === "mlx" || m.format === "openai_compatible"
      : m.format === "gguf" || m.format === "ollama"
  )
  const memoryCeilingMb = Math.max(
    2400,
    Math.floor(hardware.totalRamGb * 1024 * (hardware.totalRamGb >= 32 ? 0.4 : 0.3))
  )
  const fits = compatibleFormat
    .filter((m) => m.memory_mb_estimate <= memoryCeilingMb)
    .sort((a, b) => b.memory_mb_estimate - a.memory_mb_estimate)

  const eligibleExact =
    exact && exact.memory_mb_estimate <= memoryCeilingMb ? exact : null
  const preferredQuant = String(
    hardware.recommendedQuantization || ""
  ).toLowerCase()
  const quantMatches = preferredQuant
    ? fits.filter(
        (m) => String(m.quantization || "").toLowerCase() === preferredQuant
      )
    : []
  const primaryExecutor =
    eligibleExact || quantMatches[0] || fits[0] || null
  const companions =
    hardware.companionMode === "local_mlx_8bit"
      ? models.filter(
          (m) =>
            m.role === "doc_pointer" ||
            m.role === "tools_head" ||
            m.role === "context_packet"
        )
      : []

  return {
    hardware,
    primaryExecutorId: primaryExecutor?.model_id || null,
    companionModelIds: companions.map((m) => m.model_id),
  }
}

/**
 * Default bundled production catalog (`ditto-local-model-catalog-v1`) covering
 * 2B v5.1, 9B v6.5-fp8, and Phase 3 companion retrieval models (DocPointer v3,
 * Tools Head v2, CPM v3). Remote OTA catalog updates supersede revisions without
 * shipping a new Electron binary.
 */
function buildDefaultCatalog() {
  return validateModelCatalog(
    {
      schema_version: CATALOG_SCHEMA_VERSION,
      catalog_version: "2026.12.30",
      published_at: "2026-12-30T00:00:00Z",
      models: [
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
          family: "ditto/qwen35-9b-codemode-executor",
          version: "v6.5-fp8",
          display_name: "Ditto 9B Executor (MLX 8-bit VLM)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-9b-codemode-executor-v6.5-mlx-8bit",
          revision: "9b65f801a4c2e7d0b3f9a1c5e8d2b4f6a0c3e7d1",
          role: "executor",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-8bit",
          context_window: 131072,
          memory_mb_estimate: 10752,
          size_bytes: 11274289152,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-9B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-9b-codemode-executor-v6.5-mlx-8bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
            engine: "vllm-mlx",
            tool_call_parser: "qwen3_coder",
            supports_vision: true,
            timeout_ms: 120000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-gguf-q8_0",
          family: "ditto/qwen35-9b-codemode-executor",
          version: "v6.5-fp8",
          display_name: "Ditto 9B Executor (GGUF Q8_0)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-9b-codemode-executor-v6.5-gguf",
          revision: "9b65f802b5d3f8e1c4a0b2d6f9e3c5a7b1d4f8e2",
          role: "executor",
          format: "gguf",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "Q8_0",
          context_window: 131072,
          memory_mb_estimate: 10880,
          size_bytes: 11408506880,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-9B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-9b-codemode-executor-v6.5-q8_0.gguf",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
            engine: "llama-server",
            tool_call_parser: "qwen3_coder",
            supports_vision: false,
            timeout_ms: 120000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-2b-codemode-executor:v5.1-mlx-8bit",
          family: "ditto/qwen35-2b-codemode-executor",
          version: "v5.1",
          display_name: "Ditto 2B Executor (MLX 8-bit)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-2b-codemode-executor-v5.1-mlx-8bit",
          revision: "2b51a001c6e4f9a2d5b1c3e7a0f4d6b8c2e5a9f3",
          role: "executor",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-8bit",
          context_window: 131072,
          memory_mb_estimate: 2250,
          size_bytes: 2362232012,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-2B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-2b-codemode-executor-v5.1-mlx-8bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-2b-codemode-executor:v5.1",
            engine: "mlx_lm.server",
            tool_call_parser: "qwen3_coder",
            supports_vision: false,
            timeout_ms: 90000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-2b-codemode-executor:v5.1-mlx-6bit",
          family: "ditto/qwen35-2b-codemode-executor",
          version: "v5.1",
          display_name: "Ditto 2B Executor (MLX 6-bit)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-2b-codemode-executor-v5.1-mlx-6bit",
          revision: "2b51a002d7f5a0b3e6c2d4f8b1a5e7c9d3f6b0a4",
          role: "executor",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-6bit",
          context_window: 131072,
          memory_mb_estimate: 1740,
          size_bytes: 1825361100,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-2B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-2b-codemode-executor-v5.1-mlx-6bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-2b-codemode-executor:v5.1",
            engine: "mlx_lm.server",
            tool_call_parser: "qwen3_coder",
            supports_vision: false,
            timeout_ms: 90000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-2b-codemode-executor:v5.1-gguf-q8_0",
          family: "ditto/qwen35-2b-codemode-executor",
          version: "v5.1",
          display_name: "Ditto 2B Executor (GGUF Q8_0)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-2b-codemode-executor-v5.1-gguf",
          revision: "2b51a003e8a6b1c4f7d3e5a9c2b6f8d0e4a7c1b5",
          role: "executor",
          format: "gguf",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "Q8_0",
          context_window: 131072,
          memory_mb_estimate: 2300,
          size_bytes: 2415919104,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-2B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-2b-codemode-executor-v5.1-q8_0.gguf",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-2b-codemode-executor:v5.1",
            engine: "llama-server",
            tool_call_parser: "qwen3_coder",
            supports_vision: false,
            timeout_ms: 90000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-2b-codemode-executor:v5.1-gguf-q6_k",
          family: "ditto/qwen35-2b-codemode-executor",
          version: "v5.1",
          display_name: "Ditto 2B Executor (GGUF Q6_K)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-2b-codemode-executor-v5.1-gguf",
          revision: "2b51a004f9b7c2d5a8e4f6b0d3c7a9e1f5b8d2c6",
          role: "executor",
          format: "gguf",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "Q6_K",
          context_window: 131072,
          memory_mb_estimate: 1790,
          size_bytes: 1879048192,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-2B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-2b-codemode-executor-v5.1-q6_k.gguf",
          runtime: {
            base_url: "http://127.0.0.1:8781/v1",
            served_model: "ditto/qwen35-2b-codemode-executor:v5.1",
            engine: "llama-server",
            tool_call_parser: "qwen3_coder",
            supports_vision: false,
            timeout_ms: 90000,
          },
        },
        // Phase 3 Companion Retrieval Stack (MLX 8-bit; hard 8-bit floor)
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen3-emb-docpointer:v3-0.6b-distill",
          family: "ditto/qwen3-emb-docpointer",
          version: "v3-0.6b-distill",
          display_name: "DocPointer v3 (MLX 8-bit)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen3-emb-docpointer-v3-0.6b-distill-mlx-8bit",
          revision: "d0c30001a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
          role: "doc_pointer",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-8bit",
          context_window: 8192,
          memory_mb_estimate: 920,
          size_bytes: 681574400,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3-Embedding-0.6B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen3-emb-docpointer-v3-mlx-8bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8782/v1",
            served_model: "ditto/qwen3-emb-docpointer:v3-0.6b-distill",
            engine: "mlx_lm.server",
            timeout_ms: 15000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen3-emb-toolshead:v2-0.6b-merged",
          family: "ditto/qwen3-emb-toolshead",
          version: "v2-0.6b-merged",
          display_name: "Tools Head v2 (MLX 8-bit)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen3-emb-toolshead-v2-0.6b-merged-mlx-8bit",
          revision: "70012001b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7",
          role: "tools_head",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-8bit",
          context_window: 8192,
          memory_mb_estimate: 950,
          size_bytes: 713031680,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3-Embedding-0.6B",
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen3-emb-toolshead-v2-mlx-8bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8783/v1",
            served_model: "ditto/qwen3-emb-toolshead:v2-0.6b-merged",
            engine: "mlx_lm.server",
            timeout_ms: 15000,
          },
        },
        {
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/qwen35-cpm-span:v3-r32-warm",
          family: "ditto/qwen35-cpm-span",
          version: "v3-r32-warm",
          display_name: "CPM v3 Context Packer (MLX 8-bit)",
          sn118_epoch: 0,
          hf_repo: "heyditto/qwen35-cpm-span-v3-r32-warm-mlx-8bit",
          revision: "c9303201c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8",
          role: "context_packet",
          format: "mlx",
          sha256: "",
          publish_status: "pending_catalog_sync",
          quantization: "mlx-8bit",
          context_window: 16384,
          memory_mb_estimate: 1400,
          size_bytes: 838860800,
          license: "Apache-2.0",
          base_model: "Qwen/Qwen3.5-0.8B",
          budget_tokens: 2048,
          download_url:
            "https://releases.heyditto.ai/local-models/ditto-qwen35-cpm-span-v3-mlx-8bit.tar.gz",
          runtime: {
            base_url: "http://127.0.0.1:8784/v1",
            served_model: "ditto/qwen35-cpm-span:v3-r32-warm",
            engine: "mlx_lm.server",
            timeout_ms: 15000,
          },
        },
      ],
    },
    { allowPendingSha256: true }
  )
}

module.exports = {
  assertSafeArgument,
  assertSafeModelUrl,
  SCHEMA_VERSION,
  CATALOG_SCHEMA_VERSION,
  DEFAULT_CATALOG_URL,
  ALLOWED_ROLES,
  ALLOWED_FORMATS,
  ALLOWED_LICENSES,
  assertQuantizationAllowed,
  validateLocalModelManifest,
  validateModelCatalog,
  detectHardwareProfile,
  recommendModelsForHardware,
  buildDefaultCatalog,
}
