import { z } from "zod"

export const VoiceSchema = z.object({
  name: z.string(),
  languageCodes: z.array(z.string()),
  ssmlGender: z.string(),
  naturalSampleRateHertz: z.number(),
})

export const VoicesResponseSchema = z.object({
  voices: z.array(VoiceSchema),
})

export type Voice = z.infer<typeof VoiceSchema>
export type VoicesResponse = z.infer<typeof VoicesResponseSchema>
