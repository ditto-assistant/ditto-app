import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// Response schema for the v2 presign endpoint
const PresignURLV2ResponseSchema = z.object({
  presignedURL: z.string(),
  expiration: z.string().transform((str) => new Date(str)),
})

/**
 * Presigns a URL using the v2 endpoint with filepath validation
 */
export function presignURLV2(filePath: string) {
  return fetchDittoAPIOrThrow(
    (userID) => `/api/v2/users/${userID}/presign-url`,
    PresignURLV2ResponseSchema,
    {
      method: "POST",
      body: { filePath },
    }
  )
}
