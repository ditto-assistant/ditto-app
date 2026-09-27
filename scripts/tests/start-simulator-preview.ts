#!/usr/bin/env -S node --experimental-strip-types
import { writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"

import { createServer, preview } from "vite"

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
const server =
  mode === "development"
    ? await createServer({ mode: "simulator", server: serverOptions })
    : await preview({ preview: serverOptions })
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
