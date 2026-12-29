import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  MyStoreSubscriptionNotice,
  PreloadStoreSubscription,
} from "@/components/billing/StoreSubscriptionNotice"
import {
  ConfirmationDialogProvider,
  useConfirmationDialog,
} from "@/hooks/useConfirmationDialog"

const mocks = vi.hoisted(() => ({ getPlan: vi.fn() }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: {
      billingProvider: "none",
      subscriptionStatus: "free",
      cancelAtPeriodEnd: false,
      planTier: 0,
    },
    isSuccess: true,
    isError: false,
    isRefetchError: false,
    fetchStatus: "idle",
    dataUpdatedAt: Date.now(),
  }),
}))
vi.mock("@/api/resourceSubscriptions", () => ({
  getResourceSubscription: mocks.getPlan,
}))

function OpenButton() {
  const { showConfirmationDialog } = useConfirmationDialog()
  return (
    <button
      onClick={() =>
        showConfirmationDialog({
          title: "Confirm account deletion",
          content: "This action cannot be undone.",
          notice: () => <MyStoreSubscriptionNotice />,
          confirmLabel: "Delete",
        })
      }
    >
      Open
    </button>
  )
}

const planKey = ["resourceSubscription", "u1", "personal"]

/**
 * Opens the dialog from a settings page that asked for the plan before, as the
 * app does. With `cached` that answer is there and `ageMs` old, so opening the
 * dialog asks again.
 */
async function openDialog(cached?: { status: string; ageMs: number }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  if (cached) mocks.getPlan.mockResolvedValueOnce({ status: cached.status })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Loading fallback={<p>Settings are loading</p>}>
          <PreloadStoreSubscription />
          <OpenButton />
        </Loading>
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  if (cached) {
    await waitFor(() =>
      expect(client.getQueryState(planKey)?.status).toBe("success")
    )
    client.setQueryData(
      planKey,
      { status: cached.status },
      { updatedAt: Date.now() - cached.ageMs }
    )
  }
  if (offline) onlineManager.setOnline(false)
  await fireEvent.click(screen.getByRole("button", { name: "Open" }))
}
let offline = false

async function expectWholeDialog() {
  expect(
    await screen.findByRole("heading", { name: "Confirm account deletion" })
  ).toBeInTheDocument()
  expect(screen.getByText("This action cannot be undone.")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: /Delete/ })).toBeEnabled()
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Cancel/ })).toHaveFocus()
  )
}

beforeEach(() => {
  mocks.getPlan.mockReset().mockReturnValue(new Promise(() => {}))
})
afterEach(() => {
  cleanup()
  offline = false
  onlineManager.setOnline(true)
})

const MINUTE = 60_000
const careful = "If you subscribed through an app store"
const notice = () => screen.queryByTestId("store-subscription-notice")

it("opens whole on a first load that never answers", async () => {
  await openDialog()
  await expectWholeDialog()
  expect(notice()).toHaveTextContent(careful)
})

it("opens whole while cached billing data is refreshed", async () => {
  await openDialog({ status: "native", ageMs: MINUTE })
  await expectWholeDialog()
  expect(notice()).toHaveTextContent("your store subscription")
})

it("opens whole offline, and doesn't trust an old answer", async () => {
  offline = true
  await openDialog({ status: "none", ageMs: 24 * 60 * MINUTE })
  await expectWholeDialog()
  expect(notice()).toHaveTextContent(careful)
})

it("shows nothing new to an account without a plan", async () => {
  await openDialog({ status: "none", ageMs: MINUTE })
  await expectWholeDialog()
  expect(notice()).toBeNull()
})

it("keeps the store buttons out of the dialog's description", async () => {
  await openDialog()
  await expectWholeDialog()
  const described = screen.getByRole("dialog").getAttribute("aria-describedby")
  const description = document.getElementById(described ?? "")
  expect(description).toHaveTextContent("This action cannot be undone.")
  expect(description?.querySelector("button")).toBeNull()
})
