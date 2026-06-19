import { beforeEach, describe, expect, it, vi } from "vitest"
import { UserSchema } from "./getUser"
import {
  deleteProfileAvatar,
  updateProfileDetails,
  uploadProfileAvatar,
} from "./profile"

const mockFetchDittoAPI = vi.fn()
const mockFetchWithDittoHeaders = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
}))

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    balance: 100,
    email: "test@example.com",
    firstName: "Jane",
    lastName: "Doe",
    username: "janedoe",
    subscriptionStatus: "active",
    cancelAtPeriodEnd: false,
    planTier: 1,
    testBalance: 0,
    testSubscriptionStatus: "none",
    testPlanTier: 0,
    billingProvider: "none",
    profileDescription: "",
    profileLinks: [],
    preferences: {
      preferredModels: {
        mainModel: "gpt-4o",
        programmerModel: "claude-3-opus",
        imageModel: "dall-e-3",
        imageModelSize: "1024x1024",
      },
      theme: "dark",
      tools: {
        imageGeneration: true,
        googleSearch: true,
        readLinks: true,
      },
      memory: {
        shortTermMemoryCount: 10,
      },
      reasoningEffort: "",
    },
    ...overrides,
  }
}

describe("profile API", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("updates profile details through the profile endpoint", async () => {
    const user = makeUser({
      profileDescription: "Builder",
      profileLinks: [{ title: "Website", url: "https://example.com" }],
    })
    mockFetchDittoAPI.mockResolvedValue({ ok: user })

    const result = await updateProfileDetails({
      profileDescription: "Builder",
      profileLinks: [{ title: "Website", url: "https://example.com" }],
    })

    expect(result).toEqual({ ok: { ...user, handle: "janedoe" } })
    const [urlBuilder, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(urlBuilder("user-1")).toBe("/api/v2/users/user-1/profile")
    expect(schema).toBe(UserSchema)
    expect(options).toMatchObject({
      method: "PATCH",
      body: {
        profileDescription: "Builder",
        profileLinks: [{ title: "Website", url: "https://example.com" }],
      },
    })
  })

  it("deletes the profile avatar through the avatar endpoint", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: makeUser() })

    await deleteProfileAvatar()

    const [urlBuilder, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(urlBuilder("user-1")).toBe("/api/v2/users/user-1/profile/avatar")
    expect(schema).toBe(UserSchema)
    expect(options).toMatchObject({ method: "DELETE" })
  })

  it("uploads a profile avatar as multipart form data", async () => {
    const responseUser = makeUser({
      avatarURL: "https://cdn.example.com/avatar.png",
    })
    mockFetchWithDittoHeaders.mockResolvedValue(
      new Response(JSON.stringify(responseUser), { status: 200 })
    )

    const file = new File(["avatar"], "avatar.png", { type: "image/png" })
    const result = await uploadProfileAvatar(file)

    expect(result).toEqual({
      ok: { ...responseUser, handle: "janedoe" },
    })
    const [urlBuilder, options] = mockFetchWithDittoHeaders.mock.calls[0]
    expect(urlBuilder("user-1")).toBe("/api/v2/users/user-1/profile/avatar")
    expect(options.method).toBe("POST")
    expect(options.body).toBeInstanceOf(FormData)
  })
})
