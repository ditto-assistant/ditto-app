import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const AuthHandoffExchangeSchema = z.object({
  customToken: z.string(),
})

export async function exchangeAuthHandoff(code: string) {
  return fetchDittoAPIOrThrow(
    "/api/v4/auth/handoff/exchange",
    AuthHandoffExchangeSchema,
    {
      method: "POST",
      body: { code },
    }
  )
}
