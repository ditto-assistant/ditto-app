import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TermsConsentRequest from "./TermsConsentRequest"

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  complete: vi.fn(),
  navigate: vi.fn(),
  params: { code: "ABCD-EFGH" } as { code?: string },
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: "/mcp/consent", search: "", hash: "" }),
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/api/termsConsent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/termsConsent")>()),
  getTermsConsentRequest: mocks.get,
  completeTermsConsentRequest: mocks.complete,
}))
vi.mock("@/components/ActingAccountChooser", () => ({
  ActingAccountChooser: (props: {
    onBeforeSwitch?: () => void
    onPendingChange?: (pending: boolean) => void
  }) => (
    <button
      data-testid="account-chooser"
      onClick={() => {
        // A switch that starts and then fails.
        props.onBeforeSwitch?.()
        props.onPendingChange?.(true)
        props.onPendingChange?.(false)
      }}
    />
  ),
}))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const pending = {
  status: "pending",
  expiresAt: "2026-11-14T01:00:00Z",
  clientKind: "heyditto-cli",
  cliVersion: "3.19.0",
  forThisAccount: true,
  fromAgent: true,
}
const refusal = (code: string) => ({
  err: Object.assign(new Error(code), { payload: { code } }),
})

describe("TermsConsentRequest", () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.complete.mockReset()
    mocks.params.code = "ABCD-EFGH"
  })
  afterEach(cleanup)

  it("completes its owner's open request and tells the agent to continue", async () => {
    mocks.get.mockResolvedValue({ ok: pending })
    mocks.complete.mockResolvedValue({
      ok: { ...pending, status: "completed" },
    })
    render(() => <TermsConsentRequest />)
    await waitFor(() => expect(screen.getByText("You're all set")).toBeTruthy())
    expect(mocks.complete).toHaveBeenCalledWith("ABCD-EFGH")
    expect(screen.getByText(/Your agent can continue/)).toBeTruthy()
  })

  it("does not complete a request made for another account", async () => {
    mocks.get.mockResolvedValue({ ok: { ...pending, forThisAccount: false } })
    render(() => <TermsConsentRequest />)
    await waitFor(() =>
      expect(
        screen.getByText(/made for a different Ditto account/)
      ).toBeTruthy()
    )
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(screen.getByTestId("account-chooser")).toBeTruthy()
  })

  it("keeps the account chooser mounted when a switch fails", async () => {
    mocks.get.mockResolvedValue({ ok: { ...pending, forThisAccount: false } })
    render(() => <TermsConsentRequest />)
    const chooser = await waitFor(() => screen.getByTestId("account-chooser"))
    fireEvent.click(chooser)
    await settle()
    expect(screen.getByTestId("account-chooser")).toBeTruthy()
    expect(screen.getByText(/made for a different Ditto account/)).toBeTruthy()
    expect(mocks.get).toHaveBeenCalledTimes(1)
  })

  it("leaves a completed request as it is", async () => {
    mocks.get.mockResolvedValue({ ok: { ...pending, status: "completed" } })
    render(() => <TermsConsentRequest />)
    await waitFor(() => expect(screen.getByText("You're all set")).toBeTruthy())
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it("says an expired link has expired", async () => {
    mocks.get.mockResolvedValue({ ok: pending })
    mocks.complete.mockResolvedValue(refusal("consent_request_expired"))
    render(() => <TermsConsentRequest />)
    await waitFor(() =>
      expect(screen.getByText(/This link has expired/)).toBeTruthy()
    )
  })

  it("treats a missing code as an invalid link without calling Ditto", async () => {
    mocks.params.code = undefined
    render(() => <TermsConsentRequest />)
    await waitFor(() =>
      expect(screen.getByText(/This link isn't valid/)).toBeTruthy()
    )
    expect(mocks.get).not.toHaveBeenCalled()
  })
})
