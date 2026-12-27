import { Directory, Filesystem } from "@capacitor/filesystem"
import { normalizeFilename } from "@/lib/artifactDownloads"
import { isNativeAndroidPlatform } from "@/lib/platform"
import { toast } from "@/lib/toast"

// A multiple of 3 bytes, so every base64 chunk decodes on its own and the
// bridge never carries a whole large file in one message.
const CHUNK_BYTES = 3 * 512 * 1024
const MAX_NAME_ATTEMPTS = 50

const base64Of = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"))
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(",") + 1))
    }
    reader.readAsDataURL(blob)
  })

const documentExists = async (path: string): Promise<boolean> => {
  try {
    await Filesystem.stat({ path, directory: Directory.Documents })
    return true
  } catch {
    return false
  }
}

const numbered = (name: string, n: number): string => {
  const dot = name.lastIndexOf(".")
  return dot > 0
    ? `${name.slice(0, dot)} (${n})${name.slice(dot)}`
    : `${name} (${n})`
}

/** `name`, or "name (1).ext" and so on, so a save never replaces a file. */
const freeDocumentName = async (name: string): Promise<string> => {
  if (!(await documentExists(name))) return name
  for (let n = 1; n < MAX_NAME_ATTEMPTS; n += 1) {
    if (!(await documentExists(numbered(name, n)))) return numbered(name, n)
  }
  return numbered(name, Date.now())
}

const writeDocument = async (blob: Blob, path: string): Promise<void> => {
  const directory = Directory.Documents
  try {
    await Filesystem.writeFile({
      path,
      directory,
      data: await base64Of(blob.slice(0, CHUNK_BYTES)),
      recursive: true,
    })
    for (let start = CHUNK_BYTES; start < blob.size; start += CHUNK_BYTES) {
      await Filesystem.appendFile({
        path,
        directory,
        data: await base64Of(blob.slice(start, start + CHUNK_BYTES)),
      })
    }
  } catch (error) {
    // Half a file must not look like a saved one.
    await Filesystem.deleteFile({ path, directory }).catch(() => undefined)
    throw error
  }
}

/** Saves to Android's shared Documents folder; resolves with the name used. */
const saveToDocuments = async (blob: Blob, filename: string) => {
  const path = await freeDocumentName(filename)
  try {
    await writeDocument(blob, path)
    return path
  } catch {
    // Android hides files this install did not create (another app's, or its
    // own from before a reinstall), so a taken name can look free and refuse
    // the write. Try once under a name nobody has.
    const unique = numbered(filename, Date.now())
    await writeDocument(blob, unique)
    return unique
  }
}

// One save at a time: two saves of the same name must not both find it free,
// or one would overwrite the other's file or clean it up.
let lastSave: Promise<unknown> = Promise.resolve()
const saveInTurn = (blob: Blob, filename: string): Promise<string> => {
  const save = lastSave.then(() => saveToDocuments(blob, filename))
  lastSave = save.catch(() => undefined)
  return save
}

// The name becomes a path on Android, so it may hold no separators. The
// extension is kept apart because a long name is cut short from its end.
const safeName = (filename: string): string => {
  const extension = /\.[a-z0-9]{1,10}$/i.exec(filename)?.[0] ?? ""
  const base = filename.slice(0, filename.length - extension.length)
  return (normalizeFilename(base, "") || "file") + extension
}

const cannotSave = () =>
  toast.error("Couldn't save the file", {
    description: "Open Ditto in a web browser to download it.",
  })

const errorName = (error: unknown) =>
  error instanceof Error || error instanceof DOMException ? error.name : ""

const share = async (file: File, retried = false): Promise<void> => {
  try {
    await navigator.share({ files: [file] })
  } catch (error) {
    // Closing the share sheet is a choice, not a failure.
    if (errorName(error) === "AbortError") return
    // The sheet only opens right after a tap. A file that took a while to
    // prepare has used that tap up, so ask for a new one.
    if (errorName(error) === "NotAllowedError" && !retried) {
      toast.info("Your file is ready", {
        duration: Infinity,
        action: { label: "Save", onClick: () => share(file, true) },
      })
      return
    }
    console.error("Failed to share file:", error)
    cannotSave()
  }
}

/**
 * Saves a file from the iOS or Android app, whose webviews ignore
 * `<a download>` on a blob URL: the share sheet (Save to Files, AirDrop, …)
 * where the webview has one, and Documents on Android, whose webview has
 * none. Never rejects: a save that can't happen says so.
 */
export const saveBlobNatively = async (
  blob: Blob,
  filename: string
): Promise<void> => {
  const name = safeName(filename)
  const file = new File([blob], name, { type: blob.type })
  if (navigator.canShare?.({ files: [file] })) return share(file)
  if (!isNativeAndroidPlatform()) {
    cannotSave()
    return
  }
  try {
    const path = await saveInTurn(blob, name)
    toast.success("Saved to Documents", { description: path })
  } catch (error) {
    console.error("Failed to save file:", error)
    cannotSave()
  }
}
