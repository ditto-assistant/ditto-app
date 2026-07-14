/// <reference lib="webworker" />
import { unzipSync } from "fflate"
import {
  uint8ToBase64,
  validateDocxArchive,
  validateDocxContainer,
} from "./docx"

self.onmessage = async (event: MessageEvent<{ file: File }>) => {
  try {
    const bytes = new Uint8Array(await event.data.file.arrayBuffer())
    validateDocxContainer(bytes)
    let entries: Record<string, Uint8Array>
    try {
      entries = unzipSync(bytes)
    } catch {
      throw new Error(
        "This Word file is malformed or uses an unsupported ZIP format."
      )
    }
    validateDocxArchive(bytes, entries)
    self.postMessage({ ok: true, contentBase64: uint8ToBase64(bytes) })
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : "Word validation failed.",
    })
  }
}
