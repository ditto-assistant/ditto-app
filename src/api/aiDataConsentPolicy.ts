/**
 * Version shared by the user-facing consent flow and synthetic preview
 * fixtures. The backend's consent gate reads the same version
 * (pkg/services/consentgate AIConsentVersion); change both together.
 */
export const AI_DATA_CONSENT_VERSION = "2026-05-apple-ai-data-sharing"

// Everything below is pure: no fetch client, no Firebase, no query cache. The
// app records AI consent through src/api/aiDataConsent.ts; the separate auth
// site (apps/auth) records the same acknowledgement from its server
// (DITTO-2792). Both build it here so the two records cannot drift.

export const AI_DATA_CONSENT_PRIVACY_POLICY_URL = "https://heyditto.ai/privacy"
export const AI_DATA_CONSENT_ACKNOWLEDGEMENT_KEY_PREFIX =
  "ai-data-sharing-consent"

export type AIDataConsentSurface =
  | "post_tos"
  | "chat_send"
  | "voice_transcription"
  | "live_voice"
  | "read_aloud"

export interface AIDataConsentStatus {
  accepted: boolean
  version: string | null
  acceptedAt: string | null
}

/** The fields of a stored user acknowledgement this policy reads. */
export interface AIDataConsentAcknowledgement {
  acknowledgementKey: string
  metadata?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}

export function aiDataConsentAcknowledgementKey(
  version = AI_DATA_CONSENT_VERSION
): string {
  return `${AI_DATA_CONSENT_ACKNOWLEDGEMENT_KEY_PREFIX}:${version}`
}

/**
 * The metadata an AI-consent record carries about where it was given.
 *
 * This marketplace consent exists to satisfy app-store privacy review
 * requirements (Apple App Review and comparable Google Play disclosure
 * expectations). It is separate from per-model data retention
 * acknowledgements, which warn about provider storage or training policy after
 * the user has already allowed AI processing.
 */
export function aiDataConsentMetadata(
  surface: AIDataConsentSurface,
  passive: boolean
): Record<string, unknown> {
  return {
    surface,
    passive,
    copyVersion: AI_DATA_CONSENT_VERSION,
    requirement: "app_store_ai_data_sharing_consent",
  }
}

/** The body of `PUT /api/v5/user-acknowledgements` that records AI consent. */
export function aiDataConsentAcknowledgement(
  input: { version: string; metadata?: Record<string, unknown> },
  acceptedAt: string
): { acknowledgementKey: string; metadata: Record<string, unknown> } {
  return {
    acknowledgementKey: aiDataConsentAcknowledgementKey(input.version),
    metadata: {
      ...input.metadata,
      version: input.version,
      acceptedAt,
      privacyPolicyUrl: AI_DATA_CONSENT_PRIVACY_POLICY_URL,
    },
  }
}

function getMetadataString(
  metadata: Record<string, unknown> | undefined,
  key: string
): string | null {
  const value = metadata?.[key]
  return typeof value === "string" ? value : null
}

export function aiDataConsentStatusFromAcknowledgement(
  acknowledgement: AIDataConsentAcknowledgement | undefined | null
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
  acknowledgements: readonly AIDataConsentAcknowledgement[] | undefined | null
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
