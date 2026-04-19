import { z } from "zod"
import { LLMModelSchema } from "@/api/schemas/model"

const ModelFamilyV4Schema = z.object({
  name: z.string(),
  provider: z.string(),
  flavors: z.array(LLMModelSchema),
})

export const ModelsV4ResponseSchema = z.object({
  families: z.array(ModelFamilyV4Schema),
})
