import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useAcceptTerms } from "./useAcceptTerms"

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(async () => {}),
  navigate: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }), signOut: mocks.signOut }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  hasAcceptedCurrentTOS: () => false,
  useTermsOfService: () => ({
    tos: { id: 7, version: "2.0" },
    status: null,
    tosLoading: false,
    statusLoading: false,
    acceptTOS: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => false,
    hasAccepted: () => false,
    acceptAIDataConsent: vi.fn(),
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

/**
 * Mirrors WelcomeModal: the hook runs in the component body, outside the
 * consent step's own Dialog, and the Decline button lives inside it.
 */
function ConsentStep() {
  const terms = useAcceptTerms({ updateOnly: () => false })
  return (
    <Dialog open>
      <DialogContent>
        <DialogTitle>Meet Ditto</DialogTitle>
        <button type="button" onClick={terms.decline}>
          Decline and sign out
        </button>
      </DialogContent>
    </Dialog>
  )
}

describe("useAcceptTerms decline", () => {
  it("asks to sign out over the open consent step, and signs out", async () => {
    const root = document.createElement("div")
    document.body.appendChild(root)
    render(
      () => (
        <ConfirmationDialogProvider>
          <ConsentStep />
        </ConfirmationDialogProvider>
      ),
      { container: root }
    )
    await screen.findByRole("dialog", { name: "Meet Ditto" })

    fireEvent.click(
      screen.getByRole("button", { name: "Decline and sign out" })
    )
    flush()
    await screen.findByRole("dialog", { name: "Sign out?" })

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
    flush()
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/login"))
  })
})
