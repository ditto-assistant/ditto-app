import { describe, expect, it } from "vitest"
import {
  clearsStageHintOnRepeat,
  conversationalModeFor,
  decideOnboardingGate,
  isNewGateDecision,
  nextGateAction,
} from "./onboardingGateDecision"

const base = {
  tosKnown: true,
  tosAccepted: true,
  profileSettled: true,
  finished: false,
  conversationCount: 0 as number | null,
  path: "/",
  search: "",
}

describe("decideOnboardingGate", () => {
  it("waits until the terms and the onboarding record are known", () => {
    expect(decideOnboardingGate({ ...base, tosKnown: false }).kind).toBe("wait")
    expect(decideOnboardingGate({ ...base, profileSettled: false }).kind).toBe(
      "wait"
    )
  })

  it("meets a brand-new account at home with the welcome modal", () => {
    // Terms still owed: the modal collects them.
    expect(decideOnboardingGate({ ...base, tosAccepted: false })).toEqual({
      kind: "onboarding",
      needsTerms: true,
    })
    expect(decideOnboardingGate(base)).toEqual({
      kind: "onboarding",
      needsTerms: false,
    })
  })

  it("never pulls an account with history, or a finished one, into setup", () => {
    expect(decideOnboardingGate({ ...base, conversationCount: 3 }).kind).toBe(
      "stay"
    )
    expect(decideOnboardingGate({ ...base, finished: true }).kind).toBe("stay")
  })

  it("asks an established account only to re-accept the terms, then returns", () => {
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        conversationCount: 12,
        path: "/chat/abc",
        search: "?graph=x",
      })
    ).toEqual({ kind: "terms", returnTo: "/chat/abc?graph=x" })
    expect(
      decideOnboardingGate({ ...base, tosAccepted: false, finished: true })
    ).toEqual({ kind: "terms", returnTo: "/" })
  })

  it("keeps a fresh account's deep link: terms first, then the destination", () => {
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        path: "/settings/apps",
      })
    ).toEqual({ kind: "terms", returnTo: "/settings/apps" })
    expect(decideOnboardingGate({ ...base, path: "/settings/apps" }).kind).toBe(
      "stay"
    )
  })

  it("waits for the history count before deciding a home visit", () => {
    expect(
      decideOnboardingGate({ ...base, conversationCount: null }).kind
    ).toBe("wait")
    expect(
      decideOnboardingGate({
        ...base,
        tosAccepted: false,
        conversationCount: null,
      }).kind
    ).toBe("wait")
  })
  it("resumes an unfinished paid-ad setup on /onboarding, from home only", () => {
    const crossTool = { ...base, crossTool: true }
    expect(decideOnboardingGate(crossTool)).toEqual({ kind: "cross-tool" })
    // Before the Terms too: /onboarding collects them first.
    expect(decideOnboardingGate({ ...crossTool, tosAccepted: false })).toEqual({
      kind: "cross-tool",
    })
    // History does not stop it: the person started this setup from an ad.
    expect(
      decideOnboardingGate({ ...crossTool, conversationCount: 3 })
    ).toEqual({
      kind: "cross-tool",
    })
    // Finished or skipped setups, and deep links, are left alone.
    expect(decideOnboardingGate({ ...crossTool, finished: true }).kind).toBe(
      "stay"
    )
    expect(decideOnboardingGate({ ...crossTool, path: "/settings" }).kind).toBe(
      "stay"
    )
    expect(
      decideOnboardingGate({ ...crossTool, profileSettled: false }).kind
    ).toBe("wait")
  })

  describe("conversational onboarding", () => {
    const fresh = {
      ...base,
      tosAccepted: false,
      conversational: true,
      inConversationalOnboarding: true,
      neverAcceptedTerms: true,
    }

    it("meets a brand-new account in Ditto's chat instead of the modal", () => {
      expect(decideOnboardingGate(fresh)).toEqual({ kind: "conversational" })
      expect(
        decideOnboardingGate({ ...fresh, conversationCount: null }).kind
      ).toBe("wait")
    })

    it("carries on in the chat once the Terms are agreed", () => {
      expect(
        decideOnboardingGate({
          ...fresh,
          tosAccepted: true,
          neverAcceptedTerms: false,
        })
      ).toEqual({ kind: "conversational" })
      // The first message leaves history behind; setup still continues.
      expect(
        decideOnboardingGate({
          ...fresh,
          tosAccepted: true,
          neverAcceptedTerms: false,
          conversationCount: 2,
        })
      ).toEqual({ kind: "conversational" })
    })

    it("is exactly today's flow with the flag off", () => {
      expect(decideOnboardingGate({ ...fresh, conversational: false })).toEqual(
        decideOnboardingGate({ ...base, tosAccepted: false })
      )
      expect(
        decideOnboardingGate({ ...fresh, conversational: false }).kind
      ).toBe("onboarding")
    })

    it("never takes in an account that is not in the flow", () => {
      // Established: Terms accepted earlier, not a member.
      expect(
        decideOnboardingGate({
          ...base,
          conversational: true,
          inConversationalOnboarding: false,
          conversationCount: 9,
        }).kind
      ).toBe("stay")
      // A never-accepted account with history predates the Terms.
      expect(decideOnboardingGate({ ...fresh, conversationCount: 3 })).toEqual({
        kind: "terms",
        returnTo: "/",
      })
    })

    it("never opens the welcome modal with the flag on", () => {
      // Terms accepted, setup never finished, no conversations: today's
      // modal; with the flag on the account just stays.
      expect(
        decideOnboardingGate({
          ...base,
          conversational: true,
          inConversationalOnboarding: false,
        })
      ).toEqual({ kind: "stay" })
      // Terms owed and the backend did not say whether ever accepted.
      expect(
        decideOnboardingGate({
          ...base,
          tosAccepted: false,
          conversational: true,
          inConversationalOnboarding: false,
        })
      ).toEqual({ kind: "terms", returnTo: "/" })
    })

    it("asks an account owing a newer Terms version in the chat", () => {
      const owing = {
        ...base,
        tosAccepted: false,
        conversational: true,
        inConversationalOnboarding: false,
        neverAcceptedTerms: false,
        reacceptance: true,
      }
      // Finished setup or not, history or not: the consent card at home.
      expect(decideOnboardingGate(owing)).toEqual({ kind: "reconsent" })
      expect(
        decideOnboardingGate({
          ...owing,
          finished: true,
          conversationCount: 40,
        })
      ).toEqual({ kind: "reconsent" })
      expect(
        decideOnboardingGate({ ...owing, conversationCount: null })
      ).toEqual({ kind: "reconsent" })
      // A deep link still accepts on /onboarding and returns there.
      expect(decideOnboardingGate({ ...owing, path: "/settings" })).toEqual({
        kind: "terms",
        returnTo: "/settings",
      })
      // Flag off: today's re-acceptance.
      expect(
        decideOnboardingGate({
          ...owing,
          conversational: false,
          finished: true,
        })
      ).toEqual({ kind: "terms", returnTo: "/" })
      // Mid-setup in this flow: the flow's own card asks again.
      expect(
        decideOnboardingGate({
          ...owing,
          inConversationalOnboarding: true,
          conversationCount: 4,
        })
      ).toEqual({ kind: "conversational" })
    })

    it("brings an account mid-setup back to the chat from the app's own pages", () => {
      const agreed = { ...fresh, tosAccepted: true, neverAcceptedTerms: false }
      // A reload or a link to Settings, Files or an old chat: setup carries
      // on in the chat instead of leaving it (DITTO-2778).
      for (const path of ["/settings/apps", "/files", "/chat/abc", "/code"])
        expect(decideOnboardingGate({ ...agreed, path })).toEqual({
          kind: "conversational",
        })
      // Consent still owed: the chat asks for it there too.
      expect(
        decideOnboardingGate({ ...fresh, path: "/settings/apps" })
      ).toEqual({ kind: "conversational" })
      // Finished, not in the flow, or the flag off: the page as before.
      expect(
        decideOnboardingGate({ ...agreed, finished: true, path: "/files" }).kind
      ).toBe("stay")
      expect(
        decideOnboardingGate({
          ...agreed,
          inConversationalOnboarding: false,
          path: "/files",
        }).kind
      ).toBe("stay")
      expect(
        decideOnboardingGate({
          ...agreed,
          conversational: false,
          path: "/files",
        }).kind
      ).toBe("stay")
    })

    it("respects deep links, cross-tool setups and finished setups", () => {
      expect(
        decideOnboardingGate({ ...fresh, path: "/companies/join/abc" })
      ).toEqual({ kind: "terms", returnTo: "/companies/join/abc" })
      expect(decideOnboardingGate({ ...fresh, crossTool: true })).toEqual({
        kind: "cross-tool",
      })
      expect(
        decideOnboardingGate({ ...fresh, tosAccepted: true, finished: true })
          .kind
      ).toBe("stay")
    })
  })
})

describe("isNewGateDecision", () => {
  it("acts on the first decision for an account", () => {
    expect(isNewGateDecision(new Set(), "uid-a")).toBe(true)
  })
  it("ignores a repeat decision for the account already decided", () => {
    expect(isNewGateDecision(new Set(["uid-a"]), "uid-a")).toBe(false)
  })
  it("settles a different account after an in-app switch", () => {
    expect(isNewGateDecision(new Set(["uid-a"]), "uid-b")).toBe(true)
  })
  it("does not repeat an account's decision after switching away and back", () => {
    const decided = new Set<string>()
    for (const uid of ["uid-a", "uid-b"]) {
      expect(isNewGateDecision(decided, uid)).toBe(true)
      decided.add(uid)
    }
    expect(isNewGateDecision(decided, "uid-a")).toBe(false)
  })
  it("never acts on a signed-out result", () => {
    expect(isNewGateDecision(new Set(), "")).toBe(false)
  })
})

describe("nextGateAction", () => {
  it("decides an account the first time", () => {
    expect(nextGateAction(new Set(), "uid-a", "onboarding")).toEqual({
      kind: "decide",
    })
  })
  it("restores a returning account whose fresh decision is still chat setup", () => {
    const decided = new Set(["uid-a", "uid-b"])
    expect(nextGateAction(decided, "uid-a", "onboarding")).toEqual({
      kind: "restore",
      mode: "onboarding",
    })
    expect(nextGateAction(decided, "uid-b", "reconsent")).toEqual({
      kind: "restore",
      mode: "reconsent",
    })
  })
  it("does not restore a returning account whose setup has since finished or which should stay", () => {
    expect(nextGateAction(new Set(["uid-a"]), "uid-a", null)).toEqual({
      kind: "ignore",
    })
  })
  it("never acts on a signed-out result", () => {
    expect(nextGateAction(new Set(), "", "onboarding")).toEqual({
      kind: "ignore",
    })
  })
})

describe("conversationalModeFor", () => {
  it("maps chat setup decisions to their mode and everything else to null", () => {
    expect(conversationalModeFor("conversational")).toBe("onboarding")
    expect(conversationalModeFor("reconsent")).toBe("reconsent")
    for (const kind of ["stay", "onboarding", "terms", "cross-tool"])
      expect(conversationalModeFor(kind)).toBeNull()
  })
})

describe("clearsStageHintOnRepeat", () => {
  it("clears the hint of an account that finished setup while switched away", () => {
    expect(clearsStageHintOnRepeat({ returning: true, finished: true })).toBe(
      true
    )
  })
  it("keeps the hint on a refetch for the account already on screen", () => {
    expect(clearsStageHintOnRepeat({ returning: false, finished: true })).toBe(
      false
    )
  })
  it("keeps the hint for a returning account or deep link while setup is unfinished", () => {
    expect(clearsStageHintOnRepeat({ returning: true, finished: false })).toBe(
      false
    )
    expect(clearsStageHintOnRepeat({ returning: false, finished: false })).toBe(
      false
    )
  })
})
