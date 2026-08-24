import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const OAuthAuthorizeResponseSchema = z.object({
  redirect_url: z.string(),
})

type OAuthAuthorizeResponse = z.infer<typeof OAuthAuthorizeResponseSchema>

type OAuthAuthorizeRequest = {
  authorization_duration_seconds: number
  client_id: string
  redirect_uri: string
  code_challenge: string
  code_challenge_method: string
  response_type: string
  scope?: string
  state: string
  /** OIDC nonce — bound to the auth code and echoed into the id_token. */
  nonce?: string
}

export function createOAuthAuthorize(
  req: OAuthAuthorizeRequest,
  /** Override API base URL (e.g. https://staging-api.heyditto.ai for staging consent) */
  apiBaseOverride?: string
): Promise<Result<OAuthAuthorizeResponse>> {
  const url = apiBaseOverride
    ? `${apiBaseOverride.replace(/\/+$/, "")}/api/v2/oauth/authorize`
    : "/api/v2/oauth/authorize"
  return fetchDittoAPI(url, OAuthAuthorizeResponseSchema, {
    method: "POST",
    body: req,
  })
}
