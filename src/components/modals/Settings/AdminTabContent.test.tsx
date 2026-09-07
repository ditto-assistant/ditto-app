/// <reference lib="dom" />
// PR #2078 P1-5: admin publish and tryout write controls must never overwrite
// server state from loading/error defaults. These tests pin the guards:
// - while the GET is pending, write handlers no-op (zero mutations fired);
// - a real network/500 failure renders a retryable error state, NOT the
//   "create new" empty state, and writes stay blocked;
// - only a true HTTP 404 yields the legit create-new state with writes enabled.
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockPutTryoutLink = vi.fn()
const mockSubmitPublish = vi.fn()
const mockUploadIcon = vi.fn()
const authState = vi.hoisted(() => ({ uid: "test-uid" }))
// Routes the strict queryFns (fetchTryoutLinkOrNone / fetchPublishRequestOrNone)
// per URL so each test controls pending / 404 / 500 / success independently.
const fetchMock = vi.fn<(url: string) => Promise<unknown>>()

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    Archive: Icon,
    Building2: Icon,
    Check: Icon,
    ChevronDown: Icon,
    ClipboardCopy: Icon,
    ExternalLink: Icon,
    KeyRound: Icon,
    Pencil: Icon,
    Plus: Icon,
    RefreshCw: Icon,
    Trash2: Icon,
    Upload: Icon,
    X: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{}, vi.fn()],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: authState.uid }) }),
}))

// The strict per-app queries call fetchDittoAPIOrThrow; @/api/appStore (real,
// for the Zod schemas) imports fetchDittoAPI from the same module.
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => fetchMock(url),
  fetchDittoAPI: vi.fn(),
  parseDittoErrorResponse: vi.fn(),
}))

vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.test",
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/hooks/useAppStore", () => ({
  useApps: vi.fn(),
  useCreateApp: vi.fn(),
  useDeleteApp: vi.fn(),
  useUpdateApp: vi.fn(),
  usePutTryoutLink: () => ({ mutate: mockPutTryoutLink, isPending: false }),
  useSubmitPublishRequest: () => ({
    mutate: mockSubmitPublish,
    isPending: false,
  }),
  useUploadAppIcon: () => ({ mutateAsync: mockUploadIcon, isPending: false }),
}))

vi.mock("@/hooks/useAdminKeys", () => ({
  adminKeyDisplayName: (name: string) => name,
  useAdminKeysList: vi.fn(),
  useAdminScopeCatalog: vi.fn(),
  useCreateAdminKey: vi.fn(),
  useRevokeAdminKey: vi.fn(),
  useUpdateAdminKey: vi.fn(),
}))

vi.mock("@/hooks/useCompanies", () => ({ useCompanies: vi.fn() }))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useAppGrants", () => ({
  isMainScope: (scope: string) => scope.includes(":main"),
  scopeLabel: (scope: string) => scope,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

vi.mock("@/hooks/useEntitlements", () => ({
  usageFor: vi.fn(),
  useEntitlements: vi.fn(),
}))

vi.mock("@/api/entitlements", () => ({
  atLimit: () => false,
  RESOURCE_APP: "app",
  usageLabel: () => "",
}))

vi.mock("@/components/apps/AppIcon", () => {
  const AppIcon = () => <div data-testid="app-icon" />
  return { AppIcon, default: AppIcon }
})

vi.mock("@/components/modals/Settings/AppMetadataEditor", () => ({
  AppMetadataEditor: () => null,
}))

vi.mock("@/components/modals/Settings/AppOAuthConfig", () => ({
  AppOAuthConfig: () => null,
}))

vi.mock("@/components/modals/Settings/InferenceEndpointsSection", () => ({
  default: () => <input aria-label="Endpoint editor name" value="endpoint" />,
}))

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX as SolidJSX } from "solid-js"
import { createSignal } from "solid-js"
import { useCompanies } from "@/hooks/useCompanies"
import AdminTabContent, {
  PublishSection,
  TryoutLinkSection,
} from "@/components/modals/Settings/AdminTabContent"
import { DittoHTTPError } from "@/types/errors"

const APP_ID = "app-1"
const TRYOUT_URL = `/api/v5/admin/apps/${APP_ID}/tryout-link`
const PUBLISH_URL = `/api/v5/admin/apps/${APP_ID}/publish-request`

const pendingForever = () => new Promise<never>(() => {})
const http404 = () => new DittoHTTPError(404, "HTTP 404: not found")
const http500 = () => new DittoHTTPError(500, "HTTP 500: boom")

const existingTryoutLink = {
  tryoutLink: {
    appID: APP_ID,
    token: "tok-123",
    acceptURL: "https://ditto.test/apps/tryout/tok-123",
    enabled: true,
    requestedScopes: ["memories:read:main"],
    scopesLocked: false,
    createdAt: "2026-01-01T00:00:00Z",
    rotatedAt: null,
  },
}

const existingPublishRequest = {
  appId: APP_ID,
  name: "My App",
  tagline: "Existing tagline",
  description: "Existing description",
  iconUrl: "https://cdn.test/icon.png",
  status: "approved",
  reviewNotes: "",
  requestedAt: "2026-01-01T00:00:00Z",
  reviewedAt: null,
}

/** Route the fetch mock per endpoint. Unrouted URLs stay pending forever. */
const routeFetch = (routes: Record<string, () => Promise<unknown>>) => {
  fetchMock.mockImplementation((url: string) => {
    const handler = routes[url]
    return handler ? handler() : pendingForever()
  })
}

const renderWithClient = (ui: () => SolidJSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  ))
}

beforeEach(() => {
  fetchMock.mockReset()
  mockPutTryoutLink.mockClear()
  mockSubmitPublish.mockClear()
  mockUploadIcon.mockClear()
  authState.uid = "test-uid"
})

describe("TryoutLinkSection", () => {
  it("disables the toggle and fires zero mutations while the link query is pending", () => {
    routeFetch({ [TRYOUT_URL]: pendingForever })

    renderWithClient(() => <TryoutLinkSection appId={APP_ID} />)

    expect(screen.getByText("Loading tryout link…")).toBeInTheDocument()
    const toggle = screen.getByRole("button", { name: "Create link" })
    expect(toggle).toBeDisabled()

    // Dispatch a click anyway: the handler's defense-in-depth guard must no-op.
    fireEvent.click(toggle)
    expect(mockPutTryoutLink).not.toHaveBeenCalled()
  })

  it("shows a retryable error state on a real failure instead of the create-new state", async () => {
    routeFetch({ [TRYOUT_URL]: () => Promise.reject(http500()) })

    renderWithClient(() => <TryoutLinkSection appId={APP_ID} />)

    await waitFor(() =>
      expect(screen.getByText("Couldn't load tryout link")).toBeInTheDocument()
    )
    // A real failure must NOT be presented as "nothing exists yet".
    expect(screen.queryByText(/No tryout link yet/)).not.toBeInTheDocument()

    const toggle = screen.getByRole("button", { name: "Create link" })
    expect(toggle).toBeDisabled()
    fireEvent.click(toggle)
    expect(mockPutTryoutLink).not.toHaveBeenCalled()

    // Retry refetches instead of silently pretending the link is gone.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it("treats a 404 as the legit create-new state and allows creating a link", async () => {
    routeFetch({ [TRYOUT_URL]: () => Promise.reject(http404()) })

    renderWithClient(() => <TryoutLinkSection appId={APP_ID} />)

    await waitFor(() =>
      expect(screen.getByText(/No tryout link yet/)).toBeInTheDocument()
    )
    expect(
      screen.queryByText("Couldn't load tryout link")
    ).not.toBeInTheDocument()

    const toggle = screen.getByRole("button", { name: "Create link" })
    expect(toggle).not.toBeDisabled()
    fireEvent.click(toggle)
    expect(mockPutTryoutLink).toHaveBeenCalledTimes(1)
    expect(mockPutTryoutLink).toHaveBeenCalledWith({
      appId: APP_ID,
      enabled: true,
      requestedScopes: [],
      rotate: undefined,
    })
  })

  it("keeps existing scopes intact when toggling a loaded link (success path)", async () => {
    routeFetch({
      [TRYOUT_URL]: () => Promise.resolve(existingTryoutLink),
    })

    renderWithClient(() => <TryoutLinkSection appId={APP_ID} />)

    const toggle = await screen.findByRole("button", { name: "Disable" })
    expect(toggle).not.toBeDisabled()
    fireEvent.click(toggle)

    // The PUT must carry the server's scopes, not loading/error defaults.
    expect(mockPutTryoutLink).toHaveBeenCalledWith({
      appId: APP_ID,
      enabled: false,
      requestedScopes: ["memories:read:main"],
      rotate: undefined,
    })
  })
})

describe("PublishSection", () => {
  it("hides the submit control and fires zero mutations while the listing query is pending", () => {
    routeFetch({ [PUBLISH_URL]: pendingForever })

    renderWithClient(() => <PublishSection appId={APP_ID} appName="My App" />)

    expect(screen.getByText("Loading listing…")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /ubmit for review/ })
    ).not.toBeInTheDocument()
    expect(mockSubmitPublish).not.toHaveBeenCalled()
  })

  it("shows a retryable error state on a real failure instead of the blank form", async () => {
    routeFetch({ [PUBLISH_URL]: () => Promise.reject(http500()) })

    renderWithClient(() => <PublishSection appId={APP_ID} appName="My App" />)

    await waitFor(() =>
      expect(screen.getByText("Couldn't load listing")).toBeInTheDocument()
    )
    // The blank submit form must not render — submitting it would replace the
    // real listing metadata with empty defaults.
    expect(
      screen.queryByRole("button", { name: /ubmit for review/ })
    ).not.toBeInTheDocument()
    expect(mockSubmitPublish).not.toHaveBeenCalled()
    expect(
      screen.getByRole("button", { name: "Try Again" })
    ).toBeInTheDocument()
  })

  it("treats a 404 as the legit never-submitted state and allows submitting", async () => {
    routeFetch({ [PUBLISH_URL]: () => Promise.reject(http404()) })

    renderWithClient(() => <PublishSection appId={APP_ID} appName="My App" />)

    const submit = await screen.findByRole("button", {
      name: "Submit for review",
    })
    expect(submit).not.toBeDisabled()
    fireEvent.click(submit)
    expect(mockSubmitPublish).toHaveBeenCalledTimes(1)
    expect(mockSubmitPublish).toHaveBeenCalledWith({
      appId: APP_ID,
      name: "My App",
      tagline: "",
      description: "",
      iconURL: "",
    })
  })

  it("seeds the form from an existing listing and re-submits it (success path)", async () => {
    routeFetch({
      [PUBLISH_URL]: () => Promise.resolve(existingPublishRequest),
    })

    renderWithClient(() => <PublishSection appId={APP_ID} appName="My App" />)

    const submit = await screen.findByRole("button", {
      name: "Re-submit for review",
    })
    fireEvent.click(submit)

    // The submit must carry the seeded server metadata, not blank defaults.
    expect(mockSubmitPublish).toHaveBeenCalledWith({
      appId: APP_ID,
      name: "My App",
      tagline: "Existing tagline",
      description: "Existing description",
      iconURL: "https://cdn.test/icon.png",
    })
  })
})

describe("AdminTabContent refresh retention", () => {
  it("keeps a mounted endpoint editor through a background companies refetch", () => {
    let setPending!: (pending: boolean) => void
    render(() => {
      const [pending, set] = createSignal(false)
      setPending = set
      vi.mocked(useCompanies).mockReturnValue({
        get isSuccess() {
          return !pending()
        },
        get isLoading() {
          return pending()
        },
        get isPending() {
          return pending()
        },
        get data() {
          return { companies: [] }
        },
      } as unknown as ReturnType<typeof useCompanies>)
      return <AdminTabContent />
    })

    const editor = screen.getByLabelText("Endpoint editor name")
    editor.focus()
    setPending(true)

    expect(screen.getByLabelText("Endpoint editor name")).toBe(editor)
    expect(document.activeElement).toBe(editor)
    expect(screen.queryByText("Loading…")).toBeNull()
  })

  it("keeps endpoint tools available after an initial companies error", () => {
    vi.mocked(useCompanies).mockReturnValue({
      isSuccess: false,
      isLoading: false,
      isPending: false,
      isError: true,
      data: undefined,
    } as unknown as ReturnType<typeof useCompanies>)

    render(() => <AdminTabContent />)

    expect(screen.getByLabelText("Endpoint editor name")).toBeInTheDocument()
    expect(screen.getByText("Choose a company first")).toBeInTheDocument()
    expect(screen.queryByText("Loading…")).toBeNull()
  })

  it("does not retain developer content across an account-scope pending transition", () => {
    let setPending!: (pending: boolean) => void
    render(() => {
      const [pending, set] = createSignal(false)
      setPending = set
      vi.mocked(useCompanies).mockReturnValue({
        get isSuccess() {
          return !pending()
        },
        get isLoading() {
          return pending()
        },
        get isPending() {
          return pending()
        },
        get data() {
          return { companies: [] }
        },
      } as unknown as ReturnType<typeof useCompanies>)
      return <AdminTabContent />
    })

    expect(screen.getByLabelText("Endpoint editor name")).toBeInTheDocument()
    authState.uid = "other-user"
    setPending(true)

    expect(screen.queryByLabelText("Endpoint editor name")).toBeNull()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
  })
})
