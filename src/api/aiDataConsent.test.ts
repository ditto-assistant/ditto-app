import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  acceptAIDataConsent,
  AI_DATA_CONSENT_PRIVACY_POLICY_URL,
  AI_DATA_CONSENT_VERSION,
  aiDataConsentAcknowledgementKey,
  getAIDataConsentStatus,
  hasAcceptedCurrentAIDataConsent,
} from "./aiDataConsent"
import {
  SaveAcknowledgementResponseSchema,
  UserAcknowledgementsResponseSchema,
} from "./modelCuration"

const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

describe("aiDataConsent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("recognizes accepted current-version consent", () => {
    expect(
      hasAcceptedCurrentAIDataConsent({
        accepted: true,
        version: AI_DATA_CONSENT_VERSION,
        acceptedAt: "2026-05-26T00:00:00Z",
      })
    ).toBe(true)
  })

  it("rejects missing, declined, or old-version consent", () => {
    expect(hasAcceptedCurrentAIDataConsent(undefined)).toBe(false)
    expect(
      hasAcceptedCurrentAIDataConsent({
        accepted: false,
        version: AI_DATA_CONSENT_VERSION,
        acceptedAt: null,
      })
    ).toBe(false)
    expect(
      hasAcceptedCurrentAIDataConsent({
        accepted: true,
        version: "older-version",
        acceptedAt: "2026-05-26T00:00:00Z",
      })
    ).toBe(false)
  })

  it("gets consent status from the authenticated user's v5 endpoint", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      acknowledgements: [],
    })

    const result = await getAIDataConsentStatus()

    expect(result).toEqual({ accepted: false, version: null, acceptedAt: null })
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [url, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/user-acknowledgements")
    expect(schema).toBe(UserAcknowledgementsResponseSchema)
  })

  it("stores accepted consent with version and metadata", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-05-26T00:00:00Z"))
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      acknowledgementKey: aiDataConsentAcknowledgementKey(
        AI_DATA_CONSENT_VERSION
      ),
      createdAt: "2026-05-26T00:00:00.000Z",
      updatedAt: "2026-05-26T00:00:01.000Z",
      metadata: {
        version: AI_DATA_CONSENT_VERSION,
        acceptedAt: "2026-05-25T00:00:00.000Z",
        surface: "chat_send",
      },
    })

    const result = await acceptAIDataConsent({
      version: AI_DATA_CONSENT_VERSION,
      metadata: { surface: "chat_send" },
    })

    expect(result).toEqual({
      accepted: true,
      version: AI_DATA_CONSENT_VERSION,
      acceptedAt: "2026-05-26T00:00:01.000Z",
    })
    const [url, schema, options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe("/api/v5/user-acknowledgements")
    expect(schema).toBe(SaveAcknowledgementResponseSchema)
    expect(options).toEqual({
      method: "PUT",
      body: {
        acknowledgementKey: aiDataConsentAcknowledgementKey(
          AI_DATA_CONSENT_VERSION
        ),
        metadata: {
          surface: "chat_send",
          version: AI_DATA_CONSENT_VERSION,
          acceptedAt: "2026-05-26T00:00:00.000Z",
          privacyPolicyUrl: AI_DATA_CONSENT_PRIVACY_POLICY_URL,
        },
      },
    })
  })
})
