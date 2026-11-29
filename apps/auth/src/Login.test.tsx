/// <reference lib="dom" />
import "@testing-library/jest-dom/vitest"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import AccountChooser from "./AccountChooser"
import type { AuthPageData } from "./contracts"
import { wireAuthLoginForm } from "./entry-client"
import Login from "./Login"

function makePage(overrides: Partial<AuthPageData> = {}): AuthPageData {
  return {
    path: "/login",
    returnTo: "/",
    csrfToken: "a".repeat(64),
    session: null,
    error: null,
    microsoftEnabled: false,
    appURL: "https://app.heyditto.ai/",
    apiURL: "https://api.heyditto.ai",
    ...overrides,
  }
}

describe("auth.heyditto.ai Login", () => {
  afterEach(() => cleanup())

  it("renders Sign in with TAO hidden by default as the first provider option", () => {
    const { container } = render(() => <Login page={makePage()} />)
    const form = container.querySelector<HTMLFormElement>(
      "form[data-auth-login]"
    )
    expect(form?.dataset.authApiUrl).toBe("https://api.heyditto.ai")

    const taoButton = container.querySelector<HTMLButtonElement>(
      "button[data-auth-bittensor]"
    )
    expect(taoButton).not.toBeNull()
    expect(taoButton?.hidden).toBe(true)
    expect(taoButton).toHaveTextContent("Sign in with TAO")
    expect(
      taoButton?.querySelector('[aria-label="TAO logo"] svg')
    ).toBeInTheDocument()

    const providerButtons = Array.from(
      taoButton!.parentElement!.querySelectorAll<HTMLButtonElement>("button")
    )
    expect(providerButtons[0]).toBe(taoButton)
    expect(providerButtons[1]?.dataset.authProvider).toBe("google")
  })

  it("keeps Sign in with TAO hidden without probing status when no Substrate wallet is installed", async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    delete window.injectedWeb3
    try {
      const { container } = render(() => <Login page={makePage()} />)
      const form = container.querySelector<HTMLFormElement>(
        "form[data-auth-login]"
      )!
      const stop = wireAuthLoginForm(form)
      await vi.advanceTimersByTimeAsync(3000)
      expect(
        container.querySelector<HTMLButtonElement>(
          "button[data-auth-bittensor]"
        )?.hidden
      ).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled()
      stop()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it("reveals Sign in with TAO when Taostats is detected and status is enabled, and shows wallet picker when multiple extensions exist", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ enabled: true }), {
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)
    const taostatsEnable = vi.fn()
    const talismanEnable = vi.fn()
    window.injectedWeb3 = {
      talisman: { enable: talismanEnable, version: "1.0.0" },
      taostats: { enable: taostatsEnable, version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    try {
      const { container } = render(() => <Login page={makePage()} />)
      const form = container.querySelector<HTMLFormElement>(
        "form[data-auth-login]"
      )!
      const taoButton = container.querySelector<HTMLButtonElement>(
        "button[data-auth-bittensor]"
      )!
      const panel = container.querySelector<HTMLElement>(
        "[data-auth-bittensor-panel]"
      )!
      const stop = wireAuthLoginForm(form)

      await waitFor(() => expect(taoButton.hidden).toBe(false))
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.heyditto.ai/api/v5/auth/bittensor/status",
        expect.objectContaining({ cache: "no-store" })
      )
      expect(taostatsEnable).not.toHaveBeenCalled()
      expect(talismanEnable).not.toHaveBeenCalled()

      fireEvent.click(taoButton)
      expect(panel.hidden).toBe(false)
      expect(
        Array.from(panel.querySelectorAll("button")).map((b) =>
          b.textContent?.trim()
        )
      ).toEqual(["Taostats", "Talisman", "Cancel"])
      expect(taostatsEnable).not.toHaveBeenCalled()
      expect(talismanEnable).not.toHaveBeenCalled()
      stop()
    } finally {
      delete window.injectedWeb3
      vi.unstubAllGlobals()
    }
  })

  it("retries the status probe after a transient failure when another wallet notification arrives", async () => {
    let rejectFirst: ((error: unknown) => void) | undefined
    const firstFetch = new Promise<Response>((_, reject) => {
      rejectFirst = reject
    })
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(firstFetch)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ enabled: true }), {
          headers: { "Content-Type": "application/json" },
        })
      )
    vi.stubGlobal("fetch", fetchMock)
    window.injectedWeb3 = {
      taostats: { enable: vi.fn(), version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    try {
      const { container } = render(() => <Login page={makePage()} />)
      const form = container.querySelector<HTMLFormElement>(
        "form[data-auth-login]"
      )!
      const taoButton = container.querySelector<HTMLButtonElement>(
        "button[data-auth-bittensor]"
      )!
      const stop = wireAuthLoginForm(form)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      rejectFirst?.(new TypeError("offline"))
      await firstFetch.catch(() => undefined)
      await Promise.resolve()
      await Promise.resolve()
      expect(taoButton.hidden).toBe(true)

      window.injectedWeb3 = {
        taostats: { enable: vi.fn(), version: "1.0.0" },
        talisman: { enable: vi.fn(), version: "1.0.0" },
      } as unknown as NonNullable<Window["injectedWeb3"]>
      window.dispatchEvent(new Event("load"))

      await waitFor(() => expect(taoButton.hidden).toBe(false))
      expect(fetchMock).toHaveBeenCalledTimes(2)
      stop()
    } finally {
      delete window.injectedWeb3
      vi.unstubAllGlobals()
    }
  })

  it("retries failed status probes automatically with backoff and reveals button if wallet reappears", async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ enabled: true }), {
          headers: { "Content-Type": "application/json" },
        })
      )
    vi.stubGlobal("fetch", fetchMock)
    window.injectedWeb3 = {
      taostats: { enable: vi.fn(), version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    try {
      const { container } = render(() => <Login page={makePage()} />)
      const form = container.querySelector<HTMLFormElement>(
        "form[data-auth-login]"
      )!
      const taoButton = container.querySelector<HTMLButtonElement>(
        "button[data-auth-bittensor]"
      )!
      const panel = container.querySelector<HTMLElement>(
        "[data-auth-bittensor-panel]"
      )!
      expect(form.dataset.authTaoErrors).toBeTruthy()
      const stop = wireAuthLoginForm(form)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2000)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(taoButton.hidden).toBe(false)

      window.injectedWeb3 = {
        taostats: { enable: vi.fn(), version: "1.0.0" },
        talisman: { enable: vi.fn(), version: "1.0.0" },
      } as unknown as NonNullable<Window["injectedWeb3"]>
      await vi.advanceTimersByTimeAsync(1000)
      fireEvent.click(taoButton)
      expect(panel.hidden).toBe(false)

      delete window.injectedWeb3
      await vi.advanceTimersByTimeAsync(1000)
      expect(taoButton.hidden).toBe(true)
      expect(panel.hidden).toBe(true)

      window.injectedWeb3 = {
        taostats: { enable: vi.fn(), version: "1.0.0" },
      } as unknown as NonNullable<Window["injectedWeb3"]>
      await vi.advanceTimersByTimeAsync(1000)
      expect(taoButton.hidden).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      stop()
    } finally {
      delete window.injectedWeb3
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it("renders contextual headings for invite, CLI, MCP link, and template app returns", () => {
    const { unmount: u1 } = render(() => (
      <Login
        page={makePage({
          appReturn: "/companies/join/tok",
          loginContext: { kind: "company_invite", companyName: "Omni Aura" },
        })}
      />
    ))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Join Omni Aura"
    )
    u1()

    const { unmount: u2 } = render(() => (
      <Login
        page={makePage({
          appReturn: "/device?intent=claude",
          loginContext: { kind: "cli_connect", label: "Claude Code" },
        })}
      />
    ))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Connect Claude Code"
    )
    u2()

    const { unmount: u3 } = render(() => (
      <Login
        page={makePage({
          appReturn: "/onboarding?template=google-docs-notion",
          loginContext: { kind: "template_docs_notion" },
        })}
      />
    ))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Set up your Docs to Notion agent"
    )
    u3()
  })

  it("strips incoming email-link oobCode from the URL immediately and opens confirmation panel when no stored email exists", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState")
    window.history.replaceState(
      null,
      "",
      "/login?mode=signIn&oobCode=secret-oob-123&apiKey=k&appReturn=%2Fchat"
    )
    try {
      const { container } = render(() => <Login page={makePage()} />)
      const form = container.querySelector<HTMLFormElement>(
        "form[data-auth-login]"
      )!
      const stop = wireAuthLoginForm(form)

      expect(replaceSpy).toHaveBeenCalledWith(
        null,
        "",
        "/login?appReturn=%2Fchat"
      )
      expect(window.location.search).not.toContain("oobCode")
      stop()
    } finally {
      replaceSpy.mockRestore()
      window.history.replaceState(null, "", "/")
    }
  })

  it("toggles the inline forgot-password reset panel prefilled from the email field", () => {
    const { container } = render(() => <Login page={makePage()} />)
    const form = container.querySelector<HTMLFormElement>(
      "form[data-auth-login]"
    )!
    const stop = wireAuthLoginForm(form)
    const emailInput = form.querySelector<HTMLInputElement>(
      "input[name='email']"
    )!
    const forgotBtn = form.querySelector<HTMLButtonElement>(
      "[data-auth-forgot-password]"
    )!
    const resetPanel = form.querySelector<HTMLElement>(
      "[data-auth-reset-panel]"
    )!
    const resetEmail = form.querySelector<HTMLInputElement>(
      "[data-auth-reset-email]"
    )!

    emailInput.value = "person@example.com"
    expect(resetPanel.hidden).toBe(true)
    fireEvent.click(forgotBtn)
    expect(resetPanel.hidden).toBe(false)
    expect(resetEmail.value).toBe("person@example.com")
    stop()
  })
})

describe("auth.heyditto.ai AccountChooser", () => {
  afterEach(() => cleanup())

  it("shows a readable label for email-less wallet accounts", () => {
    render(() => (
      <AccountChooser
        page={makePage({
          session: {
            userID: "wallet-uid",
            email: "",
            emailVerified: false,
            canAccess: true,
            accounts: [
              {
                userID: "wallet-uid",
                email: "",
                emailVerified: false,
                canAccess: true,
                active: true,
              },
            ],
          },
        })}
      />
    ))
    expect(screen.getAllByText("Wallet account").length).toBeGreaterThanOrEqual(
      1
    )
  })
})
