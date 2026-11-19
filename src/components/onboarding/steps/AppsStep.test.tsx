/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioApp } from "@/api/composio"
import type { OnboardingCredits } from "@/api/onboardingProfile"
import AppsStep from "./AppsStep"

const [pendingSlugs, setPendingSlugs] = createSignal<ReadonlySet<string>>(
  new Set()
)

const mocks = vi.hoisted(() => ({
  apps: [] as Partial<ComposioApp>[],
  connect: vi.fn(),
  refetch: vi.fn(),
  release: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "new-user" }) }),
}))

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({
    isSuccess: true,
    get data() {
      return { pages: [{ apps: mocks.apps }] }
    },
    refetch: mocks.refetch,
  }),
  useConnectComposioApp: () => ({ mutate: mocks.connect }),
}))

vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  isComposioAppConnectionPending: (_uid: string, slug: string) =>
    pendingSlugs().has(slug),
  releaseComposioAuthorization: mocks.release,
}))

vi.mock("@/components/apps/GoogleWorkspaceBundle", () => ({
  useGoogleWorkspaceBundle: () => ({
    summary: () => ({ connectedSlugs: [] }),
    isError: () => true,
    refetch: vi.fn(),
  }),
  GoogleWorkspaceBundleDialog: () => null,
}))

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({ isSuccess: false, data: undefined }),
  useGitHubOAuth: () => ({ isConnecting: () => false, connect: vi.fn() }),
}))

vi.mock("@/components/modals/Settings/useChatApps", () => ({
  useChatApps: () => ({ apps: () => [] }),
}))
vi.mock("@/components/modals/Settings/ChatAppDialog", () => ({
  ChatAppDialog: () => null,
}))
vi.mock("@/components/apps/AppIcon", () => ({ default: () => <span /> }))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span />,
}))

const notion = {
  slug: "notion",
  name: "Notion",
  connectionStatus: "available",
} as Partial<ComposioApp>

const renderStep = (credits: OnboardingCredits | null = null) =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <AppsStep
        eyebrow="Step 4"
        role="design"
        credits={credits}
        onContinue={vi.fn()}
        onSkip={vi.fn()}
      />
    </QueryClientProvider>
  ))

const notionTile = () =>
  document.querySelector('[data-onboarding-app="notion"]') as HTMLElement

// DITTO-1818: picking apps in onboarding left some of them neither connected
// nor retryable. Microsoft's and Google's sign-in pages sever the popup, so
// the step read it as closed the moment it opened and dropped the tile back
// to "Connect" while the sign-in was still on screen.
describe("AppsStep single-app connections", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setPendingSlugs(new Set<string>())
    mocks.apps = [{ ...notion }]
    mocks.refetch.mockImplementation(async () => ({
      data: { pages: [{ apps: mocks.apps }] },
    }))
    mocks.connect.mockImplementation(async () => {
      // useConnectComposioApp queues the attempt for verification.
      setPendingSlugs(new Set(["notion"]))
      return {
        redirectUrl: "https://connect.composio.dev/link/notion",
        connectedAccountId: "ca_notion",
      }
    })
    // Once it leaves about:blank for the sign-in page, COOP severs it and the
    // opener only ever sees it as closed.
    vi.stubGlobal(
      "open",
      vi.fn(() => {
        const popup = {
          location: { href: "" },
          get closed() {
            return popup.location.href !== ""
          },
          close: vi.fn(),
        }
        return popup
      })
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("keeps a sign-in that is still in progress visible after its popup is severed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderStep()
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled())
    // Well past the popup-closed poll.
    await vi.advanceTimersByTimeAsync(900)
    flush()

    expect(notionTile().dataset.state).toBe("connecting")
    expect(notionTile().textContent).toContain(
      "Finish signing in to Notion in the other window."
    )
    // A window the person abandoned must not lock the tile.
    const retry = screen.getByRole("button", {
      name: "Try connecting Notion again",
    })
    expect(retry).not.toBeDisabled()
  })

  it("says which app did not connect and offers to try again", async () => {
    renderStep()
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    await vi.waitFor(() =>
      expect(notionTile().dataset.state).toBe("connecting")
    )

    // Verification settled without an account.
    setPendingSlugs(new Set<string>())
    flush()
    await vi.waitFor(() => expect(notionTile().dataset.state).toBe("failed"))

    expect(notionTile().textContent).toContain("Notion didn't connect.")
    fireEvent.click(
      screen.getByRole("button", { name: "Try connecting Notion again" })
    )
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))
  })

  it("shows the app connected when verification finds the account", async () => {
    renderStep()
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    await vi.waitFor(() =>
      expect(notionTile().dataset.state).toBe("connecting")
    )

    mocks.apps = [{ ...notion, connectionStatus: "connected" }]
    const refetchesBefore = mocks.refetch.mock.calls.length
    setPendingSlugs(new Set<string>())
    flush()
    expect(mocks.refetch).toHaveBeenCalledTimes(refetchesBefore + 1)
    await mocks.refetch.mock.results[refetchesBefore]?.value
    flush()

    expect(notionTile().dataset.state).not.toBe("failed")
  })
})

// DITTO-1764: onboarding printed the credit balance as "1B of 5B" while
// Settings > Plans & usage printed the same balance as "$1.00".
describe("AppsStep free credits", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setPendingSlugs(new Set<string>())
    mocks.apps = [{ ...notion }]
  })
  afterEach(() => cleanup())

  it("shows credits in the dollars Plans & usage uses", () => {
    renderStep({
      signupGrant: 1_000_000_000,
      cap: 5_000_000_000,
      earned: 0,
      eligible: true,
      rewards: [],
      catalog: [],
    })

    expect(screen.getByText("Earn up to $4.00 more free credits")).toBeTruthy()
    expect(screen.getByText("$1.00 of $5.00 credits")).toBeTruthy()
    expect(
      screen.getByText(
        "Each app you connect now adds $1.00 in credits; GitHub and Google Workspace add $2.00 each."
      )
    ).toBeTruthy()
    expect(notionTile().textContent).toContain("+$1.00")
    expect(document.body.textContent).not.toMatch(/\d(\.\d)?B\b/)
  })
})
