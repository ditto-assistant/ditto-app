/** The 8-byte header of an empty WebAssembly module. */
const EMPTY_MODULE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
])

/**
 * Whether this page may compile WebAssembly. A Content-Security-Policy
 * without `'wasm-unsafe-eval'` (Ditto Desktop builds before v3.197) refuses
 * it, and onnxruntime-web cannot start, however often the user retries.
 */
export async function canCompileWebAssembly(): Promise<boolean> {
  if (typeof WebAssembly === "undefined") return false
  try {
    await WebAssembly.compile(EMPTY_MODULE)
    return true
  } catch {
    return false
  }
}
