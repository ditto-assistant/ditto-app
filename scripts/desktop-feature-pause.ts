/**
 * Checks and signs a feature pause file (desktop/featurePause.ts).
 *
 *   bun scripts/desktop-feature-pause.ts <feature> <minVersion> <days>
 *   bun scripts/desktop-feature-pause.ts --withdraw
 *
 * Reads the private key from FEATURE_PAUSE_PRIVATE_KEY (PKCS8 DER, base64) and
 * prints the file. FEATURE_PAUSE_CURRENT is the path of the file published
 * now, if there is one. A withdrawal is a newer file without pauses. It must live
 * at least as long as the pause it ends, so it always uses the maximum.
 */
import { createPrivateKey, createPublicKey, sign } from "node:crypto"
import { readFileSync } from "node:fs"
import {
  FEATURE_PAUSE_PUBLIC_KEY,
  MAX_CLOCK_SKEW_MS,
  parsePausePayload,
  PAUSABLE_FEATURES,
  PAUSE_PLATFORMS,
  SIGNATURE_CONTEXT,
  verifyPauseFile,
} from "../desktop/featurePause"

const DAY_MS = 24 * 60 * 60 * 1000

export function signPauseFile(options: {
  privateKey: string
  publicKey: string
  feature?: string
  minVersion?: string
  days: number
  /** The file published now, which this one must replace. */
  current?: string
  now?: number
}): string {
  const { feature, minVersion, days } = options
  const clock = options.now ?? Date.now()
  const published = verifyPauseFile(options.current, options.publicKey)
  // Computers ignore a file that is not newer than the last one they saw.
  const now = Math.max(clock, (published?.issuedAt ?? 0) + 1)
  if (now - clock > MAX_CLOCK_SKEW_MS)
    throw new Error("The published file is dated in the future.")
  if (
    feature !== undefined &&
    !(PAUSABLE_FEATURES as readonly string[]).includes(feature)
  )
    throw new Error(`Unknown feature. Use: ${PAUSABLE_FEATURES.join(", ")}`)
  if (!Number.isInteger(days) || days < 1 || days > 30)
    throw new Error("The end date must be 1 to 30 days away.")
  const payload = JSON.stringify({
    version: 1,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + days * DAY_MS).toISOString(),
    pauses: feature
      ? PAUSE_PLATFORMS.map((platform) => ({ feature, platform, minVersion }))
      : [],
  })
  if (!parsePausePayload(payload)) throw new Error("Not a valid pause.")
  const key = createPrivateKey({
    key: Buffer.from(options.privateKey, "base64"),
    format: "der",
    type: "pkcs8",
  })
  const signature = sign(
    null,
    Buffer.from(SIGNATURE_CONTEXT + payload, "utf8"),
    key
  ).toString("base64")
  const file = JSON.stringify({ payload, signature })
  // The app must accept it, so signing with another key fails here.
  if (!verifyPauseFile(file, options.publicKey))
    throw new Error("The app would not accept this signature.")
  return file
}

export function publicKeyOf(privateKey: string): string {
  return createPublicKey(
    createPrivateKey({
      key: Buffer.from(privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    })
  )
    .export({ format: "der", type: "spki" })
    .toString("base64")
}

if (import.meta.main) {
  const [first, second, third] = process.argv.slice(2)
  const withdraw = first === "--withdraw"
  console.log(
    signPauseFile({
      privateKey: process.env.FEATURE_PAUSE_PRIVATE_KEY ?? "",
      publicKey: FEATURE_PAUSE_PUBLIC_KEY,
      current: process.env.FEATURE_PAUSE_CURRENT
        ? readFileSync(process.env.FEATURE_PAUSE_CURRENT, "utf8")
        : undefined,
      ...(withdraw ? {} : { feature: first ?? "", minVersion: second }),
      days: withdraw ? 30 : Number(third),
    })
  )
}
