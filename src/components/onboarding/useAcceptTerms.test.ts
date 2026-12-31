import { createRoot, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { ACCEPT_TERMS_DEADLINE_MS, useAcceptTerms } from "./useAcceptTerms"

const mocks = vi.hoisted(() => ({
  acceptTOS: vi.fn(),
  acceptAIDataConsent: vi.fn(),
  hasAccepted: vi.fn(() => false),
  aiLoading: vi.fn(() => false),
  toastError: vi.fn(),
  status: null as { has_accepted: boolean } | null,
}))

vi.mock("@solidjs/router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "u1", email: "u1@example.com" }),
    signOut: vi.fn(),
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  hasAcceptedCurrentTOS: (status: { has_accepted?: boolean } | null) =>
    status?.has_accepted === true,
  useTermsOfService: () => ({
    tos: { id: 7, version: "2.0" },
    get status() {
      return mocks.status
    },
    tosLoading: false,
    statusLoading: false,
    acceptTOS: mocks.acceptTOS,
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: mocks.aiLoading,
    hasAccepted: mocks.hasAccepted,
    acceptAIDataConsent: mocks.acceptAIDataConsent,
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toastError } }))

function mount() {
  let dispose = () => {}
  const terms = createRoot((d) => {
    dispose = d
    return useAcceptTerms({ updateOnly: () => false })
  })
  return { terms, dispose }
}

describe("useAcceptTerms", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.status = null
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // DITTO-2140: behind a VPN the consent POST can hang forever; every button
  // in the welcome modal stayed disabled with nothing on screen.
  it("gives up on a save that never answers and says what to do", async () => {
    mocks.acceptTOS.mockReturnValue(new Promise(() => {}))
    const { terms, dispose } = mount()

    const result = terms.accept()
    flush()
    expect(terms.saving()).toBe(true)
    await vi.advanceTimersByTimeAsync(ACCEPT_TERMS_DEADLINE_MS)

    await expect(result).resolves.toBe(false)
    expect(terms.saving()).toBe(false)
    expect(terms.saveError()).toMatch(/couldn't save your agreement/i)
    expect(terms.saveError()).toMatch(/VPN/)
    dispose()
  })

  it("reports a refused save in words, not the raw error", async () => {
    mocks.acceptTOS.mockRejectedValue(new TypeError("Failed to fetch"))
    const { terms, dispose } = mount()

    await expect(terms.accept()).resolves.toBe(false)
    expect(terms.saveError()).not.toMatch(/Failed to fetch/)
    expect(terms.saveError()).toMatch(/try again/i)
    expect(mocks.toastError).toHaveBeenCalled()
    dispose()
  })

  // DITTO-4588: trying again or checking a VPN would never help here.
  it("names the earlier sign-in method when the account exists already", async () => {
    mocks.acceptTOS.mockRejectedValue(
      new DittoHTTPError(409, "conflict", {
        payload: { code: "account_exists_other_sign_in" },
      })
    )
    const { terms, dispose } = mount()

    await expect(terms.accept()).resolves.toBe(false)
    expect(terms.saveError()).toMatch(/already exists/)
    expect(terms.saveError()).toMatch(/method you used before/)
    expect(terms.saveError()).not.toMatch(/VPN/)
    dispose()
  })

  it("does not wait on the AI-consent status to enable the controls", () => {
    mocks.aiLoading.mockReturnValue(true)
    const { terms, dispose } = mount()
    expect(terms.loading()).toBe(false)
    dispose()
  })

  it("moves on when a save that outlived the deadline already landed", async () => {
    mocks.status = { has_accepted: true }
    mocks.acceptAIDataConsent.mockResolvedValue({})
    const { terms, dispose } = mount()

    await expect(terms.accept()).resolves.toBe(true)
    expect(mocks.acceptTOS).not.toHaveBeenCalled()
    dispose()
  })

  it("records both consents when the save succeeds", async () => {
    mocks.acceptTOS.mockResolvedValue(true)
    mocks.acceptAIDataConsent.mockResolvedValue({})
    const { terms, dispose } = mount()

    await expect(terms.accept()).resolves.toBe(true)
    expect(mocks.acceptAIDataConsent).toHaveBeenCalledWith("post_tos", {
      passive: true,
    })
    expect(terms.saveError()).toBeNull()
    dispose()
  })
})
