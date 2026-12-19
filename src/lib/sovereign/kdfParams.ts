import { z } from "zod"

export const PassphraseKdfSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("argon2id"),
    t: z.number().int().positive(),
    m: z.number().int().positive(),
    p: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("pbkdf2-sha256"),
    iterations: z.number().int().positive(),
  }),
])
