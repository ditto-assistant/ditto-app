import { z } from "zod"

const VoiceSchema = z.object({
  name: z.string(),
  languageCodes: z.array(z.string()),
  ssmlGender: z.string(),
  naturalSampleRateHertz: z.number(),
})

export const VoicesResponseSchema = z.object({
  voices: z.array(VoiceSchema),
})

export type Voice = z.infer<typeof VoiceSchema>
