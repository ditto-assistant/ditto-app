"use strict"

const { assertLoopbackUrl } = require("./local-harness.cjs")
const { probeLoopbackRuntime } = require("./local-model-runtime.cjs")

const DEFAULT_TIMEOUT_MS = 10_000

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i]) || 0
    const y = Number(b[i]) || 0
    dot += x * y
    normA += x * x
    normB += y * y
  }
  if (normA <= 0 || normB <= 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

/**
 * Pluggable Phase 3 Companion Local Retrieval & Context-Packing Provider.
 *
 * Bridges to loopback MLX 8-bit companion services when installed & healthy:
 * - DocPointer v3 (`role: "doc_pointer"`): bi-encoder semantic retrieval over passages
 * - Tools Head v2 (`role: "tools_head"`): bi-encoder tool shortlist ranking
 * - CPM v3 (`role: "context_packet"`): span-based context-packet packing
 *
 * When companion models are not installed or not running, returns `{ used: false, fallback: "potion-base-8M" }`
 * so callers seamlessly fall back to the bundled in-browser `potion-base-8M` embedder.
 */
class LocalRetrievalProvider {
  constructor({ modelManager, fetchImpl = globalThis.fetch } = {}) {
    this.modelManager = modelManager || null
    this.fetchImpl = fetchImpl
  }

  async _resolveRoleEndpoint(role) {
    if (!this.modelManager || typeof this.modelManager.getActiveModel !== "function") {
      return null
    }
    const active = await this.modelManager.getActiveModel(role)
    if (!active?.manifest?.runtime?.base_url) return null
    const baseUrl = assertLoopbackUrl(
      active.manifest.runtime.base_url,
      `Local ${role} endpoint`
    )
    const probe = await probeLoopbackRuntime(baseUrl, this.fetchImpl, 1000)
    if (!probe.reachable) {
      return {
        installed: true,
        running: false,
        modelId: active.modelId,
        revision: active.revision,
        baseUrl,
        servedModel: active.manifest.runtime.served_model || active.modelId,
      }
    }
    return {
      installed: true,
      running: true,
      modelId: active.modelId,
      revision: active.revision,
      baseUrl,
      servedModel:
        active.manifest.runtime.served_model ||
        probe.models[0]?.id ||
        active.modelId,
    }
  }

  async status() {
    const [docPointer, toolsHead, cpm] = await Promise.all([
      this._resolveRoleEndpoint("doc_pointer").catch(() => null),
      this._resolveRoleEndpoint("tools_head").catch(() => null),
      this._resolveRoleEndpoint("context_packet").catch(() => null),
    ])
    return {
      fallbackEmbedder: "potion-base-8M",
      docPointer: docPointer || { installed: false, running: false },
      toolsHead: toolsHead || { installed: false, running: false },
      cpm: cpm || { installed: false, running: false },
    }
  }

  async _embedLoopback(endpoint, inputs) {
    const url = endpoint.baseUrl.endsWith("/v1")
      ? `${endpoint.baseUrl}/embeddings`
      : `${endpoint.baseUrl}/v1/embeddings`
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "manual",
      body: JSON.stringify({
        model: endpoint.servedModel,
        input: inputs,
      }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    })
    if (!res.ok) {
      throw new Error(`Local embeddings endpoint returned HTTP ${res.status}.`)
    }
    const payload = await res.json()
    const list = Array.isArray(payload?.data) ? payload.data : null
    if (!list || list.length !== inputs.length) {
      throw new Error(
        `Incomplete local embeddings response (expected ${inputs.length}, got ${list ? list.length : 0}).`
      )
    }
    const vectors = [...list]
      .sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0))
      .map((item) => item?.embedding)
    if (vectors.some((vec) => !Array.isArray(vec) || vec.length === 0)) {
      throw new Error("Invalid embedding vector in local embeddings response.")
    }
    return vectors
  }

  /**
   * Ranks candidate vault passages using local MLX 8-bit DocPointer v3 if active.
   */
  async rankPassages({ query, passages, limit = 5 } = {}) {
    if (!query || !Array.isArray(passages) || passages.length === 0) {
      return { used: false, provider: "potion-base-8M", passages: [] }
    }
    const endpoint = await this._resolveRoleEndpoint("doc_pointer")
    if (!endpoint?.running) {
      return {
        used: false,
        provider: "potion-base-8M",
        reason: endpoint?.installed
          ? "DocPointer v3 is installed but not running."
          : "DocPointer v3 is not installed.",
        passages: passages.slice(0, limit),
      }
    }
    try {
      const texts = passages.map((p) => (typeof p === "string" ? p : String(p?.text || "")))
      const embeddings = await this._embedLoopback(endpoint, [query, ...texts])
      const queryVec = embeddings[0]
      if (!Array.isArray(queryVec) || queryVec.length === 0) {
        throw new Error("Missing query embedding.")
      }
      const scored = passages.map((item, idx) => ({
        item,
        score: cosineSimilarity(queryVec, embeddings[idx + 1]),
      }))
      scored.sort((a, b) => b.score - a.score)
      return {
        used: true,
        provider: endpoint.modelId,
        passages: scored.slice(0, limit).map((s) => s.item),
      }
    } catch (error) {
      return {
        used: false,
        provider: "potion-base-8M",
        reason: String(error?.message || "DocPointer v3 failed."),
        passages: passages.slice(0, limit),
      }
    }
  }

  /**
   * Shortlists tools using local MLX 8-bit Tools Head v2 if active.
   */
  async shortlistTools({ query, tools, limit = 16 } = {}) {
    if (!query || !Array.isArray(tools) || tools.length <= limit) {
      return { used: false, provider: "full-catalog", tools: Array.isArray(tools) ? tools : [] }
    }
    const endpoint = await this._resolveRoleEndpoint("tools_head")
    if (!endpoint?.running) {
      return {
        used: false,
        provider: "lexical-fallback",
        tools: tools.slice(0, limit),
      }
    }
    try {
      const descriptions = tools.map((t) => `${t.name}: ${t.description || ""}`)
      const embeddings = await this._embedLoopback(endpoint, [query, ...descriptions])
      const queryVec = embeddings[0]
      if (!Array.isArray(queryVec) || queryVec.length === 0) {
        throw new Error("Missing query embedding.")
      }
      const scored = tools.map((tool, idx) => ({
        tool,
        score: cosineSimilarity(queryVec, embeddings[idx + 1]),
      }))
      scored.sort((a, b) => b.score - a.score)
      return {
        used: true,
        provider: endpoint.modelId,
        tools: scored.slice(0, limit).map((s) => s.tool),
      }
    } catch {
      return {
        used: false,
        provider: "lexical-fallback",
        tools: tools.slice(0, limit),
      }
    }
  }

  /**
   * Packs long recalled passages into a dense context packet using local MLX 8-bit CPM v3
   * if installed & running; otherwise returns the original passages unchanged.
   */
  async packContext({ query, passages, budgetTokens = 2048 } = {}) {
    if (!query || !Array.isArray(passages) || passages.length === 0) {
      return { used: false, provider: "passthrough", passages: [] }
    }
    const endpoint = await this._resolveRoleEndpoint("context_packet")
    if (!endpoint?.running) {
      return {
        used: false,
        provider: "passthrough",
        passages,
      }
    }
    try {
      const url = endpoint.baseUrl.endsWith("/v1")
        ? `${endpoint.baseUrl}/context-packet`
        : `${endpoint.baseUrl}/v1/context-packet`
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "manual",
        body: JSON.stringify({
          model: endpoint.servedModel,
          query,
          passages,
          budget_tokens: budgetTokens,
        }),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      })
      if (!res.ok) {
        throw new Error(`Local CPM endpoint returned HTTP ${res.status}.`)
      }
      const data = await res.json()
      const packed = Array.isArray(data?.passages)
        ? data.passages.filter((p) => typeof p === "string" && p.trim())
        : []
      if (!packed.length) {
        return { used: false, provider: "passthrough", passages }
      }
      return {
        used: true,
        provider: endpoint.modelId,
        passages: packed,
      }
    } catch {
      return {
        used: false,
        provider: "passthrough",
        passages,
      }
    }
  }
}

module.exports = {
  LocalRetrievalProvider,
  cosineSimilarity,
}
