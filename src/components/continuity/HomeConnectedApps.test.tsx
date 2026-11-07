import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import type { User } from "firebase/auth"
import type { ComposioApp } from "@/api/composio"
import HomeConnectedApps from "./HomeConnectedApps"

// Brand asset loading is covered by ConnectorLogo's own tests; this suite tests state/navigation.
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))

const mocks = vi.hoisted(() => ({
  native: vi.fn(),
  google: vi.fn(),
  catalog: vi.fn(),
  recommendations: vi.fn(),
  enabled: (() => false) as () => boolean,
  user: (() => ({ uid: "account-a" })) as () => User | null,
  flag: (() => true) as () => boolean,
}))
vi.mock("@/hooks/useNativeApps", () => ({
  useNativeApps: () => mocks.native(),
}))
vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => mocks.google(),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => mocks.catalog(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => mocks.flag() }))
vi.mock("@/hooks/useAppRecommendations", () => ({
  useAppRecommendations: (enabled: () => boolean) => {
    mocks.enabled = enabled
    return mocks.recommendations()
  },
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key])),
}))

const ready = <T,>(data: T) => ({
  data,
  isSuccess: true,
  isError: false,
  isRefetchError: false,
  isPlaceholderData: false,
})
const pending = () => ({
  get data(): never {
    throw new Error("Unguarded pending query read")
  },
  isSuccess: false,
  isError: false,
  isRefetchError: false,
  isPlaceholderData: true,
})
const page = (
  apps: unknown[] = [],
  total = apps.length,
  nextCursor?: string
) => ({ pages: [{ apps, total, nextCursor }] })
const catalogApp = (
  slug: string,
  name: string,
  connectionStatus = "connected"
) => ({ slug, name, connectionStatus, iconUrl: "" })
beforeEach(() => {
  vi.clearAllMocks()
  mocks.native.mockReturnValue(ready({ apps: [] }))
  mocks.google.mockReturnValue(ready({ isConnected: false, accounts: [] }))
  mocks.catalog.mockReturnValue(ready(page()))
  mocks.recommendations.mockReturnValue(
    ready({ apps: [], basis: "personalized" })
  )
  mocks.user = () => ({ uid: "account-a" }) as User
  mocks.flag = () => true
})
afterEach(cleanup)

it("never reads pending or placeholder query data and keeps navigation available", () => {
  mocks.native.mockReturnValue(pending())
  mocks.google.mockReturnValue(pending())
  mocks.catalog.mockReturnValue(pending())
  mocks.recommendations.mockReturnValue(pending())
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  expect(screen.getByText("Checking your connections…")).toBeTruthy()
  expect(screen.getByRole("button", { name: "View apps" })).toBeTruthy()
  expect(screen.queryByText(/0.*connected/)).toBeNull()
})

it("invites connection without claiming an incomplete inventory proves zero apps", () => {
  const open = vi.fn()
  const popup = vi.spyOn(window, "open")
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={open} />)
  expect(screen.getByText("Connect the apps you use")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Connect an app" }))
  expect(open).toHaveBeenCalledTimes(1)
  expect(popup).not.toHaveBeenCalled()
  popup.mockRestore()
  expect(screen.queryByText(/0.*connected|first app/)).toBeNull()
})

it("deduplicates connected service aliases and multiple Google accounts", () => {
  mocks.native.mockReturnValue(
    ready({
      apps: [
        {
          id: "google-calendar",
          name: "Google Calendar",
          enabled: true,
          connectionStatus: "connected",
          statusUnavailable: false,
        },
      ],
    })
  )
  mocks.catalog.mockReturnValue(
    ready(
      page([
        catalogApp("googlecalendar", "Google Calendar"),
        catalogApp("gmail", "Gmail"),
      ])
    )
  )
  mocks.google.mockReturnValue(
    ready({
      isConnected: true,
      accounts: [{ id: "a" }, { id: "b" }],
      calendarEnabled: true,
      gmailEnabled: true,
    })
  )
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  expect(screen.getByText("2+ apps connected")).toBeTruthy()
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  expect(screen.getByText("Connected to your personal account.")).toBeTruthy()
})

it("uses the authoritative total as a lower bound when more pages exist", () => {
  mocks.catalog.mockReturnValue(
    ready(page([catalogApp("notion", "Notion")], 24, "next"))
  )
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  expect(screen.getByText("24+ apps connected")).toBeTruthy()
  expect(screen.getAllByRole("listitem")).toHaveLength(1)
})

it("does not label errors as disconnected or expose provider error details", () => {
  const error = pending()
  error.isPlaceholderData = false
  error.isError = true
  mocks.google.mockReturnValue(error)
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  expect(screen.getByText("Connection status unavailable")).toBeTruthy()
  expect(screen.queryByText(/0.*connected|first app/)).toBeNull()
})

const recommendation = (
  slug: string,
  changes: Partial<ComposioApp> = {}
): ComposioApp => ({
  slug,
  name: slug,
  description: "An available app",
  categories: [],
  toolCount: 2,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "",
  source: "composio",
  connections: [],
  connectionStatus: "available",
  maxConnections: 10,
  recommendationReason: "mentioned",
  ...changes,
})

it("keeps the recommendation request disabled until an explicit choice and limits eligible results to two", () => {
  mocks.recommendations.mockReturnValue(
    ready({
      apps: [
        recommendation("notion"),
        recommendation("asana"),
        recommendation("trello"),
      ],
      basis: "personalized",
    })
  )
  const open = vi.fn()
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={open} />)
  expect(mocks.enabled()).toBe(false)
  expect(screen.queryByRole("button", { name: /Explore/ })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Suggest apps for me" }))
  flush()
  expect(mocks.enabled()).toBe(true)
  expect(
    screen.getByText("Based on your memories and work with Ditto.")
  ).toBeTruthy()
  expect(screen.getAllByRole("button", { name: /Explore/ })).toHaveLength(2)
  expect(screen.queryByText("Explore trello")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /Explore notion/ }))
  expect(open).toHaveBeenCalledTimes(1)
})

it.each(["flag", "scope", "account"])(
  "hides and resets personal suggestions when %s changes, including returning to the original context",
  (change) => {
    const [flag, setFlag] = createSignal(true)
    const [personal, setPersonal] = createSignal(true)
    const [user, setUser] = createSignal<User | null>({
      uid: "account-a",
    } as User)
    mocks.flag = flag
    mocks.user = user
    mocks.recommendations.mockReturnValue(
      ready({ apps: [recommendation("private-app")], basis: "personalized" })
    )
    render(() => (
      <HomeConnectedApps personalScope={personal()} onOpenApps={() => {}} />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Suggest apps for me" }))
    flush()
    expect(mocks.enabled()).toBe(true)
    if (change === "flag") setFlag(false)
    if (change === "scope") setPersonal(false)
    if (change === "account") setUser({ uid: "account-b" } as User)
    flush()
    expect(mocks.enabled()).toBe(false)
    expect(screen.queryByText("Explore private-app")).toBeNull()
    setFlag(true)
    setPersonal(true)
    setUser({ uid: "account-a" } as User)
    flush()
    expect(mocks.enabled()).toBe(false)
    expect(screen.queryByText("Explore private-app")).toBeNull()
  }
)

it("does not offer personal recommendations in a shared scope or with the feature disabled", () => {
  const [scope, setScope] = createSignal(false)
  const [flag, setFlag] = createSignal(true)
  mocks.flag = flag
  render(() => (
    <HomeConnectedApps personalScope={scope()} onOpenApps={() => {}} />
  ))
  expect(
    screen.queryByRole("button", { name: "Suggest apps for me" })
  ).toBeNull()
  expect(mocks.enabled()).toBe(false)
  setFlag(false)
  setScope(true)
  flush()
  expect(
    screen.queryByRole("button", { name: "Suggest apps for me" })
  ).toBeNull()
  expect(mocks.enabled()).toBe(false)
})

it("rechecks current catalog/native identities and excludes already connected or connecting services", () => {
  mocks.google.mockReturnValue(
    ready({ isConnected: true, accounts: [{ id: "a" }], calendarEnabled: true })
  )
  mocks.native.mockReturnValue(
    ready({
      apps: [
        {
          id: "googledrive",
          name: "Drive",
          enabled: true,
          connectionStatus: "connecting",
          statusUnavailable: false,
        },
      ],
    })
  )
  mocks.catalog.mockReturnValue(ready(page([catalogApp("notion", "Notion")])))
  mocks.recommendations.mockReturnValue(
    ready({
      apps: [
        recommendation("googlecalendar"),
        recommendation("googledrive"),
        recommendation("notion"),
        recommendation("asana"),
      ],
      basis: "personalized",
    })
  )
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  fireEvent.click(screen.getByRole("button", { name: "Suggest apps for me" }))
  flush()
  expect(screen.getAllByRole("button", { name: /Explore/ })).toHaveLength(1)
  expect(screen.getByText("Explore asana")).toBeTruthy()
})

it("labels popular fallback honestly instead of claiming memory evidence", () => {
  mocks.recommendations.mockReturnValue(
    ready({ apps: [recommendation("notion")], basis: "popular" })
  )
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  fireEvent.click(screen.getByRole("button", { name: "Suggest apps for me" }))
  flush()
  expect(screen.getByText("Popular apps to try.")).toBeTruthy()
  expect(screen.queryByText(/memories/)).toBeNull()
})

it("keeps pending and failed recommendation reads guarded and offers only an explicit retry", () => {
  const [failed, setFailed] = createSignal(false)
  const refetch = vi.fn()
  mocks.recommendations.mockReturnValue({
    get data(): never {
      throw new Error("Pending/error data must not be read")
    },
    isSuccess: false,
    get isError() {
      return failed()
    },
    refetch,
  })
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  fireEvent.click(screen.getByRole("button", { name: "Suggest apps for me" }))
  flush()
  expect(screen.getByText("Finding apps for you…")).toBeTruthy()
  setFailed(true)
  flush()
  expect(
    screen.getByText("Suggestions couldn't load. You can still browse Apps.")
  ).toBeTruthy()
  expect(refetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Try suggestions again" }))
  expect(refetch).toHaveBeenCalledTimes(1)
})

it("does not degrade connections for a disabled app with unavailable status", () => {
  mocks.native.mockReturnValue(
    ready({
      apps: [
        {
          id: "disabled",
          name: "Disabled",
          enabled: false,
          statusUnavailable: true,
        },
      ],
    })
  )
  render(() => <HomeConnectedApps personalScope={true} onOpenApps={() => {}} />)
  expect(screen.getByText("Connect the apps you use")).toBeInTheDocument()
  expect(
    screen.queryByText("Connection status unavailable")
  ).not.toBeInTheDocument()
})
