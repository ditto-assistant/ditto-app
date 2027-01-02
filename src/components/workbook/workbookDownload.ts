import { WORKBOOK_LIMITS } from "./workbookEngine"
import { WorkbookError } from "./workbookError"

/** Enforce the advertised cap even when a signed response has no size header. */
export async function readWorkbookResponse(
  response: Response,
  maxBytes = WORKBOOK_LIMITS.bytes
): Promise<ArrayBuffer> {
  const sizeLimit =
    maxBytes >= 1024 * 1024
      ? `${Number((maxBytes / (1024 * 1024)).toFixed(1))} MB`
      : `${maxBytes} ${maxBytes === 1 ? "byte" : "bytes"}`
  const declared = Number(response.headers.get("Content-Length"))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    throw new WorkbookError(`Choose a workbook under ${sizeLimit}.`)
  }
  const reader = response.body?.getReader()
  if (!reader) throw new WorkbookError("Could not download the workbook.")
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new WorkbookError(`Choose a workbook under ${sizeLimit}.`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes.buffer
}
