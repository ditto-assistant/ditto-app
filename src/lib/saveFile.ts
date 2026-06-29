import { isNativePlatform } from "@/lib/platform"

/**
 * Save a generated Blob to the device.
 *
 * The web/PWA path uses an anchor `download` click, which works in browsers but
 * silently fails inside the native iOS/Android Capacitor WebView (the WebView
 * has no file system surfaced to the user and ignores the `download`
 * attribute). On native we instead write the bytes to the app cache via
 * `@capacitor/filesystem` and hand the file URI to the system share sheet
 * (`@capacitor/share`), which lets the user save to Files / Photos / share it.
 *
 * Never throws — returns a result the caller can turn into a toast.
 */
export type SaveBlobResult = {
  ok: boolean
  /** True when the native share sheet was used (vs. a browser download). */
  shared: boolean
  /**
   * "unavailable" when running natively but the Filesystem/Share plugins are
   * not registered in the current app binary (it predates these plugins and
   * needs a rebuild). "error" for any other failure. Lets the caller show a
   * clearer "update the app" message instead of a generic failure.
   */
  reason?: "unavailable" | "error"
}

const downloadBlobInBrowser = (blob: Blob, filename: string) => {
  if (typeof document === "undefined" || typeof URL === "undefined") return
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error("read failed"))
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== "string") {
        reject(new Error("Unexpected FileReader result"))
        return
      }
      // result is a data URL: "data:<mime>;base64,<payload>" — strip the prefix.
      const commaIndex = result.indexOf(",")
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result)
    }
    reader.readAsDataURL(blob)
  })

export async function saveBlob(
  blob: Blob,
  filename: string
): Promise<SaveBlobResult> {
  if (!isNativePlatform()) {
    downloadBlobInBrowser(blob, filename)
    return { ok: true, shared: false }
  }

  try {
    const base64 = await blobToBase64(blob)
    const { Filesystem, Directory } = await import("@capacitor/filesystem")
    // writeFile returns the on-disk file:// URI directly — no separate getUri.
    const { uri } = await Filesystem.writeFile({
      path: filename,
      data: base64,
      directory: Directory.Cache,
    })
    const { Share } = await import("@capacitor/share")
    // Share a local file via `files` (file:// URIs), not `url` (which is for
    // web links — passing a file path there fails to attach the file on iOS).
    await Share.share({ title: filename, files: [uri] })
    return { ok: true, shared: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // A user dismissing the share sheet rejects with a benign "canceled"
    // error — treat that as success so we don't show a misleading toast.
    if (/cancel/i.test(message)) {
      return { ok: true, shared: true }
    }
    console.error("Failed to save file on native platform:", error)
    // Capacitor throws "not implemented" / "not available" only when the
    // plugin genuinely isn't in the running binary (an older build that
    // predates these plugins). Classify off the ACTUAL failure rather than an
    // up-front Capacitor.isPluginAvailable() probe, which returns false
    // negatives for SPM-registered plugins even on a correct, freshly-synced
    // build.
    const unavailable =
      /not implemented|unimplemented|not available|no such module|plugin is not/i.test(
        message
      )
    return {
      ok: false,
      shared: false,
      reason: unavailable ? "unavailable" : "error",
    }
  }
}
