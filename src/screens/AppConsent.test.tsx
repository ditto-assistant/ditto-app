import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AppConsent from "@/screens/AppConsent"

// A mutable consent-query stub the tests drive directly.
const queryState = vi.hoisted(() => ({
  get isSuccess() {
    return !this.isPending && !this.isError && this.data !== undefined
  },
  isLoading: false,
  isPending: false,
  isError: false,
  data: undefined as unknown,
}))

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  approveConsentRequest: vi.fn(),
  declineConsentRequest: vi.fn(),
  // Authed by default; canAccessAuthenticatedRoutes is mocked true.
  user: () => ({ uid: "u-1", email: "u@example.com" }),
  authLoading: () => false,
}))

vi.mock("@solidjs/router", () => ({
  useParams: () => ({ id: "consent-123" }),
  useNavigate: () => mocks.navigate,
  useLocation: () => ({
    pathname: "/apps/consent/consent-123",
    search: "",
    hash: "",
  }),
}))

vi.mock("@tanstack/solid-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/solid-query")>(
    "@tanstack/solid-query"
  )
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.user,
    isLoading: mocks.authLoading,
    accountSessions: () => [],
    activeAccountID: () => "default",
    switchAccount: vi.fn(),
    addAccount: vi.fn(),
  }),
}))

vi.mock("@/lib/authAccess", () => ({
  canAccessAuthenticatedRoutes: () => true,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => queryState,
}))

vi.mock("@/api/appGrants", async () => {
  const actual =
    await vi.importActual<typeof import("@/api/appGrants")>("@/api/appGrants")
  return {
    ...actual,
    approveConsentRequest: (...args: unknown[]) =>
      mocks.approveConsentRequest(...args),
    declineConsentRequest: (...args: unknown[]) =>
      mocks.declineConsentRequest(...args),
  }
})

function setRequest(req: Record<string, unknown>) {
  queryState.isLoading = false
  queryState.isPending = false
  queryState.isError = false
  queryState.data = { consentRequest: req }
}

describe("AppConsent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryState.isLoading = false
    queryState.isPending = false
    queryState.isError = false
    queryState.data = undefined
    mocks.approveConsentRequest.mockResolvedValue({ ok: { ok: true } })
    mocks.declineConsentRequest.mockResolvedValue({ ok: { ok: true } })
  })

  afterEach(() => cleanup())

  it("renders app name, admin email, and the requested scopes", () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      adminEmail: "dev@katana.io",
      status: "pending",
      requestedScopes: ["profile:read:name", "memories:read:main"],
    })
    render(() => <AppConsent />)
    expect(screen.getByText("Katana")).toBeTruthy()
    expect(screen.getByText(/dev@katana.io/)).toBeTruthy()
    expect(screen.getByText("Read your name")).toBeTruthy()
    expect(screen.getByText("Read your personal Space")).toBeTruthy()
  })

  it("names the account the approval applies to, with a way to add another", () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      status: "pending",
      requestedScopes: ["profile:read:name"],
    })
    render(() => <AppConsent />)

    expect(screen.getByText("Approving for")).toBeInTheDocument()
    expect(screen.getByText("u@example.com")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    expect(
      screen.getByRole("button", { name: "Add account" })
    ).toBeInTheDocument()
  })

  it("never pre-checks main-KG scopes and warns about them", () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      status: "pending",
      requestedScopes: ["profile:read:name", "memories:read:main"],
    })
    render(() => <AppConsent />)
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[]
    const nameBox = screen.getByLabelText(/Read your name/) as HTMLInputElement
    const mainBox = screen.getByLabelText(
      /Read your personal Space/
    ) as HTMLInputElement
    expect(boxes.length).toBe(2)
    expect(nameBox.checked).toBe(true)
    expect(mainBox.checked).toBe(false)
    expect(
      screen.getByText(
        /grants access to your personal Space, which is private to you/i
      )
    ).toBeTruthy()
  })

  it("approves with only the user-checked subset", async () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      status: "pending",
      requestedScopes: ["profile:read:name", "memories:read:main"],
    })
    render(() => <AppConsent />)
    // Opt the main scope IN, then approve — both should be sent.
    const mainBox = screen.getByLabelText(
      /Read your personal Space/
    ) as HTMLInputElement
    fireEvent.click(mainBox)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Approve" }))
    flush()
    await waitFor(() =>
      expect(mocks.approveConsentRequest).toHaveBeenCalledWith("consent-123", [
        "profile:read:name",
        "memories:read:main",
      ])
    )
    await waitFor(() =>
      expect(screen.getByText("Access approved")).toBeTruthy()
    )
  })

  it("declines the request", async () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      status: "pending",
      requestedScopes: ["profile:read:name"],
    })
    render(() => <AppConsent />)
    fireEvent.click(screen.getByRole("button", { name: "Decline" }))
    flush()
    await waitFor(() =>
      expect(mocks.declineConsentRequest).toHaveBeenCalledWith("consent-123")
    )
    await waitFor(() =>
      expect(screen.getByText("Request declined")).toBeTruthy()
    )
  })

  it("shows a non-pending request as no longer actionable", () => {
    setRequest({
      consentID: "consent-123",
      appID: "app-1",
      appName: "Katana",
      status: "consumed",
      requestedScopes: ["profile:read:name"],
    })
    render(() => <AppConsent />)
    expect(screen.getByText(/no longer pending/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
  })

  it("shows a not-found state when the request is missing", () => {
    queryState.isError = true
    queryState.data = undefined
    render(() => <AppConsent />)
    expect(screen.getByText(/could not be found/i)).toBeTruthy()
  })
})
