// Consent and account forms stay unhydrated: a client render never rewrites native choices.
import "./styles.css"
import {
  type InjectedWalletInfo,
  type WalletAccount,
  watchInjectedWallets,
} from "@/lib/bittensorWallet"

function errorMessageFor(
  form: HTMLFormElement,
  error: unknown,
  walletMessage?: string
): string {
  let message =
    walletMessage ||
    form.dataset.authFailure ||
    "Sign-in could not be completed. Please try again."
  const reference =
    error && typeof error === "object" && "referenceId" in error
      ? error.referenceId
      : null
  if (typeof reference === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(reference))
    message +=
      " " + (form.dataset.authReference || "Reference") + " " + reference
  return message
}

type BittensorStatusOutcome = "enabled" | "disabled" | "error"

async function fetchBittensorEnabled(
  apiURL: string
): Promise<BittensorStatusOutcome> {
  try {
    const parsed = new URL(apiURL)
    const loopback =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]"
    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && loopback)
    )
      return "disabled"
    const response = await fetch(
      new URL("/api/v5/auth/bittensor/status", parsed.origin).toString(),
      { headers: { Accept: "application/json" }, cache: "no-store" }
    )
    if (response.status === 404) return "disabled"
    if (!response.ok) return "error"
    const body = (await response.json().catch(() => null)) as {
      enabled?: unknown
    } | null
    if (!body || typeof body.enabled !== "boolean") return "error"
    return body.enabled ? "enabled" : "disabled"
  } catch {
    return "error"
  }
}

const EMAIL_LINK_QUERY_KEYS = [
  "apiKey",
  "oobCode",
  "mode",
  "lang",
  "continueUrl",
  "tenantId",
] as const

function stripEmailLinkQueryParams(href: string): string {
  const url = new URL(href)
  for (const key of EMAIL_LINK_QUERY_KEYS) url.searchParams.delete(key)
  const search = url.searchParams.toString()
  return `${url.pathname}${search ? `?${search}` : ""}${url.hash}`
}

function isRetryableEmailLinkError(code: string): boolean {
  return (
    code === "auth/invalid-email" ||
    code === "auth/too-many-requests" ||
    code === "auth/network-request-failed"
  )
}

function isIncomingEmailSignInURL(href: string): boolean {
  try {
    const url = new URL(href)
    return (
      url.searchParams.get("mode") === "signIn" &&
      Boolean(url.searchParams.get("oobCode"))
    )
  } catch {
    return false
  }
}

export function wireAuthLoginForm(form: HTMLFormElement): () => void {
  let pending = false
  let stopWatchingWallets: (() => void) | null = null
  const status = form.querySelector<HTMLElement>("[data-auth-status]")!
  const info = form.querySelector<HTMLElement>("[data-auth-info]")
  const emailInput = form.querySelector<HTMLInputElement>("input[name='email']")
  const conflictBanner = form.querySelector<HTMLElement>(
    "[data-auth-conflict-banner]"
  )
  const conflictText = form.querySelector<HTMLElement>(
    "[data-auth-conflict-text]"
  )
  const conflictCancel = form.querySelector<HTMLButtonElement>(
    "[data-auth-conflict-cancel]"
  )
  const emailLinkPanel = form.querySelector<HTMLElement>(
    "[data-auth-email-link-panel]"
  )
  const emailLinkInput = form.querySelector<HTMLInputElement>(
    "[data-auth-email-link-input]"
  )
  const emailLinkComplete = form.querySelector<HTMLButtonElement>(
    "[data-auth-email-link-complete]"
  )
  const emailLinkCancel = form.querySelector<HTMLButtonElement>(
    "[data-auth-email-link-cancel]"
  )
  const sendEmailLinkBtn = form.querySelector<HTMLButtonElement>(
    "[data-auth-send-email-link]"
  )
  const forgotPasswordBtn = form.querySelector<HTMLButtonElement>(
    "[data-auth-forgot-password]"
  )
  const resetPanel = form.querySelector<HTMLElement>("[data-auth-reset-panel]")
  const resetEmailInput = form.querySelector<HTMLInputElement>(
    "[data-auth-reset-email]"
  )
  const resetSubmitBtn = form.querySelector<HTMLButtonElement>(
    "[data-auth-reset-submit]"
  )
  const resetCancelBtn = form.querySelector<HTMLButtonElement>(
    "[data-auth-reset-cancel]"
  )

  try {
    const url = new URL(window.location.href)
    if (url.searchParams.get("method") === "email") {
      if (url.pathname.startsWith("/signup")) {
        const signupDetails = form.querySelector<HTMLDetailsElement>("details")
        if (signupDetails) signupDetails.open = true
      }
      emailInput?.focus()
    }
  } catch {
    // Ignore non-standard synthetic locations.
  }

  const formFields = () => {
    const fields = new FormData(form)
    if (form.dataset.authApiUrl) fields.set("apiURL", form.dataset.authApiUrl)
    if (form.dataset.authAppUrl) fields.set("appURL", form.dataset.authAppUrl)
    return fields
  }

  const clearMessages = () => {
    status.hidden = true
    status.textContent = ""
    if (info) {
      info.hidden = true
      info.textContent = ""
    }
  }

  const showInfo = (message: string) => {
    status.hidden = true
    status.textContent = ""
    if (info) {
      info.textContent = message
      info.hidden = false
    } else {
      status.textContent = message
      status.hidden = false
    }
  }

  const setPending = (value: boolean) => {
    pending = value
    for (const button of form.querySelectorAll<HTMLButtonElement>("button"))
      button.disabled = value
    form.setAttribute("aria-busy", String(value))
  }
  let localizedTaoErrors: Record<string, string> | undefined
  if (form.dataset.authTaoErrors) {
    try {
      const parsed = JSON.parse(form.dataset.authTaoErrors) as unknown
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        localizedTaoErrors = parsed as Record<string, string>
      }
    } catch {
      localizedTaoErrors = undefined
    }
  }
  const showError = (error: unknown, customMessage?: string) => {
    if (info) {
      info.hidden = true
      info.textContent = ""
    }
    const code =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : undefined
    const resolved =
      customMessage ||
      (code === "auth/conflict-email-mismatch"
        ? form.dataset.authConflictMismatch ||
          "Sign in with the same email address to finish linking your account."
        : code === "auth/user-disabled" || code === "account_blocked"
          ? form.dataset.authBlocked
          : undefined)
    status.textContent = errorMessageFor(form, error, resolved)
    status.hidden = false
  }
  const finish = async (
    run: (client: typeof import("./loginClient")) => Promise<void>
  ) => {
    if (pending) return
    setPending(true)
    clearMessages()
    let client: typeof import("./loginClient") | null = null
    try {
      client = await import("./loginClient")
      await run(client)
    } catch (error) {
      showError(
        error,
        client?.formatBittensorAuthError(error, localizedTaoErrors)
      )
    } finally {
      setPending(false)
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    const submitted = event as SubmitEvent
    const intent =
      (submitted.submitter as HTMLButtonElement | null)?.value || "signin"
    const fields = formFields()
    if (
      intent === "signup" &&
      (!String(fields.get("firstName") || "").trim() ||
        !String(fields.get("lastName") || "").trim())
    ) {
      status.textContent =
        form.dataset.authNames ||
        "Enter your first and last name to create an account."
      status.hidden = false
      return
    }
    void finish(async (client) => {
      const outcome = await client.passwordSignIn(fields, intent === "signup")
      if (outcome === "verify") {
        status.textContent =
          form.dataset.authVerify || "Verify your email, then sign in again."
        status.hidden = false
        const resend =
          form.querySelector<HTMLButtonElement>("[data-auth-resend]")
        if (resend) resend.hidden = false
      }
    })
  })
  for (const button of form.querySelectorAll<HTMLButtonElement>(
    "[data-auth-provider]"
  )) {
    button.addEventListener("click", () => {
      const fields = formFields()
      void finish(async (client) => {
        const outcome = await client.providerSignIn(
          button.dataset.authProvider!,
          fields
        )
        if (outcome?.kind === "conflict") {
          if (conflictBanner && conflictText) {
            const prefix =
              form.dataset.authConflictPrefix ||
              "An account with this email already exists using another sign-in method. Sign in with your existing method to link"
            const emailPart = outcome.email ? ` (${outcome.email})` : ""
            conflictText.textContent = `${prefix} ${outcome.providerLabel}${emailPart}.`
            conflictBanner.hidden = false
          }
          if (emailInput && outcome.email && !emailInput.value) {
            emailInput.value = outcome.email
          }
        }
      })
    })
  }
  conflictCancel?.addEventListener("click", () => {
    if (conflictBanner) conflictBanner.hidden = true
    void import("./loginClient").then((client) => client.clearPendingConflict())
  })
  const showValidationError = (
    message: string,
    target?: HTMLInputElement | null
  ) => {
    if (info) info.hidden = true
    status.textContent = message
    status.hidden = false
    target?.focus()
  }
  sendEmailLinkBtn?.addEventListener("click", () => {
    const email = (emailInput?.value || "").trim()
    if (!email || !email.includes("@")) {
      showValidationError(
        form.dataset.authEmailRequired || "Please enter your email address.",
        emailInput
      )
      return
    }
    const fields = formFields()
    void finish(async (client) => {
      await client.sendAuthEmailSignInLink(email, fields)
      showInfo(
        form.dataset.authEmailLinkSent ||
          "Check your inbox for a sign-in link to finish signing in."
      )
    })
  })
  forgotPasswordBtn?.addEventListener("click", () => {
    if (!resetPanel) return
    const opening = resetPanel.hidden
    resetPanel.hidden = !opening
    if (opening && resetEmailInput) {
      resetEmailInput.value = (emailInput?.value || "").trim()
      resetEmailInput.focus()
    }
  })
  resetCancelBtn?.addEventListener("click", () => {
    if (resetPanel) resetPanel.hidden = true
  })
  resetEmailInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    resetSubmitBtn?.click()
  })
  emailLinkInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    emailLinkComplete?.click()
  })
  resetSubmitBtn?.addEventListener("click", () => {
    const email = (resetEmailInput?.value || "").trim()
    if (!email || !email.includes("@")) {
      showValidationError(
        form.dataset.authEmailRequired || "Please enter your email address.",
        resetEmailInput
      )
      return
    }
    const fields = formFields()
    void finish(async (client) => {
      await client.sendAuthPasswordReset(email, fields)
      if (resetPanel) resetPanel.hidden = true
      showInfo(
        form.dataset.authResetSent ||
          "If an account exists for that email, we sent a password reset link."
      )
    })
  })

  // Incoming passwordless email link: capture and immediately strip oobCode
  // from the address bar so the bearer code never stays in history or Referer.
  let pendingIncomingEmailLinkHref: string | null = null
  if (
    typeof window !== "undefined" &&
    isIncomingEmailSignInURL(window.location.href)
  ) {
    pendingIncomingEmailLinkHref = window.location.href
    try {
      window.history.replaceState(
        null,
        "",
        stripEmailLinkQueryParams(pendingIncomingEmailLinkHref)
      )
    } catch {
      // History replacement may be restricted in synthetic test environments.
    }
    const capturedHref = pendingIncomingEmailLinkHref
    void finish(async (client) => {
      if (!client.isAuthEmailSignInLink(capturedHref)) {
        pendingIncomingEmailLinkHref = null
        return
      }
      const storedEmail = client.readPendingAuthEmail()
      if (storedEmail) {
        try {
          await client.completeAuthEmailLinkSignIn(
            storedEmail,
            capturedHref,
            formFields()
          )
          pendingIncomingEmailLinkHref = null
        } catch (error) {
          const code =
            error && typeof error === "object" && "code" in error
              ? String((error as { code?: unknown }).code)
              : ""
          if (isRetryableEmailLinkError(code)) {
            if (emailLinkPanel) {
              emailLinkPanel.hidden = false
              if (emailLinkInput && !emailLinkInput.value) {
                emailLinkInput.value = storedEmail
              }
              emailLinkInput?.focus()
            }
          } else {
            pendingIncomingEmailLinkHref = null
            if (emailLinkPanel) emailLinkPanel.hidden = true
          }
          throw error
        }
      } else if (emailLinkPanel) {
        emailLinkPanel.hidden = false
        emailLinkInput?.focus()
      }
    })
  }
  emailLinkCancel?.addEventListener("click", () => {
    pendingIncomingEmailLinkHref = null
    if (emailLinkPanel) emailLinkPanel.hidden = true
  })
  emailLinkComplete?.addEventListener("click", () => {
    if (!pendingIncomingEmailLinkHref) return
    const email = (emailLinkInput?.value || "").trim()
    if (!email || !email.includes("@")) {
      showValidationError(
        form.dataset.authEmailLinkConfirm ||
          "Enter the email address where you received this sign-in link.",
        emailLinkInput
      )
      return
    }
    const capturedHref = pendingIncomingEmailLinkHref
    const fields = formFields()
    void finish(async (client) => {
      try {
        await client.completeAuthEmailLinkSignIn(email, capturedHref, fields)
        pendingIncomingEmailLinkHref = null
        if (emailLinkPanel) emailLinkPanel.hidden = true
      } catch (error) {
        const code =
          error && typeof error === "object" && "code" in error
            ? String((error as { code?: unknown }).code)
            : ""
        // Keep the captured href when Firebase rejected the attempt without
        // consuming the one-time link (invalid email, rate limit, or network);
        // otherwise clear it so retries do not resubmit a consumed code.
        if (!isRetryableEmailLinkError(code)) {
          pendingIncomingEmailLinkHref = null
          if (emailLinkPanel) emailLinkPanel.hidden = true
        }
        throw error
      }
    })
  })

  form
    .querySelector<HTMLButtonElement>("[data-auth-resend]")
    ?.addEventListener("click", () => {
      void finish(async (client) => {
        await client.resendVerification(formFields())
        status.textContent =
          form.dataset.authVerify || "Verify your email, then sign in again."
        status.hidden = false
      })
    })

  // Browser-only Sign in with TAO: passively watch window.injectedWeb3 and
  // reveal the top provider button only when a Substrate wallet is present
  // and the backend flag is on.
  const taoButton = form.querySelector<HTMLButtonElement>(
    "[data-auth-bittensor]"
  )
  const taoPanel = form.querySelector<HTMLElement>(
    "[data-auth-bittensor-panel]"
  )
  const apiURL = form.dataset.authApiUrl || ""
  if (taoButton && taoPanel && apiURL) {
    let detectedWallets: InjectedWalletInfo[] = []
    let statusKnown: "enabled" | "disabled" | null = null
    let probeInFlight = false
    let retryCount = 0
    let retryTimer: number | undefined
    const RETRY_DELAYS_MS = [2000, 4000, 8000, 15_000, 30_000]

    const closePanel = () => {
      taoPanel.hidden = true
      taoPanel.replaceChildren()
    }

    const createPanelButton = (
      primary: string,
      secondary?: string
    ): HTMLButtonElement => {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className =
        "flex min-h-11 w-full flex-col items-start justify-center rounded-md border border-border bg-input px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent"
      const title = document.createElement("span")
      title.className = "block w-full truncate"
      title.textContent = primary
      btn.appendChild(title)
      if (secondary) {
        const sub = document.createElement("span")
        sub.className =
          "block w-full truncate font-mono text-xs font-normal text-muted-foreground"
        sub.textContent = secondary
        btn.appendChild(sub)
      }
      return btn
    }

    const appendCancelButton = () => {
      const cancel = document.createElement("button")
      cancel.type = "button"
      cancel.className =
        "w-full rounded-md py-2 text-center text-xs font-medium text-muted-foreground hover:text-foreground"
      cancel.textContent = form.dataset.authTaoCancel || "Cancel"
      cancel.addEventListener("click", () => {
        if (!pending) closePanel()
      })
      taoPanel.appendChild(cancel)
    }

    const signWithAccount = (account: WalletAccount) => {
      const fields = formFields()
      void finish(async (client) => {
        const outcome = await client.bittensorWalletSignIn(
          apiURL,
          account,
          fields
        )
        if (outcome === "verify") {
          status.textContent =
            form.dataset.authVerify || "Verify your email, then sign in again."
          status.hidden = false
          const resend =
            form.querySelector<HTMLButtonElement>("[data-auth-resend]")
          if (resend) resend.hidden = false
        }
      })
    }

    const showAccountPicker = (
      client: typeof import("./loginClient"),
      accounts: WalletAccount[]
    ) => {
      taoPanel.replaceChildren()
      const heading = document.createElement("p")
      heading.className = "text-xs font-medium text-muted-foreground"
      heading.textContent =
        form.dataset.authTaoChooseAccount || "Choose your Bittensor coldkey:"
      taoPanel.appendChild(heading)
      for (const account of accounts) {
        const btn = createPanelButton(
          account.name,
          `${client.shortAddress(account.address)} · ${client.walletDisplayName(account.source)}`
        )
        btn.addEventListener("click", () => signWithAccount(account))
        taoPanel.appendChild(btn)
      }
      appendCancelButton()
      taoPanel.hidden = false
    }

    const connectSource = async (source: string) => {
      if (pending) return
      setPending(true)
      status.hidden = true
      let client: typeof import("./loginClient") | null = null
      let accounts: WalletAccount[] | null = null
      try {
        client = await import("./loginClient")
        accounts = await client.connectWalletSource(source)
      } catch (error) {
        showError(
          error,
          client?.formatBittensorAuthError(error, localizedTaoErrors)
        )
        return
      } finally {
        setPending(false)
      }
      if (accounts.length === 1) {
        closePanel()
        signWithAccount(accounts[0]!)
      } else if (client) {
        showAccountPicker(client, accounts)
      }
    }

    const showWalletPicker = (wallets: InjectedWalletInfo[]) => {
      taoPanel.replaceChildren()
      const heading = document.createElement("p")
      heading.className = "text-xs font-medium text-muted-foreground"
      heading.textContent =
        form.dataset.authTaoChooseWallet ||
        "Choose a wallet extension to continue:"
      taoPanel.appendChild(heading)
      for (const wallet of wallets) {
        const btn = createPanelButton(wallet.name)
        btn.addEventListener("click", () => void connectSource(wallet.source))
        taoPanel.appendChild(btn)
      }
      appendCancelButton()
      taoPanel.hidden = false
    }

    taoButton.addEventListener("click", () => {
      if (pending || detectedWallets.length === 0) return
      if (detectedWallets.length === 1) {
        void connectSource(detectedWallets[0]!.source)
      } else {
        showWalletPicker(detectedWallets)
      }
    })

    const clearRetry = () => {
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer)
        retryTimer = undefined
      }
    }

    const probeStatus = () => {
      if (statusKnown === "enabled") {
        taoButton.hidden = detectedWallets.length === 0
        return
      }
      if (detectedWallets.length === 0 || statusKnown !== null || probeInFlight)
        return
      clearRetry()
      probeInFlight = true
      void fetchBittensorEnabled(apiURL)
        .then((outcome) => {
          if (outcome === "error") {
            if (detectedWallets.length > 0) {
              const delay =
                RETRY_DELAYS_MS[
                  Math.min(retryCount, RETRY_DELAYS_MS.length - 1)
                ]!
              retryCount += 1
              retryTimer = window.setTimeout(() => {
                retryTimer = undefined
                probeStatus()
              }, delay)
            }
            return
          }
          statusKnown = outcome
          taoButton.hidden =
            outcome !== "enabled" || detectedWallets.length === 0
        })
        .finally(() => {
          probeInFlight = false
        })
    }

    const onOnline = () => {
      retryCount = 0
      probeStatus()
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        retryCount = 0
        probeStatus()
      }
    }

    const stopWatch = watchInjectedWallets((wallets) => {
      detectedWallets = wallets
      if (wallets.length === 0) {
        taoButton.hidden = true
        closePanel()
        clearRetry()
        return
      }
      probeStatus()
    })
    window.addEventListener("online", onOnline)
    document.addEventListener("visibilitychange", onVisibilityChange)
    stopWatchingWallets = () => {
      stopWatch()
      clearRetry()
      window.removeEventListener("online", onOnline)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }
  return () => stopWatchingWallets?.()
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-auth-login]"
)) {
  wireAuthLoginForm(form)
}
// Progressive enhancement for grouped CLI permission checkboxes on /device
// (DITTO-4008). Without JS, native FormData still posts `permission_group_all`
// and `permission` directly; with JS, group "Allow all" toggles sync the group's
// individual checkboxes, indeterminate states, and counts immediately.
export function wireCLIDevicePermissionForm(form: HTMLFormElement): void {
  const itemBoxes = [
    ...form.querySelectorAll<HTMLInputElement>(
      "input[type='checkbox'][name='permission'][data-permission-group]"
    ),
  ]
  if (itemBoxes.length === 0) return
  const groupAllBoxes = [
    ...form.querySelectorAll<HTMLInputElement>(
      "input[type='checkbox'][name='permission_group_all'][data-permission-group-all]"
    ),
  ]
  const summary = form.querySelector<HTMLElement>("[data-permission-summary]")
  const groupCounters = [
    ...form.querySelectorAll<HTMLElement>("[data-permission-group-count]"),
  ]
  const total = itemBoxes.length

  const formatCount = (
    template: string | undefined,
    fallback: string,
    checked: number,
    countTotal: number
  ) =>
    (template || fallback)
      .replace("__CHECKED__", String(checked))
      .replace("__TOTAL__", String(countTotal))

  const sync = () => {
    let totalChecked = 0
    const byGroup = new Map<string, { checked: number; total: number }>()
    for (const box of itemBoxes) {
      const group = box.dataset.permissionGroup || ""
      const entry = byGroup.get(group) ?? { checked: 0, total: 0 }
      entry.total += 1
      if (box.checked) {
        entry.checked += 1
        totalChecked += 1
      }
      byGroup.set(group, entry)
    }
    for (const allBox of groupAllBoxes) {
      const group = allBox.dataset.permissionGroupAll || ""
      const stats = byGroup.get(group) ?? { checked: 0, total: 0 }
      allBox.checked = stats.total > 0 && stats.checked === stats.total
      allBox.indeterminate = stats.checked > 0 && stats.checked < stats.total
    }
    for (const counter of groupCounters) {
      const group = counter.dataset.permissionGroupCount || ""
      const stats = byGroup.get(group)
      if (stats) {
        counter.textContent = formatCount(
          counter.dataset.permissionGroupTemplate,
          "__CHECKED__ of __TOTAL__ selected",
          stats.checked,
          stats.total
        )
      }
    }
    if (summary) {
      summary.textContent = formatCount(
        summary.dataset.permissionSummaryTemplate,
        "__CHECKED__ of __TOTAL__ allowed",
        totalChecked,
        total
      )
    }
  }

  for (const allBox of groupAllBoxes) {
    allBox.addEventListener("change", () => {
      const group = allBox.dataset.permissionGroupAll || ""
      const next = allBox.checked
      for (const box of itemBoxes) {
        if (box.dataset.permissionGroup === group) box.checked = next
      }
      sync()
    })
  }
  for (const box of itemBoxes) {
    box.addEventListener("change", sync)
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) sync()
  })
  sync()
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-cli-device-form='true']"
)) {
  wireCLIDevicePermissionForm(form)
}
// Prevent accidental repeated decisions without disabling fields before the
// browser captures native FormData. No values or checked states are rewritten.
document.addEventListener("submit", (event) => {
  const form = event.target
  if (
    !(form instanceof HTMLFormElement) ||
    form.hasAttribute("data-auth-login")
  )
    return
  if (form.dataset.authSubmitted === "true") {
    event.preventDefault()
    return
  }
  form.dataset.authSubmitted = "true"
  form.setAttribute("aria-busy", "true")
})
// Back/forward cache restores this DOM and its dataset. Reset only our
// submission latch; keep every value and checked state the person chose.
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return
  for (const form of document.querySelectorAll<HTMLFormElement>(
    "form[data-auth-submitted]"
  )) {
    delete form.dataset.authSubmitted
    form.removeAttribute("aria-busy")
  }
})
// A server-verified trusted identity request still submits through the ordinary POST checks.
document
  .querySelector<HTMLFormElement>("form[data-auth-auto-continue='true']")
  ?.requestSubmit()
const nativeReturn = document.querySelector<HTMLAnchorElement>(
  "a[data-auth-native-return='true']"
)
if (nativeReturn) window.location.assign(nativeReturn.href)
