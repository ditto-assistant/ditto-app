import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  buildCatalogFromSpec,
  buildManifestEntry,
  ensureTokenizerToolParser,
  getFlag,
  hashFileStreaming,
  joinDownloadUrl,
} from "./publish-model-manifest.mjs"

const VALID_REV = "a".repeat(40)

function makeBaseEntry(overrides = {}) {
  return {
    model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
    display_name: "Ditto 9B Executor (MLX 8-bit)",
    hf_repo: "ditto/qwen35-9b-codemode-executor-mlx-8bit",
    revision: VALID_REV,
    role: "executor",
    format: "mlx",
    quantization: "mlx-8bit",
    context_window: 131072,
    memory_mb_estimate: 10800,
    license: "Apache-2.0",
    runtime: {
      engines: ["vllm-mlx", "mlx_vlm.server", "mlx_lm.server"],
      supports_vision: true,
    },
    ...overrides,
  }
}

test("buildManifestEntry patches tokenizer_config.json with tool_parser_type qwen3_coder and hashes artifact_dir", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-pub-mlx-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const artifactDir = path.join(dir, "qwen35-9b-mlx")
  await fsp.mkdir(artifactDir, { recursive: true })
  await fsp.writeFile(
    path.join(artifactDir, "tokenizer_config.json"),
    JSON.stringify({ model_max_length: 131072 }, null, 2),
    "utf8"
  )
  await fsp.writeFile(
    path.join(artifactDir, "weights.safetensors"),
    Buffer.from("mock-8bit-weights-payload")
  )

  const entry = await buildManifestEntry(
    makeBaseEntry({ artifact_dir: "qwen35-9b-mlx" }),
    { cwd: dir, baseUrl: "https://releases.heyditto.ai/local-models/9b" }
  )

  // tokenizer_config.json must have been patched BEFORE hashing
  const patchedConfig = JSON.parse(
    await fsp.readFile(path.join(artifactDir, "tokenizer_config.json"), "utf8")
  )
  assert.equal(patchedConfig.tool_parser_type, "qwen3_coder")
  assert.equal(entry.runtime.tool_call_parser, "qwen3_coder")
  assert.equal(entry.runtime.tool_parser_type, "qwen3_coder")

  // Every file in the directory is hashed with streaming SHA-256 and matches disk
  assert.equal(entry.files.length, 2)
  const tokEntry = entry.files.find((f) => f.path === "tokenizer_config.json")
  assert.ok(tokEntry)
  const actualTok = await hashFileStreaming(
    path.join(artifactDir, "tokenizer_config.json")
  )
  assert.equal(tokEntry.sha256, actualTok.sha256)
  assert.equal(
    tokEntry.url,
    `https://releases.heyditto.ai/local-models/9b/${VALID_REV}/tokenizer_config.json`
  )
  assert.match(entry.sha256, /^[0-9a-f]{64}$/)
})

test("ensureTokenizerToolParser rejects missing tool_parser_type in check-only mode", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-pub-check-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  await fsp.writeFile(
    path.join(dir, "tokenizer_config.json"),
    JSON.stringify({ tokenizer_class: "Qwen2Tokenizer" }),
    "utf8"
  )
  await assert.rejects(
    () => ensureTokenizerToolParser(dir, { write: false }),
    /tool_parser_type/
  )
})

test("buildCatalogFromSpec hashes single-file GGUF artifact and rejects 4-bit quantization floor violations", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-pub-gguf-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const ggufPath = path.join(dir, "qwen35-2b-Q8_0.gguf")
  const payload = Buffer.from("GGUF-Q8_0-synthetic-artifact-data")
  await fsp.writeFile(ggufPath, payload)
  const expectedSha = crypto.createHash("sha256").update(payload).digest("hex")

  const catalog = await buildCatalogFromSpec(
    {
      catalog_version: "2026-12-30",
      models: [
        makeBaseEntry({
          model_id: "ditto/qwen35-2b-codemode-executor:v5.1-gguf-q8",
          format: "gguf",
          quantization: "Q8_0",
          artifact_file: "qwen35-2b-Q8_0.gguf",
          runtime: { engines: ["llama-server", "ollama"] },
        }),
      ],
    },
    { cwd: dir, baseUrl: "https://releases.heyditto.ai/local-models/gguf" }
  )

  assert.equal(catalog.schema_version, "ditto-local-model-catalog-v1")
  assert.equal(catalog.models.length, 1)
  assert.equal(catalog.models[0].sha256, expectedSha)
  assert.equal(
    catalog.models[0].download_url,
    "https://releases.heyditto.ai/local-models/gguf/qwen35-2b-Q8_0.gguf"
  )

  // 4-bit quantization must ALWAYS fail validation
  await assert.rejects(
    () =>
      buildCatalogFromSpec(
        {
          models: [
            makeBaseEntry({
              model_id: "ditto/qwen35-2b-codemode-executor:v5.1-bad-4bit",
              format: "gguf",
              quantization: "Q4_K_M",
              artifact_file: "qwen35-2b-Q8_0.gguf",
            }),
          ],
        },
        { cwd: dir }
      ),
    /quantization|4-bit/i
  )

  // Non-permissive license must fail validation
  await assert.rejects(
    () =>
      buildCatalogFromSpec(
        {
          models: [
            makeBaseEntry({
              license: "AGPL-3.0",
              artifact_file: "qwen35-2b-Q8_0.gguf",
              format: "gguf",
              quantization: "Q8_0",
            }),
          ],
        },
        { cwd: dir }
      ),
    /license/i
  )
})

test("buildManifestEntry follows symlinked artifact files and directories", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-pub-symlink-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const realDir = path.join(dir, "real-artifacts")
  const subDir = path.join(realDir, "shards")
  const artifactDir = path.join(dir, "linked-model")
  await fsp.mkdir(subDir, { recursive: true })
  await fsp.mkdir(artifactDir, { recursive: true })

  const realTok = path.join(realDir, "tokenizer_config.json")
  const realShard = path.join(subDir, "model-00001.safetensors")
  await fsp.writeFile(
    realTok,
    JSON.stringify({ tool_parser_type: "qwen3_coder" }),
    "utf8"
  )
  await fsp.writeFile(realShard, Buffer.from("symlinked-weights"))

  await fsp.symlink(realTok, path.join(artifactDir, "tokenizer_config.json"))
  await fsp.symlink(subDir, path.join(artifactDir, "shards"))

  const entry = await buildManifestEntry(
    makeBaseEntry({ artifact_dir: "linked-model" }),
    { cwd: dir }
  )
  const paths = entry.files.map((f) => f.path).sort()
  assert.deepEqual(paths, [
    "shards/model-00001.safetensors",
    "tokenizer_config.json",
  ])
})

test("joinDownloadUrl percent-encodes special characters in each path segment while preserving slashes", async (t) => {
  assert.equal(
    joinDownloadUrl("https://cdn.example/models/", "sub/model#v1?raw=1.gguf"),
    "https://cdn.example/models/sub/model%23v1%3Fraw%3D1.gguf"
  )

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-pub-urlenc-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const specialName = "model#v1?raw=1.gguf"
  await fsp.writeFile(path.join(dir, specialName), Buffer.from("GGUF-SPECIAL"))

  const entry = await buildManifestEntry(
    makeBaseEntry({
      format: "gguf",
      quantization: "Q8_0",
      artifact_file: specialName,
      runtime: { engines: ["llama-server"] },
    }),
    { cwd: dir, baseUrl: "https://cdn.example/models" }
  )
  assert.equal(
    entry.download_url,
    "https://cdn.example/models/model%23v1%3Fraw%3D1.gguf"
  )
})

test("getFlag rejects missing values or immediately following -- flags", () => {
  assert.equal(getFlag(["--input", "spec.json"], "--input"), "spec.json")
  assert.equal(getFlag(["--validate"], "--input"), undefined)
  assert.throws(() => getFlag(["--input"], "--input"), /requires a value/i)
  assert.throws(
    () => getFlag(["--input", "--validate"], "--input"),
    /requires a value/i
  )
  assert.throws(
    () =>
      getFlag(["--output", "--base-url", "https://cdn.example"], "--output"),
    /requires a value/i
  )
})
