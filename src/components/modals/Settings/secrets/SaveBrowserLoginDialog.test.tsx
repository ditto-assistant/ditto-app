/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import SaveBrowserLoginDialog from "./SaveBrowserLoginDialog"

const mocks = vi.hoisted(() => ({
  putLogin: vi.fn(),
  track: vi.fn(),
  logins: [] as Array<{ name: string; domains: string[] }>,
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))
vi.mock("@/hooks/useSecrets", () => ({
  usePutBrowserLogin: () => ({ mutate: mocks.putLogin, isPending: false }),
  useBrowserLogins: () => ({
    get data() {
      return { logins: mocks.logins }
    },
    isPending: false,
    isSuccess: true,
  }),
}))

// Test values only; nothing here is a real credential.
const fill = (fields: Record<string, string>) => {
  for (const [label, value] of Object.entries(fields)) {
    fireEvent.input(screen.getByLabelText(label), { target: { value } })
    flush()
  }
}

const save = () => {
  fireEvent.click(screen.getByRole("button", { name: "Save login" }))
  flush()
}

describe("SaveBrowserLoginDialog: add a login", () => {
  beforeEach(() => {
    mocks.putLogin.mockReset().mockResolvedValue({})
    mocks.logins = []
  })

  it("saves a pasted sign-in URL as a site-scoped login", async () => {
    const onClose = vi.fn()
    const onSaved = vi.fn()
    render(() => (
      <SaveBrowserLoginDialog open onClose={onClose} onSaved={onSaved} />
    ))
    fill({
      Website: "https://github.com/login",
      "Username or email": "octo-test@example.test",
      Password: "synthetic-site-password",
      "Name (optional)": "Work",
      "Vault passphrase": "synthetic vault passphrase",
    })
    expect(
      screen.getByText("Only used on github.com, www.github.com")
    ).toBeInTheDocument()
    save()
    expect(mocks.putLogin).toHaveBeenCalledExactlyOnceWith({
      passphrase: "synthetic vault passphrase",
      name: "GITHUB_COM_LOGIN",
      username: "octo-test@example.test",
      password: "synthetic-site-password",
      totpSeed: undefined,
      domains: ["github.com", "www.github.com"],
      description: "Work",
    })
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("gives a second account on the same site its own name", () => {
    mocks.logins = [{ name: "GITHUB_COM_LOGIN", domains: ["github.com"] }]
    render(() => <SaveBrowserLoginDialog open onClose={() => {}} />)
    fill({
      Website: "github.com",
      "Username or email": "second@example.test",
      Password: "synthetic-site-password",
      "Vault passphrase": "synthetic vault passphrase",
    })
    save()
    expect(mocks.putLogin.mock.calls[0]?.[0]).toMatchObject({
      name: "GITHUB_COM_LOGIN_2",
      description: undefined,
    })
  })

  it("prefills the site from the chat card and accepts extra sites and a 2FA key", () => {
    render(() => (
      <SaveBrowserLoginDialog
        open
        onClose={() => {}}
        initialDomains="example.test"
      />
    ))
    expect(screen.getByLabelText("Website")).toHaveValue("example.test")
    const more = screen.getByRole("button", { name: "More options" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(more)
    flush()
    fill({
      "Also use on": "auth.example.test",
      "Two-factor setup key": "JBSW Y3DP EHPK 3PXP",
      "Username or email": "qa@example.test",
      Password: "synthetic-site-password",
      "Vault passphrase": "synthetic vault passphrase",
    })
    save()
    expect(mocks.putLogin.mock.calls[0]?.[0]).toMatchObject({
      name: "EXAMPLE_TEST_LOGIN",
      domains: ["example.test", "www.example.test", "auth.example.test"],
      totpSeed: "JBSWY3DPEHPK3PXP",
    })
  })

  it("explains a bad website inline and saves nothing", () => {
    render(() => <SaveBrowserLoginDialog open onClose={() => {}} />)
    fill({
      Website: "github",
      "Username or email": "qa@example.test",
      Password: "synthetic-site-password",
      "Vault passphrase": "synthetic vault passphrase",
    })
    save()
    expect(screen.getByTestId("add-login-error")).toHaveTextContent(
      "Enter the website, like github.com."
    )
    expect(
      screen.getByText("That doesn't look like a website address.")
    ).toBeInTheDocument()
    expect(mocks.putLogin).not.toHaveBeenCalled()
  })

  it("asks for the passphrase before saving", () => {
    render(() => <SaveBrowserLoginDialog open onClose={() => {}} />)
    fill({
      Website: "github.com",
      "Username or email": "qa@example.test",
      Password: "synthetic-site-password",
    })
    save()
    expect(screen.getByTestId("add-login-error")).toHaveTextContent(
      "Enter your vault passphrase to save it."
    )
    expect(mocks.putLogin).not.toHaveBeenCalled()
  })

  it("shows a server refusal inline without its raw message", async () => {
    mocks.putLogin.mockRejectedValueOnce(
      new DittoBackendError({
        status: 401,
        code: "secrets_wrong_passphrase",
        message: "private server detail",
      })
    )
    const onClose = vi.fn()
    render(() => <SaveBrowserLoginDialog open onClose={onClose} />)
    fill({
      Website: "github.com",
      "Username or email": "qa@example.test",
      Password: "synthetic-site-password",
      "Vault passphrase": "wrong synthetic passphrase",
    })
    save()
    const alert = await screen.findByTestId("add-login-error")
    expect(alert).toHaveTextContent("Couldn't save the login")
    expect(alert).not.toHaveTextContent("private server detail")
    expect(onClose).not.toHaveBeenCalled()
    // The passphrase is cleared so a retry starts clean.
    expect(screen.getByLabelText("Vault passphrase")).toHaveValue("")
  })
})
