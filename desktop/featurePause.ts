import { createPublicKey, verify } from "node:crypto"

/**
 * Lets a signed file next to our Desktop releases pause one feature in
 * versions where it has a serious problem, until the person updates.
 *
 * It cannot do more than that: only features in PAUSABLE_FEATURES exist, and
 * none of them is the whole app. Anything unexpected (no connection, a missing,
 * unsigned, expired or older file) leaves Ditto working as normal.
 *
 * Off while FEATURE_PAUSE_PUBLIC_KEY is empty: no file is even requested.
 */
export const FEATURE_PAUSE_PUBLIC_KEY = ""

export const FEATURE_PAUSE_URL =
  "https://raw.githubusercontent.com/ditto-assistant/ditto-desktop-releases/main/feature-pause.json"

export const PAUSABLE_FEATURES = ["local-chat-cloud-engines"] as const
export type PausableFeature = (typeof PAUSABLE_FEATURES)[number]

/** Windows is not here: its beta has no working in-app update to offer yet. */
export const PAUSE_PLATFORMS = ["darwin-arm64"] as const

/** What the signature covers starts with this, so it fits no other file. */
export const SIGNATURE_CONTEXT = "ditto-desktop-feature-pause-v1\n"
export const MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000
export const MAX_FILE_CHARS = 16_384
// Well below MAX_FILE_CHARS, so that the saved copy fits as well.
const MAX_PAYLOAD_CHARS = 2560
const MAX_PAUSES = 8

export interface FeaturePause {
  feature: string
  platform: string
  /** The oldest version in which the feature is safe. */
  minVersion: string
}

export interface PauseFile {
  issuedAt: number
  expiresAt: number
  pauses: FeaturePause[]
}

type Version = [number, number, number]

function parseVersion(value: unknown): Version | null {
  const match =
    typeof value === "string" &&
    /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(value)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** Whether `a` is an older version than `b`. False if either is not one. */
export function isOlder(a: string, b: string): boolean {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return false
  for (let i = 0; i < 3; i++)
    if (left[i] !== right[i]) return left[i] < right[i]
  return false
}

function parseTime(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    return null
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString() === value
    ? time
    : null
}

/** The rules a file must meet, shared by the app and the signing script. */
export function parsePausePayload(payload: string): PauseFile | null {
  let data: unknown
  try {
    data = JSON.parse(payload)
  } catch {
    return null
  }
  if (!data || typeof data !== "object") return null
  const { version, issuedAt, expiresAt, pauses } = data as Record<
    string,
    unknown
  >
  const issued = parseTime(issuedAt)
  const expires = parseTime(expiresAt)
  if (
    version !== 1 ||
    issued === null ||
    expires === null ||
    expires <= issued ||
    expires - issued > MAX_LIFETIME_MS ||
    !Array.isArray(pauses) ||
    pauses.length > MAX_PAUSES
  )
    return null
  const parsed: FeaturePause[] = []
  for (const item of pauses) {
    if (!item || typeof item !== "object") return null
    const { feature, platform, minVersion } = item as Record<string, unknown>
    if (
      typeof feature !== "string" ||
      typeof platform !== "string" ||
      typeof minVersion !== "string" ||
      !parseVersion(minVersion)
    )
      return null
    parsed.push({ feature, platform, minVersion })
  }
  return { issuedAt: issued, expiresAt: expires, pauses: parsed }
}

/** The file's contents if our key signed it, otherwise null. */
export function verifyPauseFile(
  text: unknown,
  publicKey: string
): PauseFile | null {
  if (!publicKey || typeof text !== "string" || text.length > MAX_FILE_CHARS)
    return null
  try {
    const { payload, signature } = JSON.parse(text) as Record<string, unknown>
    if (
      typeof payload !== "string" ||
      payload.length > MAX_PAYLOAD_CHARS ||
      typeof signature !== "string" ||
      !/^[A-Za-z0-9+/]{86}==$/.test(signature)
    )
      return null
    const key = createPublicKey({
      key: Buffer.from(publicKey, "base64"),
      format: "der",
      type: "spki",
    })
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !verify(
        null,
        Buffer.from(SIGNATURE_CONTEXT + payload, "utf8"),
        key,
        Buffer.from(signature, "base64")
      )
    )
      return null
    return parsePausePayload(payload)
  } catch {
    return null
  }
}

export interface FeaturePauseOptions {
  publicKey: string
  /** For example "darwin-arm64". */
  platform: string
  currentVersion: string
  /** The published pause file, or null when there is none. */
  fetchFile: () => Promise<string | null>
  /** The newest version this computer could update to, or null if none. */
  latestVersion: () => Promise<string | null>
  /** The last accepted file, kept so it still applies offline. */
  readSaved: () => string | null
  writeSaved: (text: string) => void
  logError: (message: string, error?: unknown) => void
  now?: () => number
}

export interface FeaturePauses {
  isPaused: (feature: PausableFeature) => boolean
  paused: () => PausableFeature[]
  check: () => Promise<void>
}

export function createFeaturePauses(
  options: FeaturePauseOptions
): FeaturePauses {
  const { publicKey, platform, currentVersion } = options
  const now = options.now ?? Date.now
  const supported =
    Boolean(publicKey) &&
    (PAUSE_PLATFORMS as readonly string[]).includes(platform) &&
    parseVersion(currentVersion) !== null
  let file: PauseFile | null = null
  let text: string | null = null
  // False once a lookup shows that the update a pause asks for is not there.
  let updateExists = true
  let checking: Promise<void> | undefined

  if (supported) {
    try {
      // Verified again, so editing the saved copy gains nothing.
      text = options.readSaved()
      file = verifyPauseFile(text, publicKey)
      // Our own note next to the signed file. Editing it can only end a pause.
      updateExists = !file || JSON.parse(text as string).noUpdate !== true
    } catch (error) {
      options.logError("Could not read the saved feature pause", error)
    }
  }

  const inForce = (candidate: PauseFile) =>
    candidate.issuedAt <= now() + MAX_CLOCK_SKEW_MS &&
    now() < candidate.expiresAt

  const applying = (candidate: PauseFile) =>
    candidate.pauses.filter(
      (pause) =>
        pause.platform === platform &&
        (PAUSABLE_FEATURES as readonly string[]).includes(pause.feature) &&
        isOlder(currentVersion, pause.minVersion)
    )

  const reachable = (candidate: PauseFile, latest: string | null) =>
    applying(candidate).every(
      (pause) => latest !== null && !isOlder(latest, pause.minVersion)
    )

  const paused = (): PausableFeature[] =>
    file && updateExists && inForce(file)
      ? [
          ...new Set(
            applying(file).map((pause) => pause.feature as PausableFeature)
          ),
        ]
      : []

  const save = () => {
    const { payload, signature } = JSON.parse(text as string)
    options.writeSaved(
      JSON.stringify({ payload, signature, noUpdate: !updateExists })
    )
  }
  const accept = (next: PauseFile, nextText: string) => {
    file = next
    text = nextText
    updateExists = true
    save()
  }

  const runCheck = async () => {
    let found: PauseFile | null = null
    let foundText: string | null = null
    try {
      foundText = await options.fetchFile()
      found = verifyPauseFile(foundText, publicKey)
    } catch (error) {
      options.logError("Feature pause lookup failed", error)
    }
    // An older file is a replay: it could undo or bring back a pause.
    const next =
      found && (!file || found.issuedAt > file.issuedAt) ? found : null
    // Ending a pause must not depend on the release lookup or on this
    // computer's clock being right. The limit keeps a file dated far ahead from
    // blocking every later one.
    const endsPause =
      file !== null &&
      file.pauses.length > 0 &&
      next !== null &&
      next.issuedAt <= file.issuedAt + MAX_LIFETIME_MS
    if (next && next.pauses.length === 0 && (inForce(next) || endsPause))
      return accept(next, foundText!)

    const candidate = next && inForce(next) ? next : null
    if (candidate && applying(candidate).length === 0)
      return accept(candidate, foundText!)
    const current = file && inForce(file) && applying(file).length ? file : null
    if (!candidate && !current) return

    const latest = await options.latestVersion()
    // Never ask for a version that cannot be downloaded: such a file is not
    // kept either, so it cannot apply later while offline.
    if (candidate && reachable(candidate, latest))
      return accept(candidate, foundText!)
    if (current && updateExists !== reachable(current, latest)) {
      updateExists = !updateExists
      save()
    }
  }

  return {
    paused,
    isPaused: (feature) => paused().includes(feature),
    // One check at a time, so a slow one cannot undo a newer one.
    check() {
      if (!supported) return Promise.resolve()
      checking ??= runCheck()
        .catch((error) => options.logError("Feature pause check failed", error))
        .finally(() => {
          checking = undefined
        })
      return checking
    },
  }
}
