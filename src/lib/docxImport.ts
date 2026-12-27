import { DOCX_WORKER_TIMEOUT_MS, DocxValidationError } from "./docxFile"

type WorkerResult =
  | { ok: true; contentBase64: string }
  | { ok: false; error: string }

/** Reads, validates, and encodes the package entirely off the UI thread. */
export function encodeValidatedDocxFileInWorker(
  file: File,
  signal?: AbortSignal
): Promise<string> {
  if (!file.name.toLowerCase().endsWith(".docx")) {
    return Promise.reject(
      new DocxValidationError("Choose a Word document ending in .docx.")
    )
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Word import was cancelled.", "AbortError"))
      return
    }
    const worker = new Worker(
      new URL("./docxImport.worker.ts", import.meta.url),
      {
        type: "module",
      }
    )
    let settled = false
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener("abort", abort)
      worker.terminate()
      callback()
    }
    const abort = () =>
      finish(() =>
        reject(new DOMException("Word import was cancelled.", "AbortError"))
      )
    const timeout = setTimeout(
      () =>
        finish(() =>
          reject(new DocxValidationError("Word document import timed out."))
        ),
      DOCX_WORKER_TIMEOUT_MS
    )
    worker.onmessage = (event: MessageEvent<WorkerResult>) => {
      const result = event.data
      finish(() => {
        if (result.ok) resolve(result.contentBase64)
        else reject(new DocxValidationError(result.error))
      })
    }
    worker.onerror = () =>
      finish(() =>
        reject(new DocxValidationError("Word document validation failed."))
      )
    signal?.addEventListener("abort", abort, { once: true })
    worker.postMessage({ file })
  })
}
