#!/usr/bin/env node
/**
 * Builds, hashes (streaming SHA-256), and validates `ditto-local-model-manifest-v1`
 * catalog files from local artifacts or Hippius Hub / HF mirror metadata.
 *
 * Usage:
 *   node scripts/local-models/publish-model-manifest.mjs \
 *     --input ./release-spec.json \
 *     --output ./catalog-v1.json \
 *     [--base-url https://releases.heyditto.ai/local-models]
 */
import crypto from "node:crypto"
import fs from "node:fs"
import fsp from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const {
  CATALOG_SCHEMA_VERSION,
  SCHEMA_VERSION,
  validateLocalModelManifest,
  validateModelCatalog,
} = require("../../desktop/runtime/src/local-model-manifest.cjs")

export async function hashFileStreaming(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256")
    let bytes = 0
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 })
    stream.on("data", (chunk) => {
      bytes += chunk.length
      hash.update(chunk)
    })
    stream.on("error", reject)
    stream.on("end", () =>
      resolve({ sha256: hash.digest("hex"), sizeBytes: bytes })
    )
  })
}

async function collectFilesRecursive(
  rootDir,
  currentDir = rootDir,
  visitedDirs = new Set()
) {
  const realCurrent = await fsp.realpath(currentDir)
  if (visitedDirs.has(realCurrent)) return []
  visitedDirs.add(realCurrent)

  const entries = await fsp.readdir(currentDir, { withFileTypes: true })
  const results = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue
    const abs = path.join(currentDir, entry.name)
    const st = await fsp.stat(abs)
    if (st.isDirectory()) {
      results.push(...(await collectFilesRecursive(rootDir, abs, visitedDirs)))
    } else if (st.isFile()) {
      const rel = path.relative(rootDir, abs).split(path.sep).join("/")
      results.push({ abs, rel })
    }
  }
  return results
}

export function joinDownloadUrl(baseUrl, relativePath) {
  if (!baseUrl) return undefined
  const encoded = relativePath
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")
  return `${baseUrl.replace(/\/+$/, "")}/${encoded}`
}

/**
 * Ensures Ditto Qwen3.5 MLX executor directories explicitly set
 * `"tool_parser_type": "qwen3_coder"` in `tokenizer_config.json` so
 * `mlx-lm` (0.32.2+) does not fall back to `json_tools` when `chat_template.jinja`
 * emits `<tool_call><function=` inline without a newline.
 */
export async function ensureTokenizerToolParser(
  artifactDir,
  { toolParserType = "qwen3_coder", write = true } = {}
) {
  const configPath = path.join(artifactDir, "tokenizer_config.json")
  if (!fs.existsSync(configPath)) return { checked: false, updated: false }
  const raw = JSON.parse(await fsp.readFile(configPath, "utf8"))
  if (raw.tool_parser_type === toolParserType) {
    return { checked: true, updated: false, tool_parser_type: toolParserType }
  }
  if (!write) {
    throw new Error(
      `tokenizer_config.json in "${artifactDir}" must set "tool_parser_type": "${toolParserType}" (found ${JSON.stringify(raw.tool_parser_type ?? null)}).`
    )
  }
  raw.tool_parser_type = toolParserType
  await fsp.writeFile(configPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8")
  return { checked: true, updated: true, tool_parser_type: toolParserType }
}

/**
 * Builds and validates one `ditto-local-model-manifest-v1` entry.
 * If `entry.artifact_file` is provided, computes its streaming SHA-256 and byte size.
 * If `entry.artifact_dir` is provided, validates/writes `"tool_parser_type": "qwen3_coder"`
 * for Qwen3.5 executor MLX artifacts, then hashes every file in the directory and emits
 * both `files[]` and a canonical manifest-level digest over sorted `relPath:sha256` pairs.
 */
export async function buildManifestEntry(
  entry,
  { baseUrl = "", cwd = process.cwd(), fixTokenizerConfig = true } = {}
) {
  const draft = { ...entry, schema_version: SCHEMA_VERSION }
  const effectiveBaseUrl = entry.download_base_url || baseUrl || ""
  const isQwenExecutor =
    (draft.role === "executor" || draft.role === "chat") &&
    (/qwen3/i.test(String(draft.model_id || "")) ||
      /qwen3/i.test(String(draft.base_model || "")) ||
      draft.runtime?.tool_call_parser === "qwen3_coder")

  if (isQwenExecutor) {
    draft.runtime = {
      ...(draft.runtime && typeof draft.runtime === "object"
        ? draft.runtime
        : {}),
      tool_call_parser: draft.runtime?.tool_call_parser || "qwen3_coder",
      tool_parser_type: draft.runtime?.tool_parser_type || "qwen3_coder",
    }
  }

  if (typeof entry.artifact_file === "string" && entry.artifact_file.trim()) {
    const abs = path.resolve(cwd, entry.artifact_file)
    const { sha256, sizeBytes } = await hashFileStreaming(abs)
    draft.sha256 = sha256
    draft.size_bytes = sizeBytes
    if (!draft.download_url && effectiveBaseUrl) {
      draft.download_url = joinDownloadUrl(effectiveBaseUrl, path.basename(abs))
    }
  } else if (
    typeof entry.artifact_dir === "string" &&
    entry.artifact_dir.trim()
  ) {
    const absDir = path.resolve(cwd, entry.artifact_dir)
    if (isQwenExecutor) {
      await ensureTokenizerToolParser(absDir, {
        toolParserType: draft.runtime?.tool_call_parser || "qwen3_coder",
        write: fixTokenizerConfig,
      })
    }
    const files = await collectFilesRecursive(absDir)
    if (files.length === 0) {
      throw new Error(`artifact_dir "${entry.artifact_dir}" contains no files.`)
    }
    const manifestFiles = []
    const canonicalHash = crypto.createHash("sha256")
    let totalBytes = 0
    for (const file of files) {
      const { sha256, sizeBytes } = await hashFileStreaming(file.abs)
      totalBytes += sizeBytes
      canonicalHash.update(`${file.rel}:${sha256}\n`)
      manifestFiles.push({
        path: file.rel,
        sha256,
        size_bytes: sizeBytes,
        ...(effectiveBaseUrl
          ? {
              url: joinDownloadUrl(
                effectiveBaseUrl,
                `${entry.revision}/${file.rel}`
              ),
            }
          : {}),
      })
    }
    draft.files = manifestFiles
    draft.sha256 = canonicalHash.digest("hex")
    draft.size_bytes = totalBytes
  }

  delete draft.artifact_file
  delete draft.artifact_dir
  delete draft.download_base_url

  return validateLocalModelManifest(draft)
}

export async function buildCatalogFromSpec(
  spec,
  { baseUrl = "", cwd = process.cwd() } = {}
) {
  if (!spec || typeof spec !== "object" || !Array.isArray(spec.models)) {
    throw new Error("Spec must be an object with a models array.")
  }
  const models = []
  for (const item of spec.models) {
    models.push(await buildManifestEntry(item, { baseUrl, cwd }))
  }
  return validateModelCatalog({
    schema_version: CATALOG_SCHEMA_VERSION,
    catalog_version:
      spec.catalog_version || new Date().toISOString().slice(0, 10),
    published_at: spec.published_at || new Date().toISOString(),
    models,
  })
}

export function getFlag(args, name) {
  const idx = args.indexOf(name)
  if (idx < 0) return undefined
  const value = args[idx + 1]
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error(`Flag ${name} requires a value.`)
  }
  return value
}

async function main() {
  const args = process.argv.slice(2)
  const inputPath = getFlag(args, "--input")
  const outputPath = getFlag(args, "--output")
  const baseUrl = getFlag(args, "--base-url") || ""
  const validateOnly = args.includes("--validate")

  if (!inputPath) {
    console.error(
      "Usage: publish-model-manifest.mjs --input <spec-or-catalog.json> [--output <catalog.json>] [--base-url <url>] [--validate]"
    )
    process.exit(1)
  }

  const resolvedInput = path.resolve(inputPath)
  const raw = JSON.parse(await fsp.readFile(resolvedInput, "utf8"))
  const catalog = validateOnly
    ? validateModelCatalog(raw)
    : await buildCatalogFromSpec(raw, {
        baseUrl,
        cwd: path.dirname(resolvedInput),
      })

  const serialized = `${JSON.stringify(catalog, null, 2)}\n`
  if (outputPath) {
    const resolvedOutput = path.resolve(outputPath)
    await fsp.mkdir(path.dirname(resolvedOutput), { recursive: true })
    await fsp.writeFile(resolvedOutput, serialized, "utf8")
    console.log(
      `Wrote validated catalog (${catalog.models.length} models) to ${resolvedOutput}`
    )
  } else {
    process.stdout.write(serialized)
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
