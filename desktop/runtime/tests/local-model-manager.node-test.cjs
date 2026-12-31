"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { createServer } = require("node:http")
const { EventEmitter, once } = require("node:events")

const {
  SCHEMA_VERSION,
  CATALOG_SCHEMA_VERSION,
  validateLocalModelManifest,
  detectHardwareProfile,
  recommendModelsForHardware,
  buildDefaultCatalog,
} = require("../src/local-model-manifest.cjs")
const {
  LocalModelManager,
  computeFileSha256,
  sanitizeModelDirKey,
} = require("../src/local-model-manager.cjs")

const REV_1 = "1".repeat(40)
const REV_2 = "2".repeat(40)

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex")
}

test("manifest validator enforces 6-bit/8-bit floor, 40-hex revision, 64-hex sha256, and ignores unknown fields", () => {
  const valid = validateLocalModelManifest({
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
    hf_repo: "ditto/qwen35-9b-codemode-executor-mlx-8bit",
    revision: REV_1,
    role: "executor",
    format: "mlx",
    sha256: "a".repeat(64),
    quantization: "mlx-8bit",
    context_window: 131072,
    memory_mb_estimate: 10800,
    license: "Apache-2.0",
    runtime: {
      engines: ["vllm-mlx", "mlx_vlm.server", "mlx_lm.server"],
      tool_call_parser: "qwen3_coder",
    },
    future_unknown_field: { should_be_ignored: true },
  })
  assert.equal(valid.model_id, "ditto/qwen35-9b-codemode-executor:v6.5-fp8")
  assert.equal(valid.future_unknown_field, undefined)

  // Rejects 4-bit quantizations across MLX and GGUF naming schemes.
  for (const badQuant of ["mlx-4bit", "4bit", "Q4_K_M", "Q4_0", "iq4_xs", "int4", "fp4"]) {
    assert.throws(
      () =>
        validateLocalModelManifest({
          schema_version: SCHEMA_VERSION,
          model_id: "ditto/bad-4bit",
          hf_repo: "ditto/bad",
          revision: REV_1,
          role: "executor",
          format: "gguf",
          sha256: "b".repeat(64),
          quantization: badQuant,
          context_window: 32768,
          memory_mb_estimate: 1500,
          license: "Apache-2.0",
          runtime: { engines: ["llama-server"] },
        }),
      /4-bit|quantization/i,
      `must reject ${badQuant}`
    )
  }

  // Rejects short revision and non-hex sha256.
  assert.throws(
    () =>
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/bad-rev",
        hf_repo: "ditto/bad",
        revision: "v1.0.0",
        role: "executor",
        format: "mlx",
        sha256: "a".repeat(64),
        quantization: "mlx-8bit",
        context_window: 32768,
        memory_mb_estimate: 2000,
        license: "MIT",
        runtime: { engines: ["mlx_lm.server"] },
      }),
    /40-char/i
  )
  // Rejects non-loopback runtime.base_url.
  assert.throws(
    () =>
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/bad-url",
        hf_repo: "ditto/bad",
        revision: REV_1,
        role: "executor",
        format: "mlx",
        sha256: "a".repeat(64),
        quantization: "mlx-8bit",
        context_window: 32768,
        memory_mb_estimate: 2000,
        license: "MIT",
        runtime: { base_url: "https://remote.example.com/v1" },
      }),
    /loopback/i
  )

  // Over-ceiling catalog recommends null rather than an oversized model.
  const tinyHw = detectHardwareProfile({
    totalMemBytes: 8 * 1024 ** 3,
    platform: "darwin",
    arch: "arm64",
  })
  const giantOnly = {
    schema_version: CATALOG_SCHEMA_VERSION,
    catalog_version: "2026.12.30",
    models: [
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/giant-70b",
        hf_repo: "ditto/giant-70b",
        revision: REV_1,
        role: "executor",
        format: "mlx",
        sha256: "a".repeat(64),
        quantization: "mlx-8bit",
        context_window: 32768,
        memory_mb_estimate: 48000,
        license: "Apache-2.0",
      }),
    ],
  }
  assert.equal(recommendModelsForHardware(giantOnly, tinyHw).primaryExecutorId, null)

  // sanitizeModelDirKey is collision-free for distinct IDs like family/9b vs family_9b.
  assert.notEqual(
    sanitizeModelDirKey("family/9b"),
    sanitizeModelDirKey("family_9b")
  )
  assert.equal(sanitizeModelDirKey("family_9b"), "family_9b")
  assert.match(sanitizeModelDirKey("family/9b"), /^~[0-9a-f]{64}$/)
})

test("recommendModelsForHardware maps RAM & CPU architecture to 9B MLX 8-bit, 2B MLX 6-bit, or GGUF Q8_0/Q6_K", () => {
  const catalog = buildDefaultCatalog()

  const mac32Hw = detectHardwareProfile({
    totalMemBytes: 32 * 1024 ** 3,
    platform: "darwin",
    arch: "arm64",
  })
  const mac32 = recommendModelsForHardware(catalog, mac32Hw)
  assert.equal(mac32Hw.preferredFormat, "mlx")
  assert.match(mac32.primaryExecutorId, /9b/i)

  const mac16Hw = detectHardwareProfile({
    totalMemBytes: 16 * 1024 ** 3,
    platform: "darwin",
    arch: "arm64",
  })
  const mac16 = recommendModelsForHardware(catalog, mac16Hw)
  assert.equal(mac16Hw.preferredFormat, "mlx")
  assert.match(mac16.primaryExecutorId, /2b.*6bit/i)

  const win32Hw = detectHardwareProfile({
    totalMemBytes: 32 * 1024 ** 3,
    platform: "win32",
    arch: "x64",
  })
  const win32 = recommendModelsForHardware(catalog, win32Hw)
  assert.equal(win32Hw.preferredFormat, "gguf")
  assert.match(win32.primaryExecutorId, /9b.*gguf/i)

  const linux16Hw = detectHardwareProfile({
    totalMemBytes: 16 * 1024 ** 3,
    platform: "linux",
    arch: "x64",
  })
  const linux16 = recommendModelsForHardware(catalog, linux16Hw)
  assert.equal(linux16Hw.preferredFormat, "gguf")
  assert.match(linux16.primaryExecutorId, /2b.*gguf/i)

  // Default catalog must include 2B, 9B, DocPointer v3, Tools Head v2, and CPM v3.
  const ids = catalog.models.map((m) => m.model_id)
  assert.ok(ids.some((id) => id.includes("qwen35-2b-codemode-executor:v5.1")))
  assert.ok(ids.some((id) => id.includes("qwen35-9b-codemode-executor:v6.5-fp8")))
  assert.ok(ids.some((id) => id.includes("docpointer:v3")))
  assert.ok(ids.some((id) => id.includes("toolshead:v2")))
  assert.ok(ids.some((id) => id.includes("cpm-span:v3")))
})

test("LocalModelManager handles ETag conditional OTA updates, resumable Range downloads, SHA-256 verification, swap, rollback, and delete", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-model-mgr-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payloadV1 = Buffer.from("DITTO-MODEL-V1-".repeat(2048))
  const payloadV2 = Buffer.from("DITTO-MODEL-V2-".repeat(2048))
  const shaV1 = sha256Hex(payloadV1)
  const shaV2 = sha256Hex(payloadV2)

  let activeCatalogVersion = "v1"
  let catalogEtag = '"cat-v1"'
  let catalogRequests = 0
  let rangeHeadersSeen = []
  let corruptNextDownload = false

  const server = createServer((req, res) => {
    if (req.url === "/catalog.json") {
      catalogRequests += 1
      if (req.headers["if-none-match"] === catalogEtag) {
        res.writeHead(304, { ETag: catalogEtag }).end()
        return
      }
      const isV2 = activeCatalogVersion === "v2"
      const rev = isV2 ? REV_2 : REV_1
      const payload = isV2 ? payloadV2 : payloadV1
      const sha = isV2 ? shaV2 : shaV1
      const catalog = {
        schema_version: CATALOG_SCHEMA_VERSION,
        catalog_version: isV2 ? "2026-12-31" : "2026-12-30",
        models: [
          {
            schema_version: SCHEMA_VERSION,
            model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
            display_name: isV2 ? "Ditto 9B Executor v7.0" : "Ditto 9B Executor v6.5",
            hf_repo: "ditto/qwen35-9b-codemode-executor",
            revision: rev,
            role: "executor",
            format: "gguf",
            sha256: sha,
            size_bytes: payload.length,
            download_url: `http://127.0.0.1:${server.address().port}/artifacts/${rev}.gguf`,
            quantization: "Q8_0",
            context_window: 131072,
            memory_mb_estimate: 10500,
            license: "Apache-2.0",
            runtime: {
              engines: ["llama-server"],
              tool_call_parser: "qwen3_coder",
            },
          },
        ],
      }
      res.writeHead(200, {
        "content-type": "application/json",
        ETag: catalogEtag,
      })
      res.end(JSON.stringify(catalog))
      return
    }

    if (req.url?.startsWith("/artifacts/")) {
      const isV2 = req.url.includes(REV_2)
      let body = isV2 ? payloadV2 : payloadV1
      if (corruptNextDownload) {
        corruptNextDownload = false
        body = Buffer.from("CORRUPTED-BYTES")
      }
      const range = req.headers.range
      if (range) {
        rangeHeadersSeen.push(range)
        const match = /^bytes=(\d+)-$/.exec(range)
        const start = match ? Number(match[1]) : 0
        const slice = body.subarray(start)
        res.writeHead(206, {
          "content-type": "application/octet-stream",
          "content-length": String(slice.length),
          "content-range": `bytes ${start}-${body.length - 1}/${body.length}`,
        })
        res.end(slice)
        return
      }
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(body.length),
      })
      res.end(body)
      return
    }

    res.writeHead(404).end()
  })

  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const events = []
  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "local-models"),
    catalogUrl: `${baseUrl}/catalog.json`,
    allowLoopbackCatalog: true,
    hardwareOverride: {
      totalMemoryBytes: 32 * 1024 ** 3,
      platform: "darwin",
      arch: "arm64",
    },
    emit: (ev) => events.push(ev),
  })
  t.after(() => manager.close())

  // 1. Initial OTA catalog fetch + ETag 304 conditional check.
  const firstCheck = await manager.checkForUpdates()
  assert.equal(firstCheck.notModified, false)
  assert.equal(firstCheck.catalogVersion, "2026-12-30")

  const secondCheck = await manager.checkForUpdates()
  assert.equal(secondCheck.notModified, true)
  assert.equal(catalogRequests, 2)

  // 2. Pre-seed a partial `.part` file to verify resumable HTTP Range download.
  const modelId = "ditto/qwen35-9b-codemode-executor:v6.5-fp8"
  const safeKey = sanitizeModelDirKey(modelId)
  const stagingDir = path.join(dir, "local-models", safeKey, `.staging-${REV_1}`)
  await fsp.mkdir(stagingDir, { recursive: true })
  const partPath = path.join(stagingDir, "model.gguf.part")
  await fsp.writeFile(partPath, payloadV1.subarray(0, 1024))

  const installedV1 = await manager.downloadModel(modelId, { activate: true })
  assert.equal(installedV1.revision, REV_1)
  assert.equal(rangeHeadersSeen[0], "bytes=1024-")
  assert.equal(await computeFileSha256(installedV1.artifactPath), shaV1)
  assert.ok(events.some((e) => e.type === "download-progress"))
  assert.ok(events.some((e) => e.type === "installed" && e.revision === REV_1))

  // 3. Publish OTA update v1 -> v2; manager detects updateAvailable = true.
  activeCatalogVersion = "v2"
  catalogEtag = '"cat-v2"'
  const otaCheck = await manager.checkForUpdates()
  assert.equal(otaCheck.notModified, false)
  assert.equal(otaCheck.updates.length, 1)
  assert.equal(otaCheck.updates[0].currentRevision, REV_1)
  assert.equal(otaCheck.updates[0].latestRevision, REV_2)

  // 4. SHA-256 mismatch fails closed and leaves v1 active untouched.
  corruptNextDownload = true
  await assert.rejects(
    () => manager.downloadModel(modelId, { activate: true }),
    /SHA-256 verification failed/
  )
  const afterCorrupt = await manager.getActiveModel("executor")
  assert.equal(afterCorrupt.revision, REV_1)

  // 5. Clean download of v2 swaps active pointer atomically, and rollback returns to v1.
  const installedV2 = await manager.downloadModel(modelId, { activate: true })
  assert.equal(installedV2.revision, REV_2)
  assert.equal((await manager.getActiveModel("executor")).revision, REV_2)

  const statusWithRollback = await manager.getStatus()
  assert.equal(statusWithRollback.models[0].canRollback, true)
  assert.equal(statusWithRollback.models[0].updateAvailable, false)

  const rolled = await manager.rollbackModel(modelId)
  assert.equal(rolled.revision, REV_1)
  assert.equal((await manager.getActiveModel("executor")).revision, REV_1)

  // 6. Delete removes files from disk and clears active pointer.
  await manager.deleteModel(modelId)
  assert.equal(await manager.getActiveModel("executor"), null)
  assert.equal(fs.existsSync(installedV1.dir), false)
  assert.equal(fs.existsSync(installedV2.dir), false)
})

test("buildDefaultCatalog uses pending_catalog_sync (no fabricated digests) and downloadModel fails closed", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-default-cat-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const catalog = buildDefaultCatalog()
  for (const model of catalog.models) {
    assert.equal(model.sha256, "")
    assert.equal(model.publish_status, "pending_catalog_sync")
  }

  // Direct validateLocalModelManifest still strictly requires 64-hex sha256 by default.
  assert.throws(
    () =>
      validateLocalModelManifest({
        ...catalog.models[0],
        sha256: "",
      }),
    /Invalid sha256/i
  )

  let fetchCalled = false
  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async () => {
      fetchCalled = true
      throw new Error("should not fetch")
    },
  })
  t.after(() => manager.close())

  await assert.rejects(
    () => manager.downloadModel(catalog.models[0].model_id),
    /verified SHA-256 digest/i
  )
  assert.equal(fetchCalled, false)
})

test("recommendModelsForHardware rejects oversized exact match and falls back to fitting model", () => {
  const mac16 = detectHardwareProfile({
    totalMemBytes: 16 * 1024 ** 3,
    platform: "darwin",
    arch: "arm64",
  })
  const catalog = {
    schema_version: CATALOG_SCHEMA_VERSION,
    catalog_version: "2026.12.31",
    models: [
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: mac16.recommendedExecutorId,
        hf_repo: "ditto/oversized-exact",
        revision: REV_1,
        role: "executor",
        format: "mlx",
        sha256: "a".repeat(64),
        quantization: "mlx-6bit",
        context_window: 32768,
        memory_mb_estimate: 24000, // exceeds 16 GB ceiling (~4915 MiB)
        license: "Apache-2.0",
      }),
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/smaller-mlx-fit",
        hf_repo: "ditto/smaller-mlx-fit",
        revision: REV_1,
        role: "executor",
        format: "mlx",
        sha256: "b".repeat(64),
        quantization: "mlx-6bit",
        context_window: 32768,
        memory_mb_estimate: 1800,
        license: "Apache-2.0",
      }),
    ],
  }
  const rec = recommendModelsForHardware(catalog, mac16)
  assert.equal(rec.primaryExecutorId, "ditto/smaller-mlx-fit")
})

test("downloadModel rejects non-loopback HTTP download_url before calling fetchImpl and accepts loopback HTTP", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-url-guard-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let fetchCalls = 0
  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async () => {
      fetchCalls += 1
      throw new Error("fetch should not be called for insecure URL")
    },
  })
  t.after(() => manager.close())

  const insecureManifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/insecure-http",
    hf_repo: "ditto/insecure-http",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: "a".repeat(64),
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://downloads.example.com/model.gguf",
  }

  await assert.rejects(
    () => manager.downloadModel(insecureManifest),
    /https:\/\/|loopback/i
  )
  assert.equal(fetchCalls, 0)
})

test("downloadModel rejects concurrent duplicate calls even before staging dir creation finishes", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-conc-dl-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payload = Buffer.from("CONCURRENT-PAYLOAD")
  const sha = sha256Hex(payload)
  let releaseFetch
  const fetchGate = new Promise((resolve) => {
    releaseFetch = resolve
  })
  let fetchCount = 0

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async () => {
      fetchCount += 1
      await fetchGate
      return new Response(payload, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      })
    },
  })
  t.after(() => manager.close())

  const manifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/concurrent-test",
    hf_repo: "ditto/concurrent-test",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: sha,
    size_bytes: payload.length,
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://127.0.0.1:9999/model.gguf",
  }

  // Ensure _ensureLoaded() has run so both downloadModel calls race synchronously at reservation.
  await manager.getStatus()
  const first = manager.downloadModel(manifest)
  await assert.rejects(
    () => manager.downloadModel(manifest),
    /already in progress/i
  )
  releaseFetch()
  const installed = await first
  assert.equal(installed.revision, REV_1)
  assert.equal(fetchCount, 1)
})

test("deleteModel cancels and awaits an in-flight first-time download so it cannot promote or persist", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-del-race-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payload = Buffer.from("RACE-PAYLOAD-".repeat(256))
  const sha = sha256Hex(payload)
  let notifyStreamStarted = () => {}
  const streamStarted = new Promise((resolve) => {
    notifyStreamStarted = resolve
  })

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async (_url, init) => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(payload.subarray(0, 64))
          notifyStreamStarted()
          init.signal.addEventListener(
            "abort",
            () => {
              try {
                controller.error(new Error("aborted"))
              } catch {
                // ignore
              }
            },
            { once: true }
          )
        },
      })
      return new Response(body, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      })
    },
  })
  t.after(() => manager.close())

  const manifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/delete-race-model",
    hf_repo: "ditto/delete-race-model",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: sha,
    size_bytes: payload.length,
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://127.0.0.1:9999/race.gguf",
  }

  const dlErrorPromise = manager
    .downloadModel(manifest, { activate: true })
    .then(() => null, (err) => err)
  await streamStarted

  const deleteRes = await manager.deleteModel(manifest.model_id)
  assert.equal(deleteRes.deleted, true)
  const dlErr = await dlErrorPromise
  assert.ok(dlErr instanceof Error)
  assert.match(dlErr.message, /cancelled|aborted/i)

  assert.equal(await manager.getActiveModel("executor"), null)
  const safeDir = path.join(dir, "models", sanitizeModelDirKey(manifest.model_id))
  assert.equal(fs.existsSync(safeDir), false)
})

test("deleteModel(modelId, revision) skips missing prior revision directories when picking replacement activeRevision", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-del-rev-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payload1 = Buffer.from("REV1-DATA")
  const payload2 = Buffer.from("REV2-DATA")
  const sha1 = sha256Hex(payload1)
  const sha2 = sha256Hex(payload2)

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async (url) => {
      const buf = String(url).includes(REV_2) ? payload2 : payload1
      return new Response(buf, {
        status: 200,
        headers: { "content-length": String(buf.length) },
      })
    },
  })
  t.after(() => manager.close())

  const baseManifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/rev-fallback",
    hf_repo: "ditto/rev-fallback",
    role: "executor",
    format: "gguf",
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
  }

  const r1 = await manager.downloadModel({
    ...baseManifest,
    revision: REV_1,
    sha256: sha1,
    size_bytes: payload1.length,
    download_url: `http://127.0.0.1:9999/${REV_1}.gguf`,
  })
  await manager.downloadModel({
    ...baseManifest,
    revision: REV_2,
    sha256: sha2,
    size_bytes: payload2.length,
    download_url: `http://127.0.0.1:9999/${REV_2}.gguf`,
  })

  // Remove REV_1's directory from disk out-of-band so it is no longer usable.
  await fsp.rm(r1.dir, { recursive: true, force: true })

  // Deleting active REV_2 should not point activeRevision at missing REV_1; model record is removed.
  await manager.deleteModel(baseManifest.model_id, REV_2)
  assert.equal(await manager.getActiveModel("executor"), null)
  const status = await manager.getStatus()
  assert.equal(status.activeModelId, null)
  assert.equal(
    status.models.some((m) => m.manifest.model_id === baseManifest.model_id),
    false
  )
})

test("downloadModel aborts streaming immediately and deletes .part when response exceeds size limit", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-size-cap-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const chunk = Buffer.alloc(1024, 0x41)
  let chunksPulled = 0

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    maxArtifactBytes: 2048,
    fetchImpl: async () => {
      // Stream without Content-Length header to test runtime byte enforcement.
      const body = new ReadableStream({
        pull(controller) {
          chunksPulled += 1
          if (chunksPulled > 10) {
            controller.close()
            return
          }
          controller.enqueue(chunk)
        },
      })
      return new Response(body, { status: 200 })
    },
  })
  t.after(() => manager.close())

  const manifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/oversize-stream",
    hf_repo: "ditto/oversize-stream",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: "c".repeat(64),
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://127.0.0.1:9999/oversize.gguf",
  }

  await assert.rejects(
    () => manager.downloadModel(manifest),
    /exceeded maximum allowed size/i
  )
  const partPath = path.join(
    dir,
    "models",
    sanitizeModelDirKey(manifest.model_id),
    `.staging-${REV_1}`,
    "model.gguf.part"
  )
  assert.equal(fs.existsSync(partPath), false)
  assert.ok(chunksPulled <= 5, `expected early abort, pulled ${chunksPulled} chunks`)
})

test("downloadModel retains delayed write-stream errors after write() returns true and never promotes .part", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-write-err-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payload = Buffer.from("DELAYED-WRITE-ERROR-PAYLOAD")
  const sha = sha256Hex(payload)

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    fetchImpl: async () =>
      new Response(payload, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      }),
    createWriteStreamImpl: () => {
      const ws = new EventEmitter()
      ws.write = () => {
        setImmediate(() => ws.emit("error", new Error("ENOSPC: disk full")))
        return true
      }
      ws.end = (cb) => {
        setImmediate(() => {
          if (typeof cb === "function") cb()
          ws.emit("finish")
        })
      }
      ws.destroy = () => {}
      return ws
    },
  })
  t.after(() => manager.close())

  const manifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/delayed-write-error",
    hf_repo: "ditto/delayed-write-error",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: sha,
    size_bytes: payload.length,
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://127.0.0.1:9999/delayed.gguf",
  }

  await assert.rejects(
    () => manager.downloadModel(manifest, { activate: true }),
    /ENOSPC: disk full/
  )
  assert.equal(await manager.getActiveModel("executor"), null)
  const finalDir = path.join(
    dir,
    "models",
    sanitizeModelDirKey(manifest.model_id),
    REV_1
  )
  assert.equal(fs.existsSync(finalDir), false)
})

test("downloadModel releases in-flight slot if initial progress emit throws synchronously", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-emit-throw-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const payload = Buffer.from("RECOVERABLE-PAYLOAD")
  const sha = sha256Hex(payload)
  let shouldThrow = true

  const manager = new LocalModelManager({
    modelsRoot: path.join(dir, "models"),
    emit: (ev) => {
      if (shouldThrow && ev.type === "download-progress") {
        throw new Error("subscriber crashed")
      }
    },
    fetchImpl: async () =>
      new Response(payload, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      }),
  })
  t.after(() => manager.close())

  const manifest = {
    schema_version: SCHEMA_VERSION,
    model_id: "ditto/emit-throw-test",
    hf_repo: "ditto/emit-throw-test",
    revision: REV_1,
    role: "executor",
    format: "gguf",
    sha256: sha,
    size_bytes: payload.length,
    quantization: "Q8_0",
    context_window: 32768,
    memory_mb_estimate: 2000,
    license: "Apache-2.0",
    download_url: "http://127.0.0.1:9999/emit.gguf",
  }

  await assert.rejects(
    () => manager.downloadModel(manifest),
    /subscriber crashed/
  )
  // Slot must have been released so a retry succeeds cleanly instead of failing with "already in progress".
  shouldThrow = false
  const installed = await manager.downloadModel(manifest)
  assert.equal(installed.revision, REV_1)
})

test("recommendModelsForHardware prefers matching recommendedQuantization when exact executor ID is absent", () => {
  const lowRamLinux = detectHardwareProfile({
    totalMemBytes: 8 * 1024 ** 3,
    platform: "linux",
    arch: "x64",
  })
  assert.equal(lowRamLinux.recommendedQuantization, "Q6_K")

  const catalog = {
    schema_version: CATALOG_SCHEMA_VERSION,
    catalog_version: "2026.12.31",
    models: [
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/alt-2b-gguf-q8",
        hf_repo: "ditto/alt-2b-gguf-q8",
        revision: REV_1,
        role: "executor",
        format: "gguf",
        sha256: "a".repeat(64),
        quantization: "Q8_0",
        context_window: 32768,
        memory_mb_estimate: 2200,
        license: "Apache-2.0",
      }),
      validateLocalModelManifest({
        schema_version: SCHEMA_VERSION,
        model_id: "ditto/alt-2b-gguf-q6",
        hf_repo: "ditto/alt-2b-gguf-q6",
        revision: REV_1,
        role: "executor",
        format: "gguf",
        sha256: "b".repeat(64),
        quantization: "Q6_K",
        context_window: 32768,
        memory_mb_estimate: 1750,
        license: "Apache-2.0",
      }),
    ],
  }

  const rec = recommendModelsForHardware(catalog, lowRamLinux)
  assert.equal(rec.primaryExecutorId, "ditto/alt-2b-gguf-q6")
})
