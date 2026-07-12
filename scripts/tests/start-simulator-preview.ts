#!/usr/bin/env bun
import { writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"

import { preview } from "vite"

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

const server = await preview({
  preview: {
    host,
    // Port 0 asks the OS for a free port and keeps the allocation race-free:
    // the process that selects the port is also the process that binds it.
    port: requestedPort,
    strictPort: requestedPort !== 0,
  },
})

const address = server.httpServer.address()
if (!address || typeof address === "string") {
  await server.close()
  throw new Error(`Unable to read simulator preview address: ${address}`)
}

const boundPort = (address as AddressInfo).port
const urlHost = host.includes(":") ? `[${host}]` : host
const simulatorUrl = `http://${urlHost}:${boundPort}/`

await writeFile(readyFile, `${simulatorUrl}\n`, "utf8")
console.log(`[simulator-scroll] preview ready at ${simulatorUrl}`)

let shuttingDown = false
const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true
  await server.close()
  process.exit(0)
}

process.once("SIGINT", () => void shutdown())
process.once("SIGTERM", () => void shutdown())
