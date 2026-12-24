#!/usr/bin/env -S node --experimental-strip-types
import { readFile, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"

import { resolve, sep } from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { createServer, type Plugin, preview } from "vite"

const host = process.env.SIMULATOR_HOST ?? "127.0.0.1"
const requestedPort = Number.parseInt(process.env.SIMULATOR_PORT ?? "0", 10)
const readyFile = process.env.SIMULATOR_READY_FILE

if (!readyFile) {
  throw new Error("SIMULATOR_READY_FILE is required")
}

if (
  !Number.isInteger(requestedPort) ||
  requestedPort < 0 ||
  requestedPort > 65_535
) {
  throw new Error(`Invalid SIMULATOR_PORT: ${process.env.SIMULATOR_PORT}`)
}

const serverOptions = {
  host,
  // Preview binds port 0; Vite dev selects an available port in its own
  // listener. Neither allocates a port and closes it before rebinding.
  port: requestedPort,
  strictPort: requestedPort !== 0,
}
const mode = process.env.SIMULATOR_BUILD_MODE ?? "production"
if (mode !== "production" && mode !== "development") {
  throw new Error(`Invalid SIMULATOR_BUILD_MODE: ${mode}`)
}
// Opt-in CDN-like compression for network benchmarks. A compressed-byte budget
// cannot be evaluated against Vite preview's default uncompressed asset serving.
const outDir = process.env.SIMULATOR_OUT_DIR ?? "build"
const assetRoot = resolve(outDir)
const compress = promisify(gzip)
const compressed = new Map<string, Promise<Buffer>>()
const gzipPlugin: Plugin = {
  name: "simulator-benchmark-gzip",
  configurePreviewServer(server) {
    if (process.env.SIMULATOR_GZIP !== "1") return
    server.middlewares.use((request, response, next) => {
      const encodings = (request.headers["accept-encoding"] ?? "")
        .split(",")
        .map((part) => {
          const [coding, ...parameters] = part.trim().toLowerCase().split(";")
          const quality = parameters.find((value) =>
            value.trim().startsWith("q=")
          )
          return {
            coding: coding.trim(),
            quality:
              quality === undefined ? 1 : Number(quality.trim().slice(2)),
          }
        })
      const gzip =
        encodings.find((value) => value.coding === "gzip") ??
        encodings.find((value) => value.coding === "*")
      if (
        request.method !== "GET" ||
        !gzip ||
        !(gzip.quality > 0 && gzip.quality <= 1)
      )
        return next()
      const pathname = new URL(request.url ?? "/", "http://simulator.local")
        .pathname
      if (!/\.(js|css)$/.test(pathname)) return next()
      const path = resolve(assetRoot, `.${pathname}`)
      if (!path.startsWith(assetRoot + sep)) return next()
      let body = compressed.get(path)
      if (!body) {
        body = readFile(path).then((bytes) => compress(bytes))
        compressed.set(path, body)
      }
      void body.then(
        (bytes) => {
          response.setHeader(
            "Content-Type",
            path.endsWith(".js")
              ? "text/javascript; charset=utf-8"
              : "text/css; charset=utf-8"
          )
          response.setHeader("Content-Encoding", "gzip")
          response.setHeader("Vary", "Accept-Encoding")
          response.setHeader("Content-Length", bytes.byteLength)
          response.end(bytes)
        },
        () => {
          compressed.delete(path)
          next()
        }
      )
    })
  },
}
const server =
  mode === "development"
    ? await createServer({ mode: "simulator", server: serverOptions })
    : await preview({
        preview: serverOptions,
        build: { outDir },
        plugins: [gzipPlugin],
      })
if ("listen" in server) await server.listen()

const address = server.httpServer?.address()
if (!address || typeof address === "string") {
  await server.close()
  throw new Error(`Unable to read simulator preview address: ${address}`)
}

const boundPort = (address as AddressInfo).port
const urlHost = host.includes(":") ? `[${host}]` : host
const simulatorUrl = `http://${urlHost}:${boundPort}/`

await writeFile(readyFile, `${simulatorUrl}\n`, "utf8")
console.log(`[simulator:${mode}] ready at ${simulatorUrl}`)

let shuttingDown = false
const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true
  await server.close()
  process.exit(0)
}

process.once("SIGINT", () => void shutdown())
process.once("SIGTERM", () => void shutdown())
