import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Imports (after mocks)
// ============================================================================

import { getUser, getUserForAuth, UserSchema } from "./getUser"
import type { User as FirebaseUser } from "firebase/auth"
import { APPEARANCE_THEME_VALUES } from "@/lib/appearance"

// ============================================================================
// Test Fixtures
// ============================================================================

function validUserData(overrides: Record<string, unknown> = {}) {
  return {
    balance: 100.5,
    email: "test@example.com",
    firstName: "Jane",
    lastName: "Doe",
    subscriptionStatus: "active",
    currentPeriodEnd: "2026-03-01T00:00:00Z",
    cancelAtPeriodEnd: false,
    trialEnd: "2026-02-01T00:00:00Z",
    planTier: 2,
    stripeCustomerID: "cus_abc123",
    preferences: {
      preferredModels: {
        mainModel: "gpt-4o",
        programmerModel: "claude-3.5-sonnet",
        imageModel: "dall-e-3",
        imageModelSize: "1024x1024",
      },
      theme: "dark",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: false,
      },
      enterKeyBehavior: "send",
    },
    ...overrides,
  }
}

function resolveUrlBuilder(
  mockFn: ReturnType<typeof vi.fn>,
  userId = "test-user-123"
): string {
  const urlBuilder = mockFn.mock.calls[0][0]
  expect(typeof urlBuilder).toBe("function")
  return urlBuilder(userId)
}

// ============================================================================
// Tests: UserSchema (full schema validation)
// ============================================================================

describe("UserSchema", () => {
  describe("valid data", () => {
    it("should parse a complete valid user object", () => {
      const data = validUserData()
      const result = UserSchema.parse(data)

      expect(result.balance).toBe(100.5)
      expect(result.email).toBe("test@example.com")
      expect(result.firstName).toBe("Jane")
      expect(result.lastName).toBe("Doe")
      expect(result.subscriptionStatus).toBe("active")
      expect(result.cancelAtPeriodEnd).toBe(false)
      expect(result.planTier).toBe(2)
      expect(result.stripeCustomerID).toBe("cus_abc123")
      expect(result.preferences.reasoningEffort).toBe("")
    })

    it("preserves explicit Auto reasoning and defaults missing reasoning to Auto", () => {
      for (const effort of [undefined, ""]) {
        const data = validUserData()
        expect(
          UserSchema.parse({
            ...data,
            preferences: { ...data.preferences, reasoningEffort: effort },
          }).preferences.reasoningEffort
        ).toBe("")
      }
    })

    it("should coerce currentPeriodEnd string to Date", () => {
      const data = validUserData()
      const result = UserSchema.parse(data)

      expect(result.currentPeriodEnd).toBeInstanceOf(Date)
    })

    it("should coerce trialEnd string to Date", () => {
      const data = validUserData()
      const result = UserSchema.parse(data)

      expect(result.trialEnd).toBeInstanceOf(Date)
    })

    it("should parse with minimal required fields (no optional fields)", () => {
      const data = validUserData({
        email: undefined,
        firstName: undefined,
        lastName: undefined,
        currentPeriodEnd: undefined,
        trialEnd: undefined,
        stripeCustomerID: undefined,
      })
      // Remove optional keys entirely
      delete (data as Record<string, unknown>).email
      delete (data as Record<string, unknown>).firstName
      delete (data as Record<string, unknown>).lastName
      delete (data as Record<string, unknown>).currentPeriodEnd
      delete (data as Record<string, unknown>).trialEnd
      delete (data as Record<string, unknown>).stripeCustomerID

      const result = UserSchema.parse(data)

      expect(result.balance).toBe(100.5)
      expect(result.email).toBeUndefined()
      expect(result.firstName).toBeUndefined()
      expect(result.lastName).toBeUndefined()
      expect(result.currentPeriodEnd).toBeUndefined()
      expect(result.trialEnd).toBeUndefined()
      expect(result.stripeCustomerID).toBeUndefined()
    })

    it("should parse zero balance", () => {
      const result = UserSchema.parse(validUserData({ balance: 0 }))
      expect(result.balance).toBe(0)
    })

    it("should default omitted TestFlight balance fields", () => {
      const result = UserSchema.parse(validUserData())

      expect(result.testBalance).toBe(0)
      expect(result.testSubscriptionStatus).toBe("none")
      expect(result.testPlanTier).toBe(0)
      expect(result.testCurrentPeriodEnd).toBeUndefined()
    })

    it("should parse TestFlight balance fields", () => {
      const result = UserSchema.parse(
        validUserData({
          testBalance: 5_000_000_000,
          testSubscriptionStatus: "active",
          testPlanTier: 1,
          testCurrentPeriodEnd: "2026-07-01T00:00:00Z",
        })
      )

      expect(result.testBalance).toBe(5_000_000_000)
      expect(result.testSubscriptionStatus).toBe("active")
      expect(result.testPlanTier).toBe(1)
      expect(result.testCurrentPeriodEnd).toBeInstanceOf(Date)
    })

    it("should parse negative balance", () => {
      const result = UserSchema.parse(validUserData({ balance: -50 }))
      expect(result.balance).toBe(-50)
    })

    it("should parse optional OpenRouter key status", () => {
      const result = UserSchema.parse(
        validUserData({
          openRouterKey: {
            configured: true,
            enabled: true,
            keyHint: "sk-or-...abcd",
          },
        })
      )
      expect(result.openRouterKey?.enabled).toBe(true)
      expect(result.openRouterKey?.keyHint).toBe("sk-or-...abcd")
    })

    it("should parse optional search and link reader BYOK statuses", () => {
      const result = UserSchema.parse(
        validUserData({
          braveSearchKey: {
            configured: true,
            enabled: true,
            keyHint: "br-...abcd",
          },
          jinaKey: { configured: false, enabled: false },
          firecrawlKey: {
            configured: true,
            enabled: false,
            keyHint: "fc-...off",
          },
          hippiusStorage: {
            configured: true,
            enabled: true,
            keyHint: "hip_...data",
          },
        })
      )
      expect(result.braveSearchKey?.enabled).toBe(true)
      expect(result.jinaKey?.configured).toBe(false)
      expect(result.firecrawlKey?.keyHint).toBe("fc-...off")
      expect(result.hippiusStorage?.keyHint).toBe("hip_...data")
    })

    it("should parse profile fields", () => {
      const result = UserSchema.parse(
        validUserData({
          avatarURL: "https://cdn.example.com/avatar.png",
          profileDescription: "Building useful tools.",
          profileLinks: [
            { title: "Website", url: "https://example.com" },
            { title: "Newsletter", url: "https://example.com/news" },
          ],
        })
      )

      expect(result.avatarURL).toBe("https://cdn.example.com/avatar.png")
      expect(result.profileDescription).toBe("Building useful tools.")
      expect(result.profileLinks).toHaveLength(2)
    })

    it("should reject invalid profile link URLs", () => {
      expect(() =>
        UserSchema.parse(
          validUserData({
            profileLinks: [{ title: "Website", url: "not-a-url" }],
          })
        )
      ).toThrow()
    })

    it("should reject invalid avatar URLs", () => {
      expect(() =>
        UserSchema.parse(validUserData({ avatarURL: "not-a-url" }))
      ).toThrow()
    })

    it("should default omitted profile fields", () => {
      const result = UserSchema.parse(validUserData())

      expect(result.avatarURL).toBeUndefined()
      expect(result.profileDescription).toBe("")
      expect(result.profileLinks).toEqual([])
    })

    it("should coerce ISO date strings to Date", () => {
      const data = validUserData({
        currentPeriodEnd: "2024-02-29T12:00:00.000Z",
      })
      const result = UserSchema.parse(data)
      expect(result.currentPeriodEnd).toBeInstanceOf(Date)
      expect(result.currentPeriodEnd!.toISOString()).toBe(
        "2024-02-29T12:00:00.000Z"
      )
    })
  })

  describe("subscriptionStatus enum", () => {
    const validStatuses = [
      "free",
      "active",
      "incomplete",
      "incomplete_expired",
      "past_due",
      "canceled",
      "unpaid",
    ] as const

    it.each(validStatuses)(
      "should accept subscriptionStatus '%s'",
      (status) => {
        const result = UserSchema.parse(
          validUserData({ subscriptionStatus: status })
        )
        expect(result.subscriptionStatus).toBe(status)
      }
    )

    it("should reject invalid subscriptionStatus", () => {
      expect(() =>
        UserSchema.parse(validUserData({ subscriptionStatus: "expired" }))
      ).toThrow()
    })

    it("should reject empty string subscriptionStatus", () => {
      expect(() =>
        UserSchema.parse(validUserData({ subscriptionStatus: "" }))
      ).toThrow()
    })
  })

  describe("theme enum", () => {
    const validThemes = ["light", "dark", "system"] as const

    it.each(validThemes)("should accept theme '%s'", (theme) => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).theme = theme
      const result = UserSchema.parse(data)
      expect(result.preferences.theme).toBe(theme)
    })

    it("should reject invalid theme", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).theme = "midnight"
      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("appearance themes saved by v2", () => {
    it.each(APPEARANCE_THEME_VALUES)(
      "preserves a GPT-6 Luna profile palette %s",
      (theme) => {
        const data = validUserData()
        data.preferences.preferredModels.mainModel = "openai/gpt-6-luna"
        ;(data.preferences as Record<string, unknown>).appearance = { theme }

        const result = UserSchema.parse(data)
        expect(result.preferences.preferredModels.mainModel).toBe(
          "openai/gpt-6-luna"
        )
        expect(result.preferences.appearance?.theme).toBe(theme)
      }
    )

    it("uses the system theme for a future unknown preset", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).appearance = {
        theme: "future-palette",
      }
      expect(UserSchema.parse(data).preferences.appearance?.theme).toBe(
        "system"
      )
    })
  })

  describe("preferences.enterKeyBehavior", () => {
    it("should accept 'send'", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).enterKeyBehavior = "send"
      const result = UserSchema.parse(data)
      expect(result.preferences.enterKeyBehavior).toBe("send")
    })

    it("should accept 'newline'", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).enterKeyBehavior =
        "newline"
      const result = UserSchema.parse(data)
      expect(result.preferences.enterKeyBehavior).toBe("newline")
    })

    it("should allow enterKeyBehavior to be omitted", () => {
      const data = validUserData()
      delete (data.preferences as Record<string, unknown>).enterKeyBehavior
      const result = UserSchema.parse(data)
      expect(result.preferences.enterKeyBehavior).toBeUndefined()
    })

    it("should reject invalid enterKeyBehavior", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).enterKeyBehavior = "tab"
      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("preferences.voice", () => {
    it("should accept readAloudVoice", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).voice = {
        readAloudVoice: "en-US-Chirp3-HD-Kore",
      }

      const result = UserSchema.parse(data)
      expect(result.preferences.voice?.readAloudVoice).toBe(
        "en-US-Chirp3-HD-Kore"
      )
    })

    it("should allow voice to be omitted", () => {
      const data = validUserData()
      delete (data.preferences as Record<string, unknown>).voice

      const result = UserSchema.parse(data)
      expect(result.preferences.voice).toBeUndefined()
    })

    it("should reject non-string readAloudVoice", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).voice = {
        readAloudVoice: 42,
      }

      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should accept supported realtime model tiers", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).voice = {
        realtimeModel: "fast",
      }

      const result = UserSchema.parse(data)
      expect(result.preferences.voice?.realtimeModel).toBe("fast")
    })

    it("should allow a missing realtime model for older profiles", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).voice = {
        readAloudVoice: "en-US-Chirp3-HD-Kore",
      }

      const result = UserSchema.parse(data)
      expect(result.preferences.voice?.realtimeModel).toBeUndefined()
    })

    it("should reject an unknown realtime model tier", () => {
      const data = validUserData()
      ;(data.preferences as Record<string, unknown>).voice = {
        realtimeModel: "premium",
      }

      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("preferences.preferredModels", () => {
    it("should accept any string as model names", () => {
      const data = validUserData()
      data.preferences.preferredModels = {
        mainModel: "anthropic/claude-opus-4",
        programmerModel: "google/gemini-2.5-pro",
        imageModel: "stability/sdxl",
        imageModelSize: "512x512",
      }
      const result = UserSchema.parse(data)
      expect(result.preferences.preferredModels.mainModel).toBe(
        "anthropic/claude-opus-4"
      )
    })

    it("should reject missing mainModel", () => {
      const data = validUserData()
      delete (data.preferences.preferredModels as Record<string, unknown>)
        .mainModel
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject missing programmerModel", () => {
      const data = validUserData()
      delete (data.preferences.preferredModels as Record<string, unknown>)
        .programmerModel
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject missing imageModel", () => {
      const data = validUserData()
      delete (data.preferences.preferredModels as Record<string, unknown>)
        .imageModel
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject missing imageModelSize", () => {
      const data = validUserData()
      delete (data.preferences.preferredModels as Record<string, unknown>)
        .imageModelSize
      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("preferences.tools", () => {
    it("should accept all tools enabled", () => {
      const data = validUserData()
      data.preferences.tools = {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      }
      const result = UserSchema.parse(data)
      expect(result.preferences.tools.imageGeneration).toBe(true)
      expect(result.preferences.tools.googleSearch).toBe(true)
      expect(result.preferences.tools.readLinks).toBe(true)
    })

    it("should accept all tools disabled", () => {
      const data = validUserData()
      data.preferences.tools = {
        imageGeneration: false,
        googleSearch: false,
        readLinks: false,
      }
      const result = UserSchema.parse(data)
      expect(result.preferences.tools.imageGeneration).toBe(false)
    })

    it("should reject non-boolean tool values", () => {
      const data = validUserData()
      ;(data.preferences.tools as Record<string, unknown>).imageGeneration =
        "yes"
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject missing tool fields", () => {
      const data = validUserData()
      delete (data.preferences.tools as Record<string, unknown>).googleSearch
      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("invalid data", () => {
    it("should reject missing balance", () => {
      const data = validUserData()
      delete (data as Record<string, unknown>).balance
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject non-number balance", () => {
      expect(() =>
        UserSchema.parse(validUserData({ balance: "one hundred" }))
      ).toThrow()
    })

    it("should reject missing cancelAtPeriodEnd", () => {
      const data = validUserData()
      delete (data as Record<string, unknown>).cancelAtPeriodEnd
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject non-boolean cancelAtPeriodEnd", () => {
      expect(() =>
        UserSchema.parse(validUserData({ cancelAtPeriodEnd: "yes" }))
      ).toThrow()
    })

    it("should reject missing planTier", () => {
      const data = validUserData()
      delete (data as Record<string, unknown>).planTier
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject non-number planTier", () => {
      expect(() =>
        UserSchema.parse(validUserData({ planTier: "premium" }))
      ).toThrow()
    })

    it("should reject missing preferences entirely", () => {
      const data = validUserData()
      delete (data as Record<string, unknown>).preferences
      expect(() => UserSchema.parse(data)).toThrow()
    })

    it("should reject missing subscriptionStatus", () => {
      const data = validUserData()
      delete (data as Record<string, unknown>).subscriptionStatus
      expect(() => UserSchema.parse(data)).toThrow()
    })
  })

  describe("safeParse", () => {
    it("should return success: true for valid data", () => {
      const result = UserSchema.safeParse(validUserData())
      expect(result.success).toBe(true)
    })

    it("should return success: false for invalid data", () => {
      const result = UserSchema.safeParse({ balance: "bad" })
      expect(result.success).toBe(false)
    })

    it("should include error details on failure", () => {
      const result = UserSchema.safeParse({})
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error).toBeDefined()
      }
    })
  })
})

// ============================================================================
// Tests: getUser function
// ============================================================================

describe("getUser", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should call fetchDittoAPI with a URL builder function", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validUserData() })

    await getUser()

    expect(mockFetchDittoAPI).toHaveBeenCalledTimes(1)
    expect(typeof mockFetchDittoAPI.mock.calls[0][0]).toBe("function")
  })

  it("should build correct URL with userId", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validUserData() })

    await getUser()

    const url = resolveUrlBuilder(mockFetchDittoAPI, "user-456")
    expect(url).toBe("/api/v2/users/user-456")
  })

  it("should build URL with different userIds", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validUserData() })

    await getUser()

    const url1 = resolveUrlBuilder(mockFetchDittoAPI, "alice")
    expect(url1).toBe("/api/v2/users/alice")

    const url2 = resolveUrlBuilder(mockFetchDittoAPI, "bob-123")
    expect(url2).toBe("/api/v2/users/bob-123")
  })

  it("should pass UserSchema as the second argument", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validUserData() })

    await getUser()

    const passedSchema = mockFetchDittoAPI.mock.calls[0][1]
    expect(passedSchema).toBe(UserSchema)
  })

  it("should not pass options (uses default GET)", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validUserData() })

    await getUser()

    // Only 2 args: url builder and schema (no options)
    expect(mockFetchDittoAPI.mock.calls[0].length).toBe(2)
  })

  it("should return the result from fetchDittoAPI on success", async () => {
    const userData = validUserData()
    mockFetchDittoAPI.mockResolvedValue({ ok: userData })

    const result = await getUser()

    expect(result).toEqual({ ok: userData })
  })

  it("should return error result from fetchDittoAPI on failure", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "API error" })

    const result = await getUser()

    expect(result).toEqual({ err: "API error" })
  })

  it("should propagate rejected promises from fetchDittoAPI", async () => {
    mockFetchDittoAPI.mockRejectedValue(new Error("Network error"))

    await expect(getUser()).rejects.toThrow("Network error")
  })
})

it("binds the recovery profile lookup to the supplied Firebase user without caching", async () => {
  const user = { uid: "candidate" } as FirebaseUser
  mockFetchDittoAPI.mockResolvedValueOnce({ err: new Error("not found") })
  await getUserForAuth(user)
  const [url, schema, options] = mockFetchDittoAPI.mock.calls.at(-1)!
  expect(url("candidate")).toBe("/api/v2/users/candidate")
  expect(schema).toBe(UserSchema)
  expect(options).toEqual({ user, cache: "no-store" })
})
