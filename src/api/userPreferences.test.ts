import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  updateUserPreferences,
  UserPreferencesUpdateSchema,
} from "./userPreferences"
import type { UserPreferencesUpdate } from "./userPreferences"
import { UserSchema } from "./getUser"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPIOrThrow = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeUserResponse() {
  return {
    balance: 100,
    email: "test@example.com",
    firstName: "Test",
    lastName: "User",
    subscriptionStatus: "active" as const,
    cancelAtPeriodEnd: false,
    planTier: 1,
    preferences: {
      preferredModels: {
        mainModel: "gpt-4o",
        programmerModel: "claude-3-opus",
        imageModel: "dall-e-3",
        imageModelSize: "1024x1024",
      },
      theme: "dark" as const,
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
      enterKeyBehavior: "send" as const,
    },
  }
}

function makePreferencesUpdate(
  overrides: Partial<UserPreferencesUpdate> = {}
): UserPreferencesUpdate {
  return {
    theme: "dark",
    ...overrides,
  }
}

// ============================================================================
// API Function Tests
// ============================================================================

describe("updateUserPreferences", () => {
  it("sends explicit autocomplete opt-out and preserves it through response parsing", async () => {
    const response = makeUserResponse()
    const withPreference = {
      ...response,
      preferences: { ...response.preferences, promptAutocomplete: false },
    }
    mockFetchDittoAPIOrThrow.mockResolvedValue(UserSchema.parse(withPreference))

    const saved = await updateUserPreferences({ promptAutocomplete: false })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      UserSchema,
      expect.objectContaining({ body: { promptAutocomplete: false } })
    )
    expect(saved.preferences.promptAutocomplete).toBe(false)
    expect(
      UserPreferencesUpdateSchema.parse({ promptAutocomplete: false })
    ).toEqual({ promptAutocomplete: false })
    expect(
      UserSchema.parse(response).preferences.promptAutocomplete
    ).toBeUndefined()
  })

  it("sends chatApps order and hiddenApps and preserves them through UserSchema parsing", async () => {
    const response = makeUserResponse()
    const chatApps = {
      order: ["agent:ai-claude", "provider:slack", "provider:telegram"],
      hiddenApps: ["provider:discord"],
    }
    const withChatApps = {
      ...response,
      preferences: { ...response.preferences, chatApps },
    }
    mockFetchDittoAPIOrThrow.mockResolvedValue(UserSchema.parse(withChatApps))

    const saved = await updateUserPreferences({ chatApps })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      UserSchema,
      expect.objectContaining({ body: { chatApps } })
    )
    expect(saved.preferences.chatApps).toEqual(chatApps)
    expect(UserPreferencesUpdateSchema.parse({ chatApps })).toEqual({
      chatApps,
    })
    expect(UserSchema.parse(response).preferences.chatApps).toBeUndefined()
  })

  it("sends explicit teeOnly toggle and preserves it through response parsing", async () => {
    const response = makeUserResponse()
    const withTeeOnly = {
      ...response,
      preferences: { ...response.preferences, teeOnly: true },
    }
    mockFetchDittoAPIOrThrow.mockResolvedValue(UserSchema.parse(withTeeOnly))

    const saved = await updateUserPreferences({ teeOnly: true })

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      UserSchema,
      expect.objectContaining({ body: { teeOnly: true } })
    )
    expect(saved.preferences.teeOnly).toBe(true)
    expect(UserPreferencesUpdateSchema.parse({ teeOnly: true })).toEqual({
      teeOnly: true,
    })
    expect(UserSchema.parse(response).preferences.teeOnly).toBeUndefined()
  })

  it("passes the captured Firebase principal to the UID-bound transport", async () => {
    const actor = { uid: "captured-member" } as import("firebase/auth").User
    const preferences = { reasoningEffort: "" } as const
    await updateUserPreferences(preferences, "org-space", actor)
    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url(actor.uid)).toBe("/api/v2/users/captured-member?kgId=org-space")
    expect(options).toEqual({ method: "PATCH", body: preferences, user: actor })
  })
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("returns the user from fetchDittoAPIOrThrow", async () => {
    const user = makeUserResponse()
    mockFetchDittoAPIOrThrow.mockResolvedValue(user)

    const result = await updateUserPreferences(makePreferencesUpdate())
    expect(result).toEqual(user)
  })

  it("calls fetchDittoAPIOrThrow with correct URL builder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences(makePreferencesUpdate())

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledOnce()
    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user123")).toBe("/api/v2/users/user123")
  })

  it("builds URL with different user IDs", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences(makePreferencesUpdate())

    const [urlBuilder] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(urlBuilder("alice")).toBe("/api/v2/users/alice")
    expect(urlBuilder("bob")).toBe("/api/v2/users/bob")
  })

  it("passes UserSchema as the validation schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences(makePreferencesUpdate())

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(schema).toBe(UserSchema)
  })

  it("uses PATCH method", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences(makePreferencesUpdate())

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.method).toBe("PATCH")
  })
  it("attaches the actual workspace only as an encoded admission scope", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const preferences = { preferredModels: { mainModel: "manual-model" } }
    await updateUserPreferences(preferences, "app_space/user?private")
    const [url, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(url("member")).toBe(
      "/api/v2/users/member?kgId=app_space%2Fuser%3Fprivate"
    )
    expect(options.body).toEqual(preferences)
  })

  it("sends theme preference in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences({ theme: "light" })

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ theme: "light" })
  })

  it("sends preferredModels in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs: UserPreferencesUpdate = {
      preferredModels: { mainModel: "claude-3-opus" },
    }

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual(prefs)
  })

  it("sends tools preferences in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs: UserPreferencesUpdate = {
      tools: { imageGeneration: false },
    }

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual(prefs)
  })

  it("sends voice preferences in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs: UserPreferencesUpdate = {
      voice: { readAloudVoice: "en-US-Chirp3-HD-Kore" },
    }

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual(prefs)
    expect(options.body).not.toHaveProperty("preferred_read_aloud_voice")
  })

  it("sends realtime model preferences in the voice namespace", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs: UserPreferencesUpdate = {
      voice: { realtimeModel: "smart" },
    }

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual(prefs)
  })

  it("sends multiple preferences in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs: UserPreferencesUpdate = {
      theme: "system",
      preferredModels: { mainModel: "gpt-4o" },
      tools: { googleSearch: false },
      enterKeyBehavior: "newline",
      voice: { readAloudVoice: "en-US-Chirp3-HD-Kore" },
    }

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual(prefs)
  })

  it("sends empty preferences object", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences({})

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({})
  })

  it("preserves the exact preferences object as body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())
    const prefs = makePreferencesUpdate()

    await updateUserPreferences(prefs)

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toBe(prefs)
  })

  it("throws when fetchDittoAPIOrThrow throws", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("Network error"))

    await expect(
      updateUserPreferences(makePreferencesUpdate())
    ).rejects.toThrow("Network error")
  })

  it("throws on 401 error", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(
      updateUserPreferences(makePreferencesUpdate())
    ).rejects.toThrow("User not logged in")
  })

  it("throws on 402 payment required error", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(
      new Error("HTTP 402: Payment required")
    )

    await expect(
      updateUserPreferences(makePreferencesUpdate())
    ).rejects.toThrow("HTTP 402")
  })

  it("sends each theme value correctly", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    for (const theme of ["light", "dark", "system"] as const) {
      vi.clearAllMocks()
      mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

      await updateUserPreferences({ theme })

      const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
      expect(options.body).toEqual({ theme })
    }
  })

  it("sends enterKeyBehavior in body", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue(makeUserResponse())

    await updateUserPreferences({ enterKeyBehavior: "newline" })

    const [, , options] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(options.body).toEqual({ enterKeyBehavior: "newline" })
  })

  it("accepts timezone updates in the runtime schema", () => {
    expect(
      UserPreferencesUpdateSchema.parse({
        timezone: "America/Los_Angeles",
      })
    ).toEqual({ timezone: "America/Los_Angeles" })
  })
})

describe("brand-kit appearance round trip", () => {
  for (const palette of [
    "carbon",
    "parchment",
    "signal",
    "vermilion",
    "tide",
  ]) {
    for (const mode of ["light", "dark"]) {
      const theme = `${palette}-${mode}`
      it(`keeps ${theme} through both write and user response schemas`, () => {
        const update = UserPreferencesUpdateSchema.parse({
          appearance: { theme },
        })
        expect(update.appearance?.theme).toBe(theme)
        const response = makeUserResponse()
        const user = UserSchema.parse({
          ...response,
          preferences: { ...response.preferences, appearance: { theme } },
        })
        expect(user.preferences.appearance?.theme).toBe(theme)
      })
    }
  }
})

it("accepts single contact edits and reads the account's saved digests", () => {
  const key = "a".repeat(64)
  const patch = { telegramAgentLabel: { key, enabled: false } }
  expect(UserPreferencesUpdateSchema.parse(patch)).toEqual(patch)
  expect(
    UserPreferencesUpdateSchema.safeParse({
      telegramAgentLabel: { key: "user:123", enabled: true },
    }).success
  ).toBe(false)
  const response = makeUserResponse()
  expect(
    UserSchema.parse({
      ...response,
      preferences: { ...response.preferences, telegramAgentLabels: [key] },
    }).preferences.telegramAgentLabels
  ).toEqual([key])
})

it("isolates malformed label data from the rest of the profile", () => {
  const response = makeUserResponse()
  expect(
    UserSchema.parse({
      ...response,
      preferences: { ...response.preferences, telegramAgentLabels: "user:123" },
    }).preferences.telegramAgentLabels
  ).toBeNull()
})
