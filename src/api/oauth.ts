import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const OAuthAuthorizeResponseSchema = z.object({
  redirect_url: z.string(),
})

export type OAuthAuthorizeResponse = z.infer<
  typeof OAuthAuthorizeResponseSchema
>

export type OAuthAuthorizeRequest = {
  client_id: string
  redirect_uri: string
  code_challenge: string
  code_challenge_method: string
  response_type: string
  scope?: string
  state: string
}

export function createOAuthAuthorize(
  req: OAuthAuthorizeRequest
): Promise<Result<OAuthAuthorizeResponse>> {
  return fetchDittoAPI(
    "/api/v2/oauth/authorize",
    OAuthAuthorizeResponseSchema,
    {
      method: "POST",
      body: req,
    }
  )
}
