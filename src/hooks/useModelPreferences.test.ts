import { describe, expect, it } from "vitest"
import type { User } from "@/api/getUser"
import { mergeUserProfileUpdate } from "./useModelPreferences"

function makeUser(overrides: Partial<User> = {}): User {
  return {
    balance: 100,
    email: "test@example.com",
    firstName: "Test",
    lastName: "User",
    username: "peyton",
    handle: "peyton",
    profileDescription: "",
    profileLinks: [],
    subscriptionStatus: "active",
    cancelAtPeriodEnd: false,
    planTier: 1,
    testBalance: 0,
    testSubscriptionStatus: "none",
    testPlanTier: 0,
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
        githubTools: false,
        githubReadOnly: false,
      },
      memory: {
        shortTermMemoryCount: 10,
      },
      reasoningEffort: "",
    },
    ...overrides,
    billingProvider: overrides.billingProvider ?? "none",
  }
}

describe("mergeUserProfileUpdate", () => {
  it("preserves the cached handle when a preferences response omits it", () => {
    const currentUser = makeUser({ username: "peyton", handle: "peyton" })
    const nextUser = makeUser({
      username: "",
      handle: "",
      preferences: {
        ...currentUser.preferences,
        preferredModels: {
          ...currentUser.preferences.preferredModels,
          mainModel: "anthropic/claude-opus-4",
        },
      },
    })

    expect(mergeUserProfileUpdate(currentUser, nextUser)).toMatchObject({
      handle: "peyton",
      username: "peyton",
      preferences: {
        preferredModels: {
          mainModel: "anthropic/claude-opus-4",
        },
      },
    })
  })

  it("uses the incoming handle when the response includes one", () => {
    const currentUser = makeUser({ username: "old", handle: "old" })
    const nextUser = makeUser({ username: "new", handle: "new" })

    expect(mergeUserProfileUpdate(currentUser, nextUser)).toMatchObject({
      handle: "new",
      username: "new",
    })
  })

  it("keeps a handle-only cached identity intact", () => {
    const currentUser = makeUser({ username: "", handle: "handle_only" })
    const nextUser = makeUser({ username: "", handle: "" })

    expect(mergeUserProfileUpdate(currentUser, nextUser)).toMatchObject({
      handle: "handle_only",
      username: "handle_only",
    })
  })

  it("normalizes username into handle for legacy responses", () => {
    const currentUser = makeUser({ username: "old", handle: "old" })
    const nextUser = makeUser({ username: "next_user", handle: "" })

    expect(mergeUserProfileUpdate(currentUser, nextUser)).toMatchObject({
      handle: "next_user",
      username: "next_user",
    })
  })
})
