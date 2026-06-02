import { describe, expect, it, vi } from "vitest"
import {
  createAppleSignInProvider,
  createGithubSignInProvider,
  createGoogleSignInProvider,
  createTwitterSignInProvider,
} from "./socialAuthProviders"

const providerMocks = vi.hoisted(() => {
  class MockProvider {
    customParameters = {}
    providerId: string
    scopes: string[] = []

    constructor(providerId: string) {
      this.providerId = providerId
    }

    addScope(scope: string) {
      this.scopes.push(scope)
      return this
    }

    getCustomParameters() {
      return this.customParameters
    }

    setCustomParameters(customParameters: Record<string, string>) {
      this.customParameters = customParameters
      return this
    }
  }

  return {
    GithubAuthProvider: class extends MockProvider {
      constructor() {
        super("github.com")
      }
    },
    GoogleAuthProvider: class extends MockProvider {
      constructor() {
        super("google.com")
      }
    },
    OAuthProvider: class extends MockProvider {},
    TwitterAuthProvider: class extends MockProvider {
      constructor() {
        super("twitter.com")
      }
    },
  }
})

vi.mock("firebase/auth", () => providerMocks)

describe("social auth providers", () => {
  it("prompts Google users to select an account", () => {
    expect(createGoogleSignInProvider().getCustomParameters()).toEqual({
      prompt: "select_account",
    })
  })

  it("prompts GitHub users to select an account", () => {
    expect(createGithubSignInProvider().getCustomParameters()).toEqual({
      prompt: "select_account",
    })
  })

  it("forces X/Twitter login so the correct account can be chosen", () => {
    expect(createTwitterSignInProvider().getCustomParameters()).toEqual({
      force_login: "true",
    })
  })

  it("keeps Apple provider parameters to documented scopes", () => {
    const provider = createAppleSignInProvider()

    expect(provider.providerId).toBe("apple.com")
    expect((provider as unknown as { scopes: string[] }).scopes).toEqual([
      "email",
      "name",
    ])
    expect(provider.getCustomParameters()).toEqual({})
  })
})
