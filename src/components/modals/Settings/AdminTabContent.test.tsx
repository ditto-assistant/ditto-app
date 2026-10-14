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
const authState = vi.hoisted(() => ({
  uid: "test-uid",
  companiesEnabled: true,
  companyFlagsPending: false,
  companyFlagsError: false,
  companyFlagsDataPresent: true,
  companyFlagsRevisionRead: undefined as (() => number) | undefined,
  featureRefetch: vi.fn(),
}))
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
vi.mock("@/hooks/useFeatures", () => ({
  FEATURE_ACCESS_QUERY_KEY: "feature-access",
  useFeatureAccess: () => ({
    get isPending() {
      return authState.companyFlagsPending
    },
    get isError() {
      return authState.companyFlagsError
    },
    isLoading: false,
    isFetching: false,
    get dataUpdatedAt() {
      return authState.companyFlagsRevisionRead?.() ?? 1
    },
    status: "success",
    fetchStatus: "idle",
    get data() {
      return authState.companyFlagsDataPresent
        ? { features: { companies: authState.companiesEnabled } }
        : undefined
    },
    refetch: authState.featureRefetch,
  }),
}))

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

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import type { JSX as SolidJSX } from "solid-js"
import { createSignal } from "solid-js"
import { useCompanies } from "@/hooks/useCompanies"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useEntitlements } from "@/hooks/useEntitlements"
import {
  useApps,
  useCreateApp,
  useDeleteApp,
  useUpdateApp,
} from "@/hooks/useAppStore"
import {
  useAdminKeysList,
  useAdminScopeCatalog,
  useCreateAdminKey,
  useRevokeAdminKey,
  useUpdateAdminKey,
} from "@/hooks/useAdminKeys"
import AdminTabContent, {
  AdminKeysManager,
  MyAppsSection,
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
  authState.companiesEnabled = true
  authState.companyFlagsPending = false
  authState.companyFlagsError = false
  authState.companyFlagsDataPresent = true
  authState.companyFlagsRevisionRead = undefined
  authState.featureRefetch.mockClear()
  vi.mocked(requestSettings).mockClear()
  vi.mocked(setSettingsSurfaceTab).mockClear()
  const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }
  vi.mocked(useCreateAdminKey).mockReturnValue(mutation as never)
  vi.mocked(useUpdateAdminKey).mockReturnValue(mutation as never)
  vi.mocked(useRevokeAdminKey).mockReturnValue(mutation as never)
  vi.mocked(useCreateApp).mockReturnValue(mutation as never)
  vi.mocked(useApps).mockImplementation(
    (companyId) =>
      useQuery(() => ({
        queryKey: ["adminApps", companyId(), authState.uid],
        queryFn: () => Promise.resolve({ apps: [] }),
      })) as never
  )
  vi.mocked(useUpdateApp).mockReturnValue(mutation as never)
  vi.mocked(useDeleteApp).mockReturnValue(mutation as never)
  vi.mocked(useEntitlements).mockReturnValue({
    isLoading: false,
    isPending: false,
    data: undefined,
  } as never)
})

describe("AdminKeysManager query reset retention", () => {
  it("keeps the focused key editor and keyed row through delayed fresh responses", async () => {
    let resolveKeys!: (value: unknown) => void
    let resolveScopes!: (value: unknown) => void
    let keysCall = 0
    let scopesCall = 0
    const firstKey = {
      id: 7,
      name: "Original key",
      scopes: ["memories:read:main"],
      createdAt: new Date("2026-01-01"),
      revoked: false,
    }
    const firstScope = {
      key: "memories:read:main",
      resource: "memories",
      action: "read" as const,
      description: "Original scope",
    }
    let client!: QueryClient

    vi.mocked(useAdminScopeCatalog).mockImplementation(
      () =>
        useQuery(() => ({
          queryKey: ["adminScopes", authState.uid],
          queryFn: () => {
            scopesCall++
            if (scopesCall === 1)
              return Promise.resolve({ scopes: [firstScope], all: "*" })
            return new Promise((resolve) => (resolveScopes = resolve))
          },
        })) as never
    )
    vi.mocked(useAdminKeysList).mockImplementation(
      (appId) =>
        useQuery(() => ({
          queryKey: ["adminKeys", appId(), authState.uid],
          queryFn: () => {
            keysCall++
            if (keysCall === 1) return Promise.resolve({ keys: [firstKey] })
            return new Promise((resolve) => (resolveKeys = resolve))
          },
        })) as never
    )

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(() => (
      <QueryClientProvider client={client}>
        <AdminKeysManager appId={APP_ID} />
      </QueryClientProvider>
    ))

    await screen.findByText("Original key")
    const row = screen.getByText("Original key").closest("div")!
    fireEvent.click(screen.getByRole("button", { name: "Edit key" }))
    const editor = screen.getByLabelText("Name", { selector: "#edit-name-7" })
    fireEvent.input(editor, { target: { value: "Unsaved key draft" } })
    editor.focus()

    const reset = Promise.all([
      client.resetQueries({
        queryKey: ["adminScopes", authState.uid],
        exact: true,
      }),
      client.resetQueries({
        queryKey: ["adminKeys", APP_ID, authState.uid],
        exact: true,
      }),
    ])
    await waitFor(() => {
      expect(
        client.getQueryState(["adminKeys", APP_ID, authState.uid])?.fetchStatus
      ).toBe("fetching")
    })
    expect(screen.getByText("Original key").closest("div")).toBe(row)
    expect(screen.getByDisplayValue("Unsaved key draft")).toBe(editor)
    expect(document.activeElement).toBe(editor)
    expect(screen.queryByText("Loading keys…")).toBeNull()

    resolveScopes({
      scopes: [{ ...firstScope, description: "Fresh scope" }],
      all: "*",
    })
    resolveKeys({ keys: [{ ...firstKey, name: "Fresh key" }] })
    await reset
    await screen.findByText("Fresh key")
    expect(screen.getByText("Fresh key").closest("div")).toBe(row)
    expect(screen.getByDisplayValue("Unsaved key draft")).toBe(editor)
    expect(document.activeElement).toBe(editor)
  })
})

describe("MyAppsSection query reset retention", () => {
  it("retains an expanded app and focused listing draft, then clears it for a warm company switch", async () => {
    const originalApp = {
      appID: APP_ID,
      name: "Original app",
      enabled: true,
      archived: false,
      kind: "app",
    }
    const companyBApp = {
      ...originalApp,
      appID: "app-b",
      name: "Company B app",
    }
    let resolveApps!: (value: unknown) => void
    let appsCalls = 0
    let company!: () => string
    let setCompany!: (value: string) => void

    vi.mocked(useApps).mockImplementation(
      (companyId) =>
        useQuery(() => ({
          queryKey: ["adminApps", companyId(), authState.uid],
          queryFn: () => {
            appsCalls++
            if (appsCalls === 1) return Promise.resolve({ apps: [originalApp] })
            return new Promise((resolve) => (resolveApps = resolve))
          },
        })) as never
    )
    vi.mocked(useAdminScopeCatalog).mockImplementation(
      () =>
        useQuery(() => ({
          queryKey: ["adminScopes", authState.uid],
          queryFn: () => Promise.resolve({ scopes: [], all: "*" }),
        })) as never
    )
    vi.mocked(useAdminKeysList).mockImplementation(
      (appId) =>
        useQuery(() => ({
          queryKey: ["adminKeys", appId(), authState.uid],
          queryFn: () => Promise.resolve({ keys: [] }),
        })) as never
    )
    routeFetch({
      [TRYOUT_URL]: () => Promise.resolve(existingTryoutLink),
      [PUBLISH_URL]: () => Promise.resolve(existingPublishRequest),
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(["adminApps", "company-b", authState.uid], {
      apps: [companyBApp],
    })
    render(() => {
      ;[company, setCompany] = createSignal("company-a")
      return (
        <QueryClientProvider client={client}>
          <MyAppsSection companyId={company()} />
        </QueryClientProvider>
      )
    })

    await screen.findByText("Original app")
    const row = screen.getByText("Original app").closest("div.rounded-lg")!
    fireEvent.click(screen.getByText("Original app"))
    const tagline = await screen.findByPlaceholderText("Tagline (one line)")
    fireEvent.input(tagline, { target: { value: "Unsaved listing draft" } })
    tagline.focus()

    const reset = client.resetQueries({
      queryKey: ["adminApps", "company-a", authState.uid],
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["adminApps", "company-a", authState.uid])
          ?.fetchStatus
      ).toBe("fetching")
    )
    expect(document.body.contains(row)).toBe(true)
    expect(row).toHaveTextContent("Original app")
    expect(screen.getByDisplayValue("Unsaved listing draft")).toBe(tagline)
    expect(document.activeElement).toBe(tagline)
    expect(screen.queryByText("Loading apps…")).toBeNull()

    resolveApps({ apps: [{ ...originalApp, name: "Fresh app" }] })
    await reset
    await waitFor(() => expect(row).toHaveTextContent("Fresh app"))
    expect(document.body.contains(row)).toBe(true)
    expect(row).toHaveTextContent("Fresh app")
    expect(screen.getByDisplayValue("Unsaved listing draft")).toBe(tagline)

    let resolveTryout!: (value: unknown) => void
    let resolvePublish!: (value: unknown) => void
    routeFetch({
      [TRYOUT_URL]: () => new Promise((resolve) => (resolveTryout = resolve)),
      [PUBLISH_URL]: () => new Promise((resolve) => (resolvePublish = resolve)),
    })
    const nestedReset = Promise.all([
      client.resetQueries({
        queryKey: ["appTryoutLink", APP_ID, authState.uid],
        exact: true,
      }),
      client.resetQueries({
        queryKey: ["appPublishRequest", APP_ID, authState.uid],
        exact: true,
      }),
    ])
    await waitFor(() => {
      expect(
        client.getQueryState(["appTryoutLink", APP_ID, authState.uid])
          ?.fetchStatus
      ).toBe("fetching")
      expect(
        client.getQueryState(["appPublishRequest", APP_ID, authState.uid])
          ?.fetchStatus
      ).toBe("fetching")
    })
    expect(screen.getByDisplayValue("Unsaved listing draft")).toBe(tagline)
    expect(document.activeElement).toBe(tagline)
    expect(screen.queryByText("Loading listing…")).toBeNull()
    expect(screen.queryByText("Loading tryout link…")).toBeNull()
    resolveTryout({
      tryoutLink: {
        ...existingTryoutLink.tryoutLink,
        acceptURL: "https://ditto.test/apps/tryout/fresh",
      },
    })
    resolvePublish({
      ...existingPublishRequest,
      tagline: "Fresh server tagline",
    })
    await nestedReset
    expect(screen.getByDisplayValue("Unsaved listing draft")).toBe(tagline)

    setCompany("company-b")
    await screen.findByText("Company B app")
    expect(screen.queryByDisplayValue("Unsaved listing draft")).toBeNull()
    expect(screen.queryByText("Fresh app")).toBeNull()
  })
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
  it("keeps the mounted surface through a delayed same-user companies reset", async () => {
    let resolveCompanies!: (value: unknown) => void
    let calls = 0
    vi.mocked(useCompanies).mockImplementation(
      () =>
        useQuery(() => ({
          queryKey: ["companies", authState.uid],
          queryFn: () => {
            calls++
            if (calls === 1)
              return Promise.resolve({
                companies: [
                  {
                    id: "personal-real",
                    name: "Personal",
                    kind: "personal",
                    role: "owner",
                    slug: "me",
                  },
                ],
              })
            return new Promise((resolve) => (resolveCompanies = resolve))
          },
        })) as never
    )
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AdminTabContent />
      </QueryClientProvider>
    ))
    const editor = await screen.findByRole("button", {
      name: /Create an org/,
    })
    expect(screen.getByRole("combobox", { name: "App owner" })).toHaveValue(
      "personal-real"
    )
    expect(screen.getByRole("textbox", { name: "New app name" })).toBeEnabled()
    expect(screen.queryByText("Choose a company first")).toBeNull()
    editor.focus()

    const reset = client.resetQueries({
      queryKey: ["companies", authState.uid],
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["companies", authState.uid])?.fetchStatus
      ).toBe("fetching")
    )
    expect(screen.getByRole("button", { name: /Create an org/ })).toBe(editor)
    expect(document.activeElement).toBe(editor)
    expect(screen.queryByText("Loading…")).toBeNull()

    resolveCompanies({
      companies: [
        {
          id: "personal-real",
          name: "Personal",
          kind: "personal",
          role: "owner",
          slug: "me",
        },
      ],
    })
    await reset
    expect(screen.getByRole("button", { name: /Create an org/ })).toBe(editor)
  })

  it("adopts only the exact warm cache for a new UID", async () => {
    let invalidate!: () => void
    vi.mocked(useCompanies).mockImplementation(() => {
      const [tick, setTick] = createSignal(0)
      invalidate = () => setTick((value) => value + 1)
      return useQuery(() => {
        tick()
        return {
          queryKey: ["companies", authState.uid],
          queryFn: () => new Promise<never>(() => {}),
        }
      }) as never
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(
      ["companies", "test-uid"],
      { companies: [] },
      { updatedAt: 100 }
    )
    client.setQueryData(
      ["companies", "other-user"],
      {
        companies: [
          { id: "company-b", name: "Company B", kind: "team", role: "owner" },
        ],
      },
      { updatedAt: 200 }
    )
    render(() => (
      <QueryClientProvider client={client}>
        <AdminTabContent />
      </QueryClientProvider>
    ))
    await screen.findByRole("button", { name: "Open Companies" })

    authState.uid = "other-user"
    invalidate()
    await screen.findByRole("option", { name: /Company B/ })
    expect(screen.queryByText("Loading…")).toBeNull()
  })
})

describe("AdminTabContent company destination gating", () => {
  const renderWithMembership = () => {
    vi.mocked(useCompanies).mockImplementation(
      () =>
        useQuery(() => ({
          queryKey: ["companies", authState.uid],
          queryFn: async () => ({
            companies: [
              {
                id: "team-editor",
                name: "Design team",
                slug: "design-team",
                kind: "company",
                role: "editor",
              },
            ],
          }),
        })) as never
    )
    return renderWithClient(() => <AdminTabContent />)
  }

  it("explains eligible company roles and opens Companies when enabled", async () => {
    renderWithMembership()

    await screen.findByRole("heading", {
      name: "App development needs an eligible company",
    })
    expect(
      screen.getByRole("heading", {
        name: "App development needs an eligible company",
      }).parentElement
    ).toHaveTextContent("Your company membership is available, but")
    const openCompanies = await screen.findByRole("button", {
      name: "Open Companies",
    })

    fireEvent.click(openCompanies)

    expect(requestSettings).toHaveBeenCalledOnce()
    expect(setSettingsSurfaceTab).toHaveBeenCalledWith("companies")
  })

  it("distinguishes pending company access from a disabled feature", async () => {
    authState.companiesEnabled = false
    authState.companyFlagsPending = true
    renderWithMembership()
    await screen.findByText("Checking company access…")
    expect(
      screen.queryByText("Company settings are not available for this account.")
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Open Companies" })).toBeNull()
  })

  it("distinguishes a company flag fetch failure from an authoritative disabled flag", async () => {
    authState.companiesEnabled = false
    authState.companyFlagsError = true
    authState.companyFlagsDataPresent = false
    renderWithMembership()
    const retry = await screen.findByRole("button", {
      name: "Retry company access",
    })
    expect(
      screen.queryByText("Company settings are not available for this account.")
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Open Companies" })).toBeNull()
    fireEvent.click(retry)
    expect(authState.featureRefetch).toHaveBeenCalledOnce()
  })

  it("keeps cached enabled company access visible after a failed refetch", async () => {
    authState.companyFlagsError = true
    renderWithMembership()

    expect(
      await screen.findByRole("button", { name: "Open Companies" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Company access couldn't be checked.")).toBeNull()
  })

  it("removes company actions when a successful flag refetch revokes access", async () => {
    const [revision, setRevision] = createSignal(1)
    authState.companyFlagsRevisionRead = revision
    renderWithMembership()

    expect(
      await screen.findByRole("button", { name: "Open Companies" })
    ).toBeInTheDocument()
    authState.companiesEnabled = false
    setRevision(2)

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Companies" })
      ).toBeNull()
    )
    expect(
      screen.getByText("Company settings are not available for this account.")
    ).toBeInTheDocument()
  })

  it("does not offer the Companies destination when its feature is disabled", async () => {
    authState.companiesEnabled = false
    renderWithMembership()

    await screen.findByRole("heading", {
      name: "App development needs an eligible company",
    })

    expect(
      screen.queryByRole("button", { name: "Open Companies" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Company settings are not available for this account.")
    ).toBeInTheDocument()
    expect(requestSettings).not.toHaveBeenCalled()
    expect(setSettingsSurfaceTab).not.toHaveBeenCalled()
  })
})
