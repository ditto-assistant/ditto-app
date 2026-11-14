import { z } from "zod"

/**
 * GET /api/v5/week-chords?graph=<kgID>&tz=<IANA zone>
 *
 * The last seven local days of one graph: exact memory counts and dominant
 * subjects per day from the memory store, plus one model pass that labels
 * each day's tone and writes a short caption, citing the memories it read.
 * The music itself is computed in the client (components/week/weekMusic.ts).
 */
export const WeekToneSchema = z.enum(["calm", "tense", "joyful", "chaotic"])

export const WeekChordsMemorySchema = z.object({
  pairID: z.string().min(1),
  title: z.string(),
  snippet: z.string(),
  timestamp: z.string(),
})

export const WeekChordsDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memoryCount: z.number().int().nonnegative(),
  subjects: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string(),
        count: z.number().int().nonnegative(),
      })
    )
    .max(5),
  tone: WeekToneSchema.nullable(),
  caption: z.string().max(80).nullable(),
  /** The memories that made the chord: cited by the model, or sampled. */
  memories: z.array(WeekChordsMemorySchema).max(3),
})

export const WeekChordsResponseSchema = z.object({
  kgID: z.string(),
  timezone: z.string(),
  from: z.string(),
  to: z.string(),
  fetchedAt: z.string(),
  total: z.number().int().nonnegative(),
  weekTone: WeekToneSchema.nullable(),
  /** "model" when the tone pass ran; "counts" when it was unavailable. */
  toneSource: z.enum(["model", "counts"]),
  days: z.array(WeekChordsDaySchema).length(7),
})

export type WeekChordsResponse = z.infer<typeof WeekChordsResponseSchema>
export type WeekChordsDay = z.infer<typeof WeekChordsDaySchema>
export type WeekChordsMemory = z.infer<typeof WeekChordsMemorySchema>

export const weekChordsURL = (kgID: string, timeZone: string) => {
  const params = new URLSearchParams({ tz: timeZone })
  if (kgID) params.set("graph", kgID)
  return `/api/v5/week-chords?${params}`
}
