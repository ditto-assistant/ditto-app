import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  SaveAcknowledgementResponseSchema,
  UserAcknowledgementsResponseSchema,
} from "./modelCuration"
import {
  aiDataConsentAcknowledgement,
  aiDataConsentStatusFromAcknowledgement,
  aiDataConsentStatusFromAcknowledgements,
} from "./aiDataConsentPolicy"

// The policy (keys, metadata, status rules) is pure and shared with the auth
// site; this module adds the app's fetch client (DITTO-2792).
export {
  AI_DATA_CONSENT_ACKNOWLEDGEMENT_KEY_PREFIX,
  AI_DATA_CONSENT_PRIVACY_POLICY_URL,
  AI_DATA_CONSENT_VERSION,
  aiDataConsentAcknowledgementKey,
  aiDataConsentMetadata,
  aiDataConsentStatusFromAcknowledgement,
  aiDataConsentStatusFromAcknowledgements,
  hasAcceptedCurrentAIDataConsent,
  type AIDataConsentSurface,
} from "./aiDataConsentPolicy"

export const AIDataConsentStatusSchema = z.object({
  accepted: z.boolean(),
  version: z.string().nullable(),
  acceptedAt: z.string().nullable(),
})

export type AIDataConsentStatus = z.infer<typeof AIDataConsentStatusSchema>

export type AcceptAIDataConsentInput = {
  version: string
  metadata?: Record<string, unknown>
}

export async function getAIDataConsentStatus(): Promise<AIDataConsentStatus> {
  const response = await fetchDittoAPIOrThrow(
    "/api/v5/user-acknowledgements",
    UserAcknowledgementsResponseSchema
  )
  return aiDataConsentStatusFromAcknowledgements(response.acknowledgements)
}

export async function acceptAIDataConsent(
  input: AcceptAIDataConsentInput
): Promise<AIDataConsentStatus> {
  const acknowledgement = await fetchDittoAPIOrThrow(
    "/api/v5/user-acknowledgements",
    SaveAcknowledgementResponseSchema,
    {
      method: "PUT",
      body: aiDataConsentAcknowledgement(input, new Date().toISOString()),
    }
  )

  return aiDataConsentStatusFromAcknowledgement(acknowledgement)
}
