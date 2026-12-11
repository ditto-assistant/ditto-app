/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  homeFlag: false,
  homeEnabled: false,
  mutate: vi.fn(),
  connect: vi.fn(),
}))

const baseStatus = () => ({
  isConnected: true,
  gmailEnabled: false,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
  homeEnabled: state.homeEnabled,
  gcpProjectId: null,
  accounts: [
    {
      id: "acct-1",
      email: "qa@example.com",
      givenName: "",
      familyName: "",
      nickname: "",
      isPrimary: true,
      connectedAt: new Date("2026-11-01T00:00:00Z"),
    },
  ],
})

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => key === "google_home" && state.homeFlag,
}))
vi.mock("@/hooks/useRetainedQueryData", () => ({
  useRetainedQueryData: (q: { data: unknown }) => () => q.data,
}))
vi.mock("@/hooks/useGoogleApps", () => {
  // The fake query is (re)seeded from inside the component's setup, which is
  // an owned scope; a real query cache writes there too.
  const [status, setStatus] = createSignal<ReturnType<
    typeof baseStatus
  > | null>(null, { ownedWrite: true })
  return {
    useGoogleStatus: () => {
      setStatus(baseStatus())
      return {
        get data() {
          return status() ?? undefined
        },
        isError: false,
        refetch: vi.fn(),
      }
    },
    useUpdateGoogleSettings: () => ({
      mutate: (vars: Record<string, unknown>) => {
        state.mutate(vars)
        if (typeof vars.homeEnabled === "boolean") {
          state.homeEnabled = vars.homeEnabled
          setStatus(baseStatus())
        }
        return Promise.resolve()
      },
      isPending: false,
    }),
    useUpdateGoogleAccount: () => ({ mutate: vi.fn(), isPending: false }),
    useDisconnectGoogleAccount: () => ({ mutate: vi.fn(), isPending: false }),
  }
})
vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({ connect: state.connect, isConnecting: () => false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

import { GoogleWorkspacePanel } from "./GoogleWorkspacePanel"

describe("GoogleWorkspacePanel Google Home", () => {
  beforeEach(() => {
    state.homeFlag = false
    state.homeEnabled = false
    state.mutate.mockReset()
    state.connect.mockReset()
  })
  afterEach(cleanup)

  it("hides the Home card when the google_home flag is off", () => {
    render(() => <GoogleWorkspacePanel />)
    expect(screen.queryByTestId("google-home-card")).toBeNull()
  })

  it("saves homeEnabled and offers a reconnect that starts Google OAuth", async () => {
    state.homeFlag = true
    render(() => <GoogleWorkspacePanel />)
    expect(screen.getByTestId("google-home-card")).toBeTruthy()
    expect(screen.queryByText("Reconnect Google")).toBeNull()

    fireEvent.click(screen.getByRole("switch", { name: "Toggle Google Home" }))
    expect(state.mutate).toHaveBeenCalledWith({ homeEnabled: true })

    const reconnect = await waitFor(() => screen.getByText("Reconnect Google"))
    fireEvent.click(reconnect)
    expect(state.connect).toHaveBeenCalledTimes(1)
  })
})
