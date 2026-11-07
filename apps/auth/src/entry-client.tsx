// Consent and account forms stay unhydrated: a client render never rewrites native choices.
import "./styles.css"
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-auth-login]"
)) {
  let pending = false
  const status = form.querySelector<HTMLElement>("[data-auth-status]")!
  const setPending = (value: boolean) => {
    pending = value
    for (const button of form.querySelectorAll<HTMLButtonElement>("button"))
      button.disabled = value
    form.setAttribute("aria-busy", String(value))
  }
  const finish = async (
    run: (client: typeof import("./loginClient")) => Promise<void>
  ) => {
    if (pending) return
    setPending(true)
    status.hidden = true
    try {
      const client = await import("./loginClient")
      await run(client)
    } catch (error) {
      status.textContent =
        form.dataset.authFailure ||
        "Sign-in could not be completed. Please try again."
      const reference =
        error && typeof error === "object" && "referenceId" in error
          ? error.referenceId
          : null
      if (
        typeof reference === "string" &&
        /^[A-Za-z0-9_-]{1,160}$/.test(reference)
      )
        status.textContent +=
          " " + (form.dataset.authReference || "Reference") + " " + reference
      status.hidden = false
    } finally {
      setPending(false)
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault()
    const submitted = event as SubmitEvent
    const intent =
      (submitted.submitter as HTMLButtonElement | null)?.value || "signin"
    const fields = new FormData(form)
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
      const fields = new FormData(form)
      void finish((client) =>
        client.providerSignIn(button.dataset.authProvider!, fields)
      )
    })
  }
  form
    .querySelector<HTMLButtonElement>("[data-auth-resend]")
    ?.addEventListener("click", () => {
      void finish(async (client) => {
        await client.resendVerification(new FormData(form))
        status.textContent =
          form.dataset.authVerify || "Verify your email, then sign in again."
        status.hidden = false
      })
    })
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
