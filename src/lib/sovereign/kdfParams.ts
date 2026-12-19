import { z } from "zod"

// Current kits use three passes. Bound work before running any supplied KDF.
export const MAX_ARGON2_PASSES = 6
export const PassphraseKdfSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("argon2id"),
    t: z.number().int().positive().max(MAX_ARGON2_PASSES),
    m: z.number().int().positive(),
    p: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("pbkdf2-sha256"),
    iterations: z.number().int().positive(),
  }),
])
