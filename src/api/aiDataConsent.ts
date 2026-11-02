import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  SaveAcknowledgementResponseSchema,
  UserAcknowledgement,
  UserAcknowledgementsResponseSchema,
} from "./modelCuration"

import { AI_DATA_CONSENT_VERSION } from "./aiDataConsentPolicy"
export { AI_DATA_CONSENT_VERSION } from "./aiDataConsentPolicy"
export const AI_DATA_CONSENT_PRIVACY_POLICY_URL = "https://heyditto.ai/privacy"
export const AI_DATA_CONSENT_ACKNOWLEDGEMENT_KEY_PREFIX =
  "ai-data-sharing-consent"

export const AIDataConsentStatusSchema = z.object({
  accepted: z.boolean(),
  version: z.string().nullable(),
  acceptedAt: z.string().nullable(),
})

export type AIDataConsentStatus = z.infer<typeof AIDataConsentStatusSchema>

export type AIDataConsentSurface =
  | "post_tos"
  | "chat_send"
  | "voice_transcription"
  | "live_voice"
  | "read_aloud"

export type AcceptAIDataConsentInput = {
  version: string
  metadata?: Record<string, unknown>
}

export function aiDataConsentAcknowledgementKey(
  version = AI_DATA_CONSENT_VERSION
): string {
  return `${AI_DATA_CONSENT_ACKNOWLEDGEMENT_KEY_PREFIX}:${version}`
}

function getMetadataString(
  metadata: Record<string, unknown> | undefined,
  key: string
): string | null {
  const value = metadata?.[key]
  return typeof value === "string" ? value : null
}

export function aiDataConsentStatusFromAcknowledgement(
  acknowledgement: UserAcknowledgement | undefined | null
): AIDataConsentStatus {
  if (
    acknowledgement?.acknowledgementKey !==
    aiDataConsentAcknowledgementKey(AI_DATA_CONSENT_VERSION)
  ) {
    return { accepted: false, version: null, acceptedAt: null }
  }

  return {
    accepted: true,
    version:
      getMetadataString(acknowledgement.metadata, "version") ??
      AI_DATA_CONSENT_VERSION,
    acceptedAt:
      acknowledgement.updatedAt ??
      acknowledgement.createdAt ??
      getMetadataString(acknowledgement.metadata, "acceptedAt"),
  }
}

export function aiDataConsentStatusFromAcknowledgements(
  acknowledgements: UserAcknowledgement[] | undefined | null
): AIDataConsentStatus {
  return aiDataConsentStatusFromAcknowledgement(
    acknowledgements?.find(
      (acknowledgement) =>
        acknowledgement.acknowledgementKey ===
        aiDataConsentAcknowledgementKey(AI_DATA_CONSENT_VERSION)
    )
  )
}

export function hasAcceptedCurrentAIDataConsent(
  status: AIDataConsentStatus | undefined | null
): boolean {
  return status?.accepted === true && status.version === AI_DATA_CONSENT_VERSION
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
  const acceptedAt = new Date().toISOString()
  const acknowledgement = await fetchDittoAPIOrThrow(
    "/api/v5/user-acknowledgements",
    SaveAcknowledgementResponseSchema,
    {
      method: "PUT",
      body: {
        acknowledgementKey: aiDataConsentAcknowledgementKey(input.version),
        metadata: {
          ...input.metadata,
          version: input.version,
          acceptedAt,
          privacyPolicyUrl: AI_DATA_CONSENT_PRIVACY_POLICY_URL,
        },
      },
    }
  )

  return aiDataConsentStatusFromAcknowledgement(acknowledgement)
}
