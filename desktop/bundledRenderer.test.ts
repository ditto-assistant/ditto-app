import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  BUNDLED_APP_ORIGIN,
  BUNDLED_APP_SCHEME,
  BUNDLED_APP_SCHEME_PRIVILEGE,
  BUNDLED_APP_URL,
  createBundledRendererHandler,
  getDesktopURLOrigin,
  isBundledAppURL,
  resolveBundledRendererFilePath,
} from "./bundledRenderer"
import { getDesktopContentSecurityPolicy } from "./security"

describe("bundled desktop renderer protocol", () => {
  let root: string
  let outsideDir: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-bundled-renderer-"))
    outsideDir = mkdtempSync(join(tmpdir(), "ditto-bundled-outside-"))
    mkdirSync(join(root, "assets"), { recursive: true })
    mkdirSync(join(root, "wake-word"), { recursive: true })
    mkdirSync(join(root, "vad"), { recursive: true })

    writeFileSync(
      join(root, "index.html"),
      "<!doctype html><html><head><title>Ditto Bundled</title></head><body><div id='root'></div></body></html>"
    )
    writeFileSync(
      join(root, "assets", "app.js"),
      "export const ready = true;\n"
    )
    writeFileSync(
      join(root, "assets", "ort-wasm-simd-threaded.mjs"),
      "export default {};\n"
    )
    writeFileSync(
      join(root, "assets", "ort-wasm-simd-threaded.wasm"),
      Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    )
    writeFileSync(
      join(root, "wake-word", "capture-worklet.js"),
      "class WakeWordCapture extends AudioWorkletProcessor {}\n"
    )
    writeFileSync(
      join(root, "vad", "silero_vad_v5.onnx"),
      Buffer.from([0x08, 0x01, 0x12, 0x04])
    )
    writeFileSync(join(outsideDir, "secret.txt"), "top-secret-outside-bundle")
    symlinkSync(
      join(outsideDir, "secret.txt"),
      join(root, "assets", "escaped.txt")
    )
  })

  afterEach(() => {
    rmSync(root, { force: true, recursive: true })
    rmSync(outsideDir, { force: true, recursive: true })
  })

  it("declares the privileged ditto-desktop scheme without service workers", () => {
    expect(BUNDLED_APP_SCHEME).toBe("ditto-desktop")
    expect(BUNDLED_APP_ORIGIN).toBe("ditto-desktop://app")
    expect(BUNDLED_APP_URL).toBe("ditto-desktop://app/")
    expect(BUNDLED_APP_SCHEME_PRIVILEGE).toEqual({
      scheme: "ditto-desktop",
      privileges: {
        allowServiceWorkers: false,
        codeCache: true,
        corsEnabled: true,
        secure: true,
        standard: true,
        stream: true,
        supportFetchAPI: true,
      },
    })
  })

  it("matches only the exact ditto-desktop://app origin", () => {
    expect(isBundledAppURL(new URL("ditto-desktop://app/"))).toBe(true)
    expect(isBundledAppURL(new URL("ditto-desktop://app/chat/123"))).toBe(true)
    expect(isBundledAppURL(new URL("ditto-desktop://evil/"))).toBe(false)
    expect(isBundledAppURL(new URL("ditto-desktop://app:8080/"))).toBe(false)
    expect(isBundledAppURL(new URL("ditto-desktop://user@app/"))).toBe(false)
    expect(isBundledAppURL(new URL("https://assistant.heyditto.ai/"))).toBe(
      false
    )
    expect(getDesktopURLOrigin(new URL("ditto-desktop://app/chat"))).toBe(
      "ditto-desktop://app"
    )
    expect(getDesktopURLOrigin(new URL("ditto-desktop://evil/"))).toBe("null")
    expect(getDesktopURLOrigin(new URL("http://localhost:3000/chat"))).toBe(
      "http://localhost:3000"
    )
  })

  it("serves index.html with CSP and nosniff headers", async () => {
    const csp = getDesktopContentSecurityPolicy()
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: csp,
      rendererRoot: root,
    })

    const response = await handler(new Request("ditto-desktop://app/"))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8"
    )
    expect(response.headers.get("content-security-policy")).toBe(csp)
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.text()).toContain("Ditto Bundled")
  })

  it("serves static JS, AudioWorklet, WASM, and ONNX assets with exact MIME types", async () => {
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: getDesktopContentSecurityPolicy(),
      rendererRoot: root,
    })

    const js = await handler(new Request("ditto-desktop://app/assets/app.js"))
    expect(js.status).toBe(200)
    expect(js.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8"
    )
    expect(js.headers.get("content-security-policy")).toBeNull()
    expect(await js.text()).toContain("export const ready = true")

    const worklet = await handler(
      new Request("ditto-desktop://app/wake-word/capture-worklet.js")
    )
    expect(worklet.status).toBe(200)
    expect(worklet.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8"
    )

    const wasm = await handler(
      new Request("ditto-desktop://app/assets/ort-wasm-simd-threaded.wasm")
    )
    expect(wasm.status).toBe(200)
    expect(wasm.headers.get("content-type")).toBe("application/wasm")
    expect(Buffer.from(await wasm.arrayBuffer())).toEqual(
      Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    )

    const mjs = await handler(
      new Request("ditto-desktop://app/assets/ort-wasm-simd-threaded.mjs")
    )
    expect(mjs.status).toBe(200)
    expect(mjs.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8"
    )

    const onnx = await handler(
      new Request("ditto-desktop://app/vad/silero_vad_v5.onnx")
    )
    expect(onnx.status).toBe(200)
    expect(onnx.headers.get("content-type")).toBe("application/octet-stream")
  })

  it("falls back to index.html for SPA routes including routes with dots", async () => {
    const csp = getDesktopContentSecurityPolicy()
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: csp,
      rendererRoot: root,
    })

    for (const path of [
      "/chat/thread-123",
      "/settings/local-computer",
      "/talk/alice.smith",
      "/login",
    ]) {
      const response = await handler(
        new Request(`ditto-desktop://app${path}`, {
          headers: { Accept: "text/html,application/xhtml+xml" },
        })
      )
      expect(response.status, path).toBe(200)
      expect(response.headers.get("content-type"), path).toBe(
        "text/html; charset=utf-8"
      )
      expect(response.headers.get("content-security-policy"), path).toBe(csp)
      expect(await response.text(), path).toContain("Ditto Bundled")
    }
  })

  it("returns 404 instead of HTML for missing static assets and reserved paths", async () => {
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: getDesktopContentSecurityPolicy(),
      rendererRoot: root,
    })

    for (const path of [
      "/assets/missing.js",
      "/assets/missing.wasm",
      "/assets/missing.css",
      "/api/v5/unknown",
      "/__/auth/handler",
    ]) {
      const response = await handler(new Request(`ditto-desktop://app${path}`))
      expect(response.status, path).toBe(404)
      expect(response.headers.get("content-type"), path).toBe(
        "text/plain; charset=utf-8"
      )
    }
  })

  it("blocks path traversal, malformed encodings, and symlink escapes", async () => {
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: getDesktopContentSecurityPolicy(),
      rendererRoot: root,
    })

    for (const rawPath of [
      "/../secret.txt",
      "/assets/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "/\\secret.txt",
      "/%00index.html",
      "/%E0%A4%A",
      "/assets/escaped.txt",
    ]) {
      expect(resolveBundledRendererFilePath(root, rawPath), rawPath).toEqual({
        kind: "invalid",
      })
    }

    for (const rawUrl of [
      "ditto-desktop://app/assets/escaped.txt",
      "ditto-desktop://app/%E0%A4%A",
    ]) {
      const response = await handler(new Request(rawUrl))
      expect(response.status, rawUrl).toBe(400)
      expect(await response.text()).not.toContain("top-secret")
    }

    // WHATWG URL clamps dot-segments at the origin root before reaching the
    // handler; verify neither traversal leaks outsideDir/secret.txt.
    for (const rawUrl of [
      "ditto-desktop://app/%2e%2e/secret.txt",
      "ditto-desktop://app/assets/%2e%2e/%2e%2e/secret.txt",
    ]) {
      const response = await handler(new Request(rawUrl))
      expect(response.status, rawUrl).toBe(404)
      expect(await response.text()).not.toContain("top-secret")
    }
  })

  it("rejects foreign hosts and non-GET/HEAD methods, and serves HEAD without body", async () => {
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: getDesktopContentSecurityPolicy(),
      rendererRoot: root,
    })

    const foreign = await handler(new Request("ditto-desktop://evil/"))
    expect(foreign.status).toBe(404)

    const post = await handler(
      new Request("ditto-desktop://app/", { method: "POST" })
    )
    expect(post.status).toBe(405)

    const head = await handler(
      new Request("ditto-desktop://app/", { method: "HEAD" })
    )
    expect(head.status).toBe(200)
    expect(head.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(Number(head.headers.get("content-length"))).toBeGreaterThan(0)
    expect(await head.text()).toBe("")
  })

  it("streams large startup bundles in bounded blocks and preserves the tail", async () => {
    const source = "a".repeat(2 * 1024 * 1024 + 17)
    writeFileSync(join(root, "assets", "app.js"), source)
    const handler = createBundledRendererHandler({ rendererRoot: root })
    const response = await handler(
      new Request("ditto-desktop://app/assets/app.js")
    )
    const reader = response.body!.getReader()
    let text = ""
    let count = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      expect(value.byteLength).toBeLessThanOrEqual(512 * 1024)
      text += new TextDecoder().decode(value)
      count++
    }
    expect(text).toBe(source)
    expect(count).toBeLessThanOrEqual(6)
  })

  it("logs stream read failures that occur after stat succeeds", async () => {
    const streamError = new Error("simulated disk read failure")
    const logError = vi.fn()
    const handler = createBundledRendererHandler({
      contentSecurityPolicy: getDesktopContentSecurityPolicy(),
      createFileStream: () =>
        new Readable({
          read() {
            this.destroy(streamError)
          },
        }),
      logError,
      rendererRoot: root,
    })

    const response = await handler(
      new Request("ditto-desktop://app/assets/app.js")
    )
    await expect(response.text()).rejects.toThrow("simulated disk read failure")
    expect(logError).toHaveBeenCalledWith(
      "Failed to serve bundled renderer asset",
      streamError
    )
  })
})
