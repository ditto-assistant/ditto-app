import { z } from "zod"
import {
  type Bytes,
  fromB64,
  fromHex,
  fromUtf8,
  utf8,
  zeroize,
} from "@heyditto/sovereign-memory/bytes"
import { aesGcmOpen, unwrapRoot } from "@heyditto/sovereign-memory/crypto"

const field = z
  .string()
  .max(128)
  .refine((v) => !v.includes("\0"))
export class OlderPassphraseError extends Error {}
const legacyRow = z
  .object({
    scope: field,
    name: field,
    tier: z.enum(["standard", "sealed"]),
    value: z.string().startsWith("dsv1.").max(65600),
  })
  .strict()
const archive = z
  .object({
    salt: z.string().length(24),
    params: z
      .object({
        t: z.number().int().min(1).max(3),
        m: z.number().int().min(8192).max(65536),
        p: z.number().int().min(1).max(2),
      })
      .strict(),
    wrap: z.string().length(120),
    items: z.array(z.unknown()).min(1).max(512),
  })
  .strict()

// Only accepts the old password locally. Transport is intentionally absent.
export async function importLegacy(
  data: unknown,
  password: string,
  target: {
    list: () => Promise<{ source?: string }[]>
    save: (
      name: string,
      value: string,
      id: undefined,
      source: string
    ) => Promise<string>
    reveal: (id: string) => Promise<string>
    confirmImport: (id: string, source: string, value: string) => Promise<void>
  },
  check: () => void
) {
  const { salt, params, wrap, items } = archive.parse(data)
  const wrapped = fromHex(wrap)
  const saltBytes = fromB64(salt)
  if (!password || saltBytes.length !== 16) throw new Error("Invalid import")
  const { argon2idAsync } = await import("@noble/hashes/argon2")
  check()
  const secret = utf8(password)
  let kek: Bytes | undefined
  let dek: Bytes | undefined
  try {
    const stretched = await argon2idAsync(secret, saltBytes, {
      ...params,
      dkLen: 32,
    })
    kek = new Uint8Array(stretched)
    zeroize(secret, stretched)
    check()
    try {
      dek = await unwrapRoot(kek, wrapped, utf8(""))
    } catch {
      throw new OlderPassphraseError()
    }
    let skipped = 0
    const seen = new Set((await target.list()).map((row) => row.source))
    for (const entry of items) {
      const parsed = legacyRow.safeParse(entry)
      if (!parsed.success) {
        skipped++
        continue
      }
      const row = parsed.data
      check()
      const source = JSON.stringify([row.scope, row.name])
      if (seen.has(source)) continue
      const label = (row.scope ? row.scope + " / " + row.name : row.name).trim()
      if (!label || label.length > 128) {
        skipped++
        continue
      }
      let raw: Bytes | undefined
      let value: string
      try {
        const blob = fromHex(row.value.slice(5))
        const aad = utf8(["dsv1", row.scope, row.name, row.tier, ""].join("\0"))
        raw = await aesGcmOpen(
          dek,
          blob.subarray(0, 12),
          blob.subarray(12),
          aad
        )
        value = fromUtf8(raw)
      } catch {
        skipped++
        continue
      } finally {
        zeroize(raw)
      }
      check()
      if (!value.length || value.length > 8192) {
        skipped++
        continue
      }
      const id = await target.save(label, value, undefined, "pending:" + source)
      if ((await target.reveal(id)) !== value)
        throw new Error("Import verification failed")
      check()
      await target.confirmImport(id, source, value)
      seen.add(source)
    }
    check()
    return skipped
  } finally {
    zeroize(secret, kek, dek)
  }
}
