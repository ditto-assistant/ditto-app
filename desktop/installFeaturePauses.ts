import { app, net } from "electron"
import { randomUUID } from "node:crypto"
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { BUNDLED_APP_ORIGIN } from "./bundledRenderer"
import {
  createFeaturePauses,
  FEATURE_PAUSE_PUBLIC_KEY,
  FEATURE_PAUSE_URL,
  MAX_FILE_CHARS,
  type FeaturePauses,
} from "./featurePause"
import { selectUpdateRelease } from "./updateRelease"

const LATEST =
  "https://api.github.com/repos/ditto-assistant/ditto-desktop-releases/releases/latest"
const FIRST_CHECK_MS = 30_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const MAX_SAVED_BYTES = 65_536

const request = (url: string) =>
  net.fetch(url, {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  })

/** The body, or an error as soon as it is larger than a pause file can be. */
async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ""
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks).toString("utf8")
    size += value.byteLength
    if (size > MAX_FILE_CHARS) {
      await reader.cancel().catch(() => {})
      throw new Error("The feature pause file is too large")
    }
    chunks.push(value)
  }
}

/** Runs only in the packaged, signed production builds that can update. */
export function installFeaturePauses(options: {
  releaseChannel: string
  appOrigin: string
  signedBuild: boolean
  logError: (message: string, error?: unknown) => void
  publicKey?: string
}): FeaturePauses | undefined {
  const publicKey = options.publicKey ?? FEATURE_PAUSE_PUBLIC_KEY
  if (
    !publicKey ||
    !app.isPackaged ||
    !options.signedBuild ||
    !["", "production"].includes(options.releaseChannel.trim().toLowerCase()) ||
    options.appOrigin !== BUNDLED_APP_ORIGIN
  )
    return

  const saved = join(app.getPath("userData"), "feature-pause.json")
  const pauses = createFeaturePauses({
    publicKey,
    platform: `${process.platform}-${process.arch}`,
    currentVersion: app.getVersion(),
    logError: options.logError,
    async fetchFile() {
      const response = await request(FEATURE_PAUSE_URL)
      if (response.status === 404) return null
      if (!response.ok) throw new Error("Feature pause lookup failed")
      return readLimited(response)
    },
    async latestVersion() {
      const response = await request(LATEST)
      if (response.status === 404) return null
      if (!response.ok) throw new Error("Release lookup failed")
      const release: unknown = await response.json()
      try {
        return (
          selectUpdateRelease(
            release,
            app.getVersion(),
            process.platform,
            process.arch
          )?.version ?? null
        )
      } catch {
        // A release this computer cannot install is no update for it.
        return null
      }
    },
    readSaved() {
      try {
        const stat = lstatSync(saved)
        if (!stat.isFile() || stat.size > MAX_SAVED_BYTES) return null
        return readFileSync(saved, "utf8")
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
        throw error
      }
    },
    writeSaved(text) {
      mkdirSync(dirname(saved), { recursive: true, mode: 0o700 })
      const temporary = `${saved}.${randomUUID()}.tmp`
      writeFileSync(temporary, text, { mode: 0o600, flag: "wx" })
      renameSync(temporary, saved)
    },
  })
  setTimeout(() => void pauses.check(), FIRST_CHECK_MS).unref()
  setInterval(() => void pauses.check(), CHECK_INTERVAL_MS).unref()
  return pauses
}
