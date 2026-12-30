#!/usr/bin/env node
// Verifies a packaged Chrome extension ZIP contains zero remotely hosted
// JavaScript URLs or remote script loaders (Chrome Web Store MV3 / Blue Argon).
//
// Usage:
//   node scripts/release/check-chrome-extension-remote-code.mjs <path-to-zip>

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { inflateRawSync } from "node:zlib"
import { validateNoRemoteHostedCode } from "../build-ditto-companion-extension.mjs"

export function readZipEntries(zipBuffer) {
  let eocdOffset = -1
  const minOffset = Math.max(0, zipBuffer.length - 65557)
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive: End of Central Directory not found.")
  }

  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10)
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16)
  const entries = []
  let cursor = centralDirOffset

  for (let index = 0; index < entryCount; index += 1) {
    if (zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(
        `Invalid ZIP archive: bad central directory signature at offset ${cursor}.`
      )
    }
    const method = zipBuffer.readUInt16LE(cursor + 10)
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20)
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24)
    const nameLength = zipBuffer.readUInt16LE(cursor + 28)
    const extraLength = zipBuffer.readUInt16LE(cursor + 30)
    const commentLength = zipBuffer.readUInt16LE(cursor + 32)
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42)
    const name = zipBuffer.toString(
      "utf8",
      cursor + 46,
      cursor + 46 + nameLength
    )
    cursor += 46 + nameLength + extraLength + commentLength

    if (name.endsWith("/")) continue

    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(
        `Invalid ZIP archive: bad local file header for "${name}".`
      )
    }
    const localNameLength = zipBuffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLength = zipBuffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart =
      localHeaderOffset + 30 + localNameLength + localExtraLength
    const raw = zipBuffer.subarray(dataStart, dataStart + compressedSize)
    let data
    if (method === 0) {
      data = Buffer.from(raw)
    } else if (method === 8) {
      data = inflateRawSync(raw)
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${method} for "${name}".`
      )
    }
    if (data.length !== uncompressedSize) {
      throw new Error(
        `Corrupt ZIP entry "${name}": expected ${uncompressedSize} bytes, got ${data.length}.`
      )
    }
    entries.push({ name, data })
  }

  return entries
}

export function verifyExtensionZipNoRemoteCode(zipPath) {
  const entries = readZipEntries(readFileSync(zipPath))
  if (entries.length === 0) {
    throw new Error(`Extension ZIP archive is empty: ${zipPath}`)
  }
  validateNoRemoteHostedCode(entries)
  return { fileCount: entries.length }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isEntrypoint) {
  const zipArg = process.argv[2]
  if (!zipArg) {
    throw new Error(
      "Usage: node scripts/release/check-chrome-extension-remote-code.mjs <path-to-zip>"
    )
  }
  const zipPath = resolve(zipArg)
  const { fileCount } = verifyExtensionZipNoRemoteCode(zipPath)
  console.log(
    JSON.stringify({
      ok: true,
      zipPath,
      checkedFiles: fileCount,
      remoteHostedCodeViolations: 0,
    })
  )
}
