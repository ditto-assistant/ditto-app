/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import SecretFormDialog from "./SecretFormDialog"

/**
 * How a refusal from the vault reaches the person who has to fix it.
 *
 * The backend's 400 names the rule it refused on (`code`, backend #2843). The
 * form's job is to put that under the control the rule is about, and to keep
 * working when the code is one it has never heard of.
 */

const mocks = vi.hoisted(() => ({
  putSecret: vi.fn(),
  patchSecret: vi.fn(),
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const idleMutation = (fn: ReturnType<typeof vi.fn>) => ({
  mutate: fn,
  isPending: false,
})

vi.mock("@/hooks/useSecrets", () => ({
  usePutSecret: () => idleMutation(mocks.putSecret),
  usePatchSecret: () => idleMutation(mocks.patchSecret),
  useSecretsVocabulary: () => ({
    data: {
      surfaces: ["chat", "code_mode"],
      tiers: ["standard", "sealed"],
      accessModes: ["ask", "session", "always"],
    },
    isPending: false,
    isSuccess: true,
  }),
}))

/** A 400 shaped like the vault's: the ordinary envelope plus a code. */
const refusal = (code: string | undefined, message: string) =>
  new DittoBackendError({ status: 400, code, message })

/**
 * Fills the create form with something the client-side mirror accepts, so the
 * request is actually attempted and the server's answer is what is on trial.
 */
const submitAValidForm = async () => {
  render(() => <SecretFormDialog open onClose={() => {}} />)
  fireEvent.input(screen.getByLabelText("Name"), {
    target: { value: "STRIPE_KEY" },
  })
  fireEvent.input(screen.getByLabelText("Value"), {
    target: { value: "sk_live_x" },
  })
  fireEvent.input(screen.getByLabelText("Hostnames"), {
    target: { value: "api.stripe.com" },
  })
  fireEvent.input(screen.getByLabelText("Vault passphrase"), {
    target: { value: "correct horse battery" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Save secret" }))
  await waitFor(() => expect(mocks.putSecret).toHaveBeenCalled())
}

/** Hands the pending write the server's answer. */
const answerWith = (error: DittoBackendError) => {
  const [, handlers] = mocks.putSecret.mock.calls[0] as [
    unknown,
    { onError: (error: Error) => void },
  ]
  handlers.onError(error)
}

// The first render in this file pulls in the whole dialog stack and lands well
// past the 5s default on a cold run, which is a slow machine rather than a slow
// assertion — every wait below settles in a tick once it is warm.
describe("SecretFormDialog", { timeout: 30_000 }, () => {
  beforeEach(() => vi.clearAllMocks())

  it("answers a control-level code with the form's own wording", async () => {
    // "Any destination" is this form's name for a picker the server has never
    // seen, so its sentence is the better of the two here — and it is the same
    // sentence the pre-submit path would have shown.
    await submitAValidForm()
    answerWith(
      refusal(
        "allowed_hosts_required",
        'allowedHosts is required; send ["*"] to allow any host'
      )
    )
    await waitFor(() =>
      expect(
        screen.getByText(
          'Name a destination, or choose "Any destination" to allow all.'
        )
      ).toHaveAttribute("id", "secret-hosts-error")
    )
    // The server's own phrasing names a JSON field, which is not a thing the
    // user can see or change.
    expect(screen.queryByText(/allowedHosts is required/)).toBeNull()
  })

  it("shows the server's sentence when the rule names an entry", async () => {
    // The code says a host was wrong; only the message says which one. The
    // server sanitises an echoed entry before sending it, which is what makes
    // rendering it here safe.
    await submitAValidForm()
    answerWith(
      refusal(
        "wildcard_over_public_suffix",
        '"*.co.uk" would match every site under "co.uk"; name a specific domain'
      )
    )
    await waitFor(() =>
      expect(
        screen.getByText(
          '"*.co.uk" would match every site under "co.uk"; name a specific domain'
        )
      ).toHaveAttribute("id", "secret-hosts-error")
    )
  })

  it("puts a surface refusal under the surfaces, not the destinations", async () => {
    // The one code that is not about hosts. Landing it on the destinations
    // field would send the user to edit something that is already correct.
    await submitAValidForm()
    answerWith(
      refusal(
        "unknown_allowed_surface",
        'unknown surface "codemode"; valid surfaces are chat, code_mode'
      )
    )
    await waitFor(() =>
      expect(screen.getByText(/unknown surface "codemode"/)).toHaveAttribute(
        "id",
        "secret-surfaces-error"
      )
    )
    expect(document.getElementById("secret-hosts-error")).toBeNull()
  })

  it("falls back to the generic sentence for a code it does not know", async () => {
    // A backend that has learned a rule since this client shipped. The refusal
    // still has to render as something, and a blank field error is worse than a
    // vague one.
    await submitAValidForm()
    answerWith(refusal("a_rule_invented_after_this_shipped", "nope"))
    await waitFor(() =>
      expect(screen.getByText(/Ditto refused these settings/)).toHaveAttribute(
        "id",
        "secret-hosts-error"
      )
    )
    expect(screen.queryByText("nope")).toBeNull()
  })

  it("falls back to the generic sentence for an uncoded refusal", async () => {
    // Not every validator carries a code, and an uncoded message has not been
    // vetted for what it echoes, so it does not go on screen.
    await submitAValidForm()
    answerWith(refusal(undefined, "invalid secrets request"))
    await waitFor(() =>
      expect(screen.getByText(/Ditto refused these settings/)).toHaveAttribute(
        "id",
        "secret-hosts-error"
      )
    )
    expect(screen.queryByText("invalid secrets request")).toBeNull()
  })
})
