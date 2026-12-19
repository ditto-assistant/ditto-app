import { fetchDitto } from "@heyditto/console-core";

/**
 * The account Terms of Service, shared with the Ditto app.
 *
 * The backend serves the one canonical text and version
 * (`GET /api/v2/terms-of-service`) and records acceptance per account, so an
 * acceptance in either surface is recognised by the other. Mirrors
 * ditto-app `src/hooks/useTermsOfService.ts` and `src/api/aiDataConsent.ts`.
 */
export type TermsOfService = {
  id: number;
  content: string;
  version: string;
  published_at?: string;
};

export type TermsStatus = {
  has_accepted: boolean;
  tos_version?: string;
  accepted_at?: string;
};

export type UserAcknowledgement = {
  acknowledgementKey: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
};

/** ditto-app `AI_DATA_CONSENT_VERSION`: bump both together. */
export const AI_DATA_CONSENT_VERSION = "2026-05-apple-ai-data-sharing";
export const AI_DATA_CONSENT_KEY = `ai-data-sharing-consent:${AI_DATA_CONSENT_VERSION}`;
export const PRIVACY_POLICY_URL = "https://heyditto.ai/privacy";
export const TERMS_URL = "https://heyditto.ai/terms";

const users = (uid: string) => `/api/v2/users/${encodeURIComponent(uid)}`;

export const termsAPI = {
  current: () => fetchDitto<TermsOfService>("/api/v2/terms-of-service", { cache: "no-store" }),
  // Never from the HTTP cache: a stale "not accepted" would re-show the Terms.
  status: (uid: string) =>
    fetchDitto<TermsStatus>(`${users(uid)}/tos-status`, { cache: "no-store" }),
  /** Accepts the latest published version; the backend requires the age confirmation. */
  accept: (uid: string, tosID: number) =>
    fetchDitto<{ success: boolean }>("/api/v2/terms-of-service/accept", {
      method: "POST",
      body: { userID: uid, tosID, ageAcknowledged: true },
    }),
  /** The session account's acknowledgements (the route has no user in its path). */
  acknowledgements: async () =>
    (
      await fetchDitto<{ acknowledgements?: UserAcknowledgement[] }>(
        "/api/v5/user-acknowledgements",
        { cache: "no-store" },
      )
    ).acknowledgements ?? [],
  /** The AI processing consent, recorded exactly as the Ditto app records it after the Terms. */
  acceptAIDataConsent: () =>
    fetchDitto<UserAcknowledgement>("/api/v5/user-acknowledgements", {
      method: "PUT",
      body: {
        acknowledgementKey: AI_DATA_CONSENT_KEY,
        metadata: {
          surface: "post_tos",
          passive: true,
          copyVersion: AI_DATA_CONSENT_VERSION,
          version: AI_DATA_CONSENT_VERSION,
          acceptedAt: new Date().toISOString(),
          privacyPolicyUrl: PRIVACY_POLICY_URL,
        },
      },
    }),
};

/** ditto-app `hasAcceptedCurrentTOS`, without its device-local fallback. */
export function hasAcceptedCurrentTerms(status: TermsStatus | undefined, tos: TermsOfService) {
  return Boolean(status?.has_accepted && status.tos_version === tos.version);
}

export function hasAIDataConsent(acknowledgements: UserAcknowledgement[] | undefined) {
  return (acknowledgements ?? []).some((a) => a.acknowledgementKey === AI_DATA_CONSENT_KEY);
}
