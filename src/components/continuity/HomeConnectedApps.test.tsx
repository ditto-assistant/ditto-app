import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HomeConnectedApps, { homeAppSuggestions } from "./HomeConnectedApps"

// Brand asset loading is covered by ConnectorLogo's own tests; this suite tests state/navigation.
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))

const mocks = vi.hoisted(() => ({
  native: vi.fn(),
  google: vi.fn(),
  catalog: vi.fn(),
  candidates: vi.fn(),
}))
vi.mock("@/hooks/useNativeApps", () => ({
  useNativeApps: () => mocks.native(),
}))
vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => mocks.google(),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: (options: () => { status?: string }) =>
    options().status === "connected" ? mocks.catalog() : mocks.candidates(),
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
  mocks.candidates.mockReturnValue(ready(page()))
})
afterEach(cleanup)

it("never reads pending or placeholder query data and keeps navigation available", () => {
  mocks.native.mockReturnValue(pending())
  mocks.google.mockReturnValue(pending())
  mocks.catalog.mockReturnValue(pending())
  mocks.candidates.mockReturnValue(pending())
  render(() => <HomeConnectedApps onOpenApps={() => {}} />)
  expect(screen.getByText("Checking your connections…")).toBeTruthy()
  expect(screen.getByRole("button", { name: "View apps" })).toBeTruthy()
  expect(screen.queryByText(/0.*connected/)).toBeNull()
})

it("invites connection without claiming an incomplete inventory proves zero apps", () => {
  const open = vi.fn()
  const popup = vi.spyOn(window, "open")
  render(() => <HomeConnectedApps onOpenApps={open} />)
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
  render(() => <HomeConnectedApps onOpenApps={() => {}} />)
  expect(screen.getByText("2+ apps connected")).toBeTruthy()
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  expect(screen.getByText("Connected to your personal account.")).toBeTruthy()
})

it("uses the authoritative total as a lower bound when more pages exist", () => {
  mocks.catalog.mockReturnValue(
    ready(page([catalogApp("notion", "Notion")], 24, "next"))
  )
  render(() => <HomeConnectedApps onOpenApps={() => {}} />)
  expect(screen.getByText("24+ apps connected")).toBeTruthy()
  expect(screen.getAllByRole("listitem")).toHaveLength(1)
})

it("does not label errors as disconnected or expose provider error details", () => {
  const error = pending()
  error.isPlaceholderData = false
  error.isError = true
  mocks.google.mockReturnValue(error)
  render(() => <HomeConnectedApps onOpenApps={() => {}} />)
  expect(screen.getByText("Connection status unavailable")).toBeTruthy()
  expect(screen.queryByText(/0.*connected|first app/)).toBeNull()
})

it("limits suggestions to available apps with literal theme evidence and excludes connected aliases", () => {
  const themes = [
    { id: "meetings", title: "Team meetings" },
    { id: "research", title: "Research documents" },
    { id: "sensitive", title: "My personal world" },
  ]
  const available = [
    { id: "googlecalendar", name: "Google Calendar" },
    { id: "googledrive", name: "Google Drive" },
  ]
  expect(
    homeAppSuggestions(themes, available, new Set(["googlecalendar"]))
  ).toEqual([{ ...available[1], theme: themes[1] }])
  expect(homeAppSuggestions(themes, [], new Set())).toEqual([])
  expect(homeAppSuggestions([themes[2]], available, new Set())).toEqual([])
  mocks.candidates.mockReturnValue(
    ready(
      page(available.map((app) => catalogApp(app.id, app.name, "available")))
    )
  )
  const open = vi.fn()
  render(() => <HomeConnectedApps onOpenApps={open} themes={themes} />)
  expect(screen.getByText("Suggested from “Team meetings”")).toBeTruthy()
  fireEvent.click(
    screen.getByRole("button", { name: /Explore Google Calendar/ })
  )
  expect(open).toHaveBeenCalledTimes(1)
})
