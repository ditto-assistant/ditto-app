import { randomUUID } from "node:crypto"
import { msg } from "solid-translate"
import { isNavigableOAuthRedirect } from "@/lib/oauthRedirect"
import type {
  AuthConsentStep,
  AuthPageData,
  AuthPublicError,
} from "./contracts"
import {
  parseAppConsentForm,
  parseDevicePermissionsForm,
  parseOAuthConsentForm,
  selectedLinkAccountIDs,
  validOAuthFormParams,
} from "./consentForms"
import {
  actingContext,
  appDeviceURL,
  appReturnURL,
  authAPI,
  authRequestContext,
  authResponse,
  isCLIDeviceIntent,
  loadAuthPage,
  parseDesktopSignInParams,
  publicError,
  readAuthForm,
  readAuthSession,
  safeAppReturn,
  safeReturnTo,
  validAuthPost,
} from "./server"
import type { AuthRequestContext } from "./server"
import { consentRequired, loadConsentStep, recordConsent } from "./consentStep"
import chromeEmailSignInHTML from "./chrome-email-sign-in.html?raw"

interface AuthEvent {
  request: Request
  locals: Record<string, unknown>
  nativeEvent?: { socket?: { remoteAddress?: string } }
}

function field(form: FormData, key: string): string | null {
  const values = form.getAll(key)
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null
}

// The consent step's own copy, the same words as the app's welcome modal.
const consentNotChecked = msg(
  "Tick the box above to agree to the Terms, then press the button again."
)
const consentTermsChanged = msg(
  "The Terms of Service changed since this page opened. Review them, then agree again."
)
const consentTermsMissing = msg(
  "The Terms of Service couldn't load. Check your connection and try again."
)
const consentNotSaved = msg(
  "We couldn't save your agreement. Try again. If it keeps failing, check your connection: a VPN or firewall can block Ditto."
)

// The heyditto CLI sign-in's refusals (DITTO-3976), chosen from the
// backend's status and code, never its message.
const deviceCodeGone = msg(
  "This sign-in code was already used or has expired. Run heyditto login again."
)
const devicePermissionsInvalid = msg(
  "Review the permissions this sign-in asks for, then try again."
)
const deviceRateLimited = msg(
  "Too many attempts. Wait a minute, then try again."
)
const emailUnconfirmed = msg(
  "Confirm your email address first. Open the link in the email we sent you, then try again. If you need a new one, sign out, sign in with your password and ask for it there."
)
const emailNotChecked = msg(
  "We couldn't check your email address. Try again in a moment."
)
const deviceNotApproved = msg("Couldn't approve this sign-in. Try again.")

function emailConfirmationError(result: { code?: string }) {
  if (result.code === "email_confirmation_required") return emailUnconfirmed
  if (result.code === "email_confirmation_unavailable") return emailNotChecked
  return undefined
}

function deviceVerifyError(result: { status: number; code?: string }) {
  const unconfirmed = emailConfirmationError(result)
  if (unconfirmed) return unconfirmed
  if (result.code === "device_permissions_invalid")
    return devicePermissionsInvalid
  if (result.status === 404 || result.status === 410 || result.status === 409)
    return deviceCodeGone
  if (result.status === 429) return deviceRateLimited
  return deviceNotApproved
}

function redirect(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path } })
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}

async function createMissingUser(
  context: AuthRequestContext,
  signup?: { token: string; firstName: string; lastName: string }
) {
  const session = await readAuthSession(context)
  if (!session?.userID) return false
  if (signup) {
    const created = await authAPI(context, "/api/v2/users", {
      method: "POST",
      token: signup.token,
      body: {
        userID: session.userID,
        email: session.email,
        firstName: signup.firstName.slice(0, 100),
        lastName: signup.lastName.slice(0, 100),
      },
    })
    return created.status >= 200 && created.status < 300
  }
  const existing = await authAPI(
    context,
    "/api/v2/users/" + encodeURIComponent(session.userID)
  )
  if (existing.status >= 200 && existing.status < 300) return true
  if (existing.status !== 404 || !session.email) return false
  const account = session.accounts.find(
    (entry) => entry.userID === session.userID
  )
  const name = account?.displayName?.trim().split(/\s+/) || []
  const created = await authAPI(context, "/api/v2/users", {
    method: "POST",
    body: {
      userID: session.userID,
      email: session.email,
      firstName: name[0] || "",
      lastName: name.slice(1).join(" "),
    },
  })
  return created.status >= 200 && created.status < 300
}

function canonicalAuthRequest(event: AuthEvent): Request {
  // The generated Node bridge sees HTTP when Caddy terminates TLS. This
  // explicit adapter accepts only a loopback peer and the configured Host;
  // scheme comes from configuration, never an arbitrary forwarding header.
  if (
    process.env.AUTH_TRUST_PROXY === "loopback" &&
    process.env.AUTH_PUBLIC_ORIGIN
  ) {
    const peer = event.nativeEvent?.socket?.remoteAddress
    const incoming = new URL(event.request.url)
    const canonical = new URL(process.env.AUTH_PUBLIC_ORIGIN)
    if (
      (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") &&
      incoming.protocol === "http:" &&
      canonical.protocol === "https:" &&
      incoming.host === canonical.host
    ) {
      incoming.protocol = "https:"
      const request = event.request
      event.request = new Request(incoming, {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
        ...(request.body ? { body: request.body, duplex: "half" } : {}),
      } as RequestInit)
    }
  }
  return event.request
}

export default async function authMiddleware(
  event: AuthEvent,
  next: () => Promise<Response>
): Promise<Response> {
  let context: AuthRequestContext
  try {
    event.request = canonicalAuthRequest(event)
    context = authRequestContext(event.request)
  } catch {
    return new Response("Authentication is not configured for this origin.", {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    })
  }
  const url = new URL(event.request.url)
  if (url.pathname === "/chrome-email-sign-in.html") {
    const headers = {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    }
    if (event.request.method === "GET")
      return new Response(chromeEmailSignInHTML, { headers })
    if (event.request.method === "HEAD") return new Response(null, { headers })
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: "GET, HEAD" },
    })
  }
  const finish = (response: Response) => authResponse(context, response)
  const render = async (page: AuthPageData, status = 200) => {
    event.locals.authPage = page
    // Native POST decisions render through the same page pipeline, without
    // replaying the form or putting its credentials in the navigation URL.
    event.request = new Request(
      new URL(
        page.returnTo === "/" ? "/" : page.returnTo,
        context.config.publicOrigin
      ),
      {
        headers: event.request.headers,
        signal: event.request.signal,
      }
    )
    const response = await next()
    return finish(
      new Response(response.body, { status, headers: response.headers })
    )
  }
  try {
    if (url.pathname === "/auth/health" && event.request.method === "GET")
      return finish(json({ service: "ditto-auth", rendering: "solid-2-ssr" }))
    if (event.request.method === "GET") {
      if (
        ![
          "/",
          "/login",
          "/signup",
          "/oauth/consent",
          "/desktop-sign-in",
          "/device",
        ].includes(url.pathname) &&
        !/^\/apps\/consent\/[A-Za-z0-9_-]+$/.test(url.pathname)
      )
        return finish(new Response("Not found", { status: 404 }))
      // Claude Code, Codex and MCP links approve in the app (DITTO-3976).
      const deviceAppRedirect = (intent: string | null) =>
        finish(redirect(appDeviceURL(context.config, url.search, intent)))
      if (
        url.pathname === "/device" &&
        url.searchParams.has("intent") &&
        !isCLIDeviceIntent(url.searchParams.get("intent"))
      )
        return deviceAppRedirect(url.searchParams.get("intent"))
      const page = await loadAuthPage(context)
      if (
        url.pathname === "/device" &&
        page.device?.context &&
        !isCLIDeviceIntent(page.device.context.intent)
      )
        return deviceAppRedirect(page.device.context.intent)
      if (
        (url.pathname === "/login" || url.pathname === "/signup") &&
        page.returnTo === "/" &&
        page.appReturn &&
        page.session?.canAccess &&
        url.searchParams.get("add") !== "1" &&
        !url.searchParams.has("oobCode")
      ) {
        return finish(redirect(appReturnURL(context.config, page.appReturn)))
      }
      return render(page)
    }
    if (event.request.method !== "POST")
      return finish(
        new Response("Method not allowed", {
          status: 405,
          headers: { Allow: "GET, POST" },
        })
      )
    const form = await readAuthForm(event.request)
    if (!form || !validAuthPost(context, form))
      return finish(
        new Response("Reload this page and try again.", { status: 403 })
      )
    const target = safeReturnTo(field(form, "returnTo"))
    const appReturn =
      target === "/" ? safeAppReturn(field(form, "appReturn")) : null
    if (url.pathname === "/auth/session") {
      const token = field(form, "idToken")
      if (!token || token.length > 16_384)
        return finish(json({ error: "sign_in_failed" }, 400))
      const session = await authAPI(context, "/api/v5/auth/session", {
        method: "POST",
        token,
      })
      if (session.status < 200 || session.status >= 300)
        return finish(
          json(
            {
              error:
                session.code === "account_blocked"
                  ? "account_blocked"
                  : "sign_in_failed",
              referenceId: session.referenceId,
            },
            session.status === 429 ? 429 : 401
          )
        )
      const signup =
        field(form, "signup") === "yes"
          ? {
              token,
              firstName: field(form, "firstName") || "",
              lastName: field(form, "lastName") || "",
            }
          : undefined
      if (!(await createMissingUser(context, signup)))
        return finish(json({ error: "account_unavailable" }, 503))
      return finish(
        json({
          returnTo: target,
          ...(appReturn
            ? { appRedirectURL: appReturnURL(context.config, appReturn) }
            : {}),
        })
      )
    }
    const initialSession = await readAuthSession(context)
    if (url.pathname === "/auth/switch") {
      const userID = field(form, "userID")
      const switchedAccount = userID
        ? initialSession?.accounts.find((account) => account.userID === userID)
        : undefined
      if (!userID || !switchedAccount)
        return finish(
          new Response("Sign in to that account again.", { status: 401 })
        )
      const result = await authAPI(context, "/api/v5/auth/session/switch", {
        method: "POST",
        body: { userID },
      })
      if (result.status >= 200 && result.status < 300)
        return finish(
          redirect(
            appReturn && switchedAccount.canAccess
              ? appReturnURL(context.config, appReturn)
              : target
          )
        )
      const page = await loadAuthPage(context, target, undefined, appReturn)
      page.error = publicError(
        msg("That account was signed out. Sign in again to continue."),
        result
      )
      return render(page, 401)
    }
    if (url.pathname === "/auth/logout") {
      const userID = field(form, "userID")
      if (
        !userID ||
        !initialSession?.accounts.some((account) => account.userID === userID)
      )
        return finish(
          new Response("That account is no longer signed in.", { status: 401 })
        )
      const result = await authAPI(
        context,
        "/api/v5/auth/session?userID=" + encodeURIComponent(userID),
        { method: "DELETE" }
      )
      if (result.status >= 200 && result.status < 300)
        return finish(
          redirect(
            appReturn
              ? `/login?appReturn=${encodeURIComponent(appReturn)}&add=1`
              : target
          )
        )
      const page = await loadAuthPage(context, target, undefined, appReturn)
      page.error = publicError(
        msg("Couldn't sign out. Please try again."),
        result
      )
      return render(page, 503)
    }
    if (url.pathname === "/auth/desktop-sign-in/confirm") {
      const params = new URLSearchParams()
      params.set("port", field(form, "port") || "")
      params.set("state", field(form, "state") || "")
      params.set("code", field(form, "code") || "")
      const parsed = parseDesktopSignInParams(params)
      const actingUserID = field(form, "actingUserID") || ""
      if (!parsed) {
        const page = await loadAuthPage(context, target, initialSession)
        page.path = "/desktop-sign-in"
        page.error = publicError(
          msg(
            "This desktop sign-in link expired. Start again from Ditto Desktop."
          )
        )
        return render(page, 400)
      }
      const acting = await actingContext(context, actingUserID)
      if (!acting) {
        const page = await loadAuthPage(context, target, initialSession)
        page.path = "/login"
        page.error = publicError(
          msg("Your session ended. Sign in again to continue.")
        )
        return render(page, 401)
      }
      const checkedPage = await loadAuthPage(acting, target)
      if (
        !checkedPage.session?.canAccess ||
        checkedPage.session.userID !== actingUserID
      ) {
        checkedPage.path = "/login"
        checkedPage.error = publicError(
          msg("Your session ended. Sign in again to continue.")
        )
        return render(checkedPage, 401)
      }
      const handoff = await authAPI<{ userID: string; customToken: string }>(
        acting,
        "/api/v5/auth/session/handoff",
        {
          method: "POST",
          body: { userID: actingUserID },
        }
      )
      if (
        handoff.status < 200 ||
        handoff.status >= 300 ||
        !handoff.data?.customToken ||
        handoff.data.userID !== actingUserID
      ) {
        checkedPage.path = "/desktop-sign-in"
        checkedPage.desktopSignIn = parsed
        checkedPage.error = publicError(
          msg("Couldn't complete desktop sign-in. Try again."),
          handoff
        )
        return render(checkedPage, handoff.status === 401 ? 401 : 503)
      }
      checkedPage.path = "/desktop-sign-in"
      checkedPage.desktopHandoff = {
        port: parsed.port,
        state: parsed.state,
        customToken: handoff.data.customToken,
      }
      return render(checkedPage)
    }
    // Cancel approves nothing: the code stays unused and expires.
    if (url.pathname === "/auth/device/cancel") {
      const page = await loadAuthPage(context, target, initialSession)
      if (!page.device)
        return finish(
          new Response("Start again from your terminal.", { status: 400 })
        )
      // A code that already finished keeps its real outcome.
      if (page.device.context?.status !== "pending") return render(page, 409)
      page.device.outcome = "cancelled"
      return render(page)
    }
    if (url.pathname === "/auth/login") {
      const page = await loadAuthPage(context, target, undefined, appReturn)
      page.path = "/login"
      page.error = publicError(
        msg("Enable JavaScript to sign in, then try again.")
      )
      return render(page, 400)
    }
    if (
      ![
        "/auth/oauth/approve",
        "/auth/oauth/deny",
        "/auth/oauth/accept-terms",
        "/auth/consent/approve",
        "/auth/consent/deny",
        "/auth/consent/accept-terms",
        "/auth/device/approve",
        "/auth/device/accept-terms",
      ].includes(url.pathname)
    )
      return finish(new Response("Not found", { status: 404 }))

    const actingUserID = field(form, "actingUserID") || ""
    const acting = await actingContext(context, actingUserID)
    if (!acting) {
      const page = await loadAuthPage(context, target)
      page.path = "/login"
      page.error = publicError(
        msg("Your session ended. Sign in again to continue.")
      )
      return render(page, 401)
    }
    const page = await loadAuthPage(acting, target)
    // An internal switch must resolve to the same immutable account selected
    // by the rendered form, including when another tab changed the browser's active account.
    if (!page.session?.canAccess || page.session.userID !== actingUserID) {
      page.error = publicError(
        msg("Verify your email and sign in again to continue.")
      )
      return render(page, 401)
    }
    // The backend refuses an approval from an account that has not agreed to
    // the Terms and AI processing (consent_required / accept_terms). Show the
    // app's consent step; agreeing posts to .../accept-terms, which records
    // consent and makes the same decision again (DITTO-2792).
    const accepting = url.pathname.endsWith("/accept-terms")
    const consentStep = async (
      action: AuthConsentStep["action"],
      status: number,
      error: AuthPublicError | null
    ) => {
      page.consentStep = await loadConsentStep(
        acting,
        actingUserID,
        form,
        action,
        Boolean(page.session?.email?.trim())
      )
      page.error = error
      return render(page, status)
    }
    // Agreeing records consent only for a decision that is still valid,
    // and only once the box is ticked; the decision itself follows.
    const agree = async (action: AuthConsentStep["action"]) => {
      if (field(form, "consent_agreed") !== "yes")
        return consentStep(action, 400, publicError(consentNotChecked))
      const shownTerms = field(form, "terms_id")
      const recorded = await recordConsent(
        acting,
        actingUserID,
        // The opt-in counts only when the step showed the choices.
        field(form, "email_choices_shown") === "yes"
          ? field(form, "email_updates") === "yes"
          : null,
        shownTerms
      )
      if (recorded.ok) return null
      // Agreement covers only the Terms the step showed.
      if (recorded.termsChanged)
        return consentStep(
          action,
          409,
          publicError(shownTerms ? consentTermsChanged : consentTermsMissing)
        )
      return consentStep(
        action,
        recorded.failure.status === 429 ? 429 : 503,
        publicError(consentNotSaved, recorded.failure)
      )
    }

    if (url.pathname.startsWith("/auth/device/")) {
      const device = page.device
      const deviceContext = device?.context
      if (!device || !deviceContext) {
        page.error = publicError(deviceCodeGone)
        return render(page, 400)
      }
      if (!isCLIDeviceIntent(deviceContext.intent))
        return finish(
          redirect(
            appDeviceURL(
              context.config,
              new URL(page.returnTo, context.config.publicOrigin).search,
              deviceContext.intent
            )
          )
        )
      // An approved, denied or expired code renders its own state.
      if (deviceContext.status !== "pending") return render(page, 409)
      const permissions = parseDevicePermissionsForm(form, page)
      if (!permissions) {
        page.error = publicError(devicePermissionsInvalid)
        return render(page, 400)
      }
      if (accepting) {
        const refused = await agree("/auth/device/accept-terms")
        if (refused) return refused
      }
      const result = await authAPI<{ success: boolean }>(
        acting,
        "/api/v2/mcp/device-verify",
        {
          method: "POST",
          body: {
            user_code: device.userCode,
            // What this page showed the person for the code.
            confirmed_intent: deviceContext.intent,
            // Only a CLI that asked for permissions gets the field.
            ...(deviceContext.permissions.length > 0 ? { permissions } : {}),
          },
        }
      )
      if (consentRequired(result))
        return accepting
          ? consentStep(
              "/auth/device/accept-terms",
              503,
              publicError(consentNotSaved, result)
            )
          : consentStep("/auth/device/accept-terms", 200, null)
      if (
        result.status < 200 ||
        result.status >= 300 ||
        result.data?.success !== true
      ) {
        page.error = publicError(deviceVerifyError(result), result)
        return render(page, result.status === 429 ? 429 : 400)
      }
      device.outcome = "approved"
      return render(page)
    }

    if (url.pathname.startsWith("/auth/oauth/")) {
      if (!page.oauth || !validOAuthFormParams(page))
        return finish(
          new Response("Start again from the application you came from.", {
            status: 400,
          })
        )
      const approving = !url.pathname.endsWith("/deny")
      const body = approving
        ? parseOAuthConsentForm(form, page)
        : {
            client_id: page.oauth.params.client_id,
            redirect_uri: page.oauth.params.redirect_uri,
            state: page.oauth.params.state,
          }
      if (!body) {
        page.error = publicError(
          msg(
            "Review the selected permissions and connection settings, then try again."
          )
        )
        return render(page, 400)
      }
      if (accepting) {
        const refused = await agree("/auth/oauth/accept-terms")
        if (refused) return refused
      }
      const result = await authAPI<{
        redirect_url: string
        account_links?: { user_code: string }[]
      }>(acting, approving ? "/api/v2/oauth/authorize" : "/api/v2/oauth/deny", {
        method: "POST",
        body,
      })
      if (approving && consentRequired(result))
        // Consent was just recorded yet the backend still refuses: say the
        // agreement did not take, with the reference, rather than loop.
        return accepting
          ? consentStep(
              "/auth/oauth/accept-terms",
              503,
              publicError(consentNotSaved, result)
            )
          : consentStep("/auth/oauth/accept-terms", 200, null)
      const nextURL = result.data?.redirect_url
      if (
        !nextURL ||
        !isNavigableOAuthRedirect(nextURL, page.oauth.params.redirect_uri)
      ) {
        page.error = publicError(
          emailConfirmationError(result) ??
            msg(
              "The connection could not be completed. Start again from the application."
            ),
          result
        )
        return render(page, result.status === 429 ? 429 : 400)
      }
      const failures: string[] = []
      // A linked account is its own account: it agrees for itself, so one
      // without consent is reported, not agreed for (DITTO-2792).
      const needConsent: string[] = []
      if (approving) {
        const linked =
          selectedLinkAccountIDs(
            form,
            page,
            "scope" in body ? body.scope || "" : ""
          ) || []
        for (const [index, userID] of linked.entries()) {
          const account = page.session.accounts.find(
            (entry) => entry.userID === userID
          )!
          const code = result.data?.account_links?.[index]?.user_code
          const linkContext = code ? await actingContext(context, userID) : null
          const approval = linkContext
            ? await authAPI<{ success: boolean }>(
                linkContext,
                "/api/v2/mcp/device-verify",
                {
                  method: "POST",
                  // The person ticked this account to link on the consent page.
                  body: { user_code: code, confirmed_intent: "mcp_link" },
                }
              )
            : null
          if (approval?.data?.success !== true)
            (approval && consentRequired(approval)
              ? needConsent
              : failures
            ).push(account.email || account.displayName || userID)
        }
      }
      const incomplete = failures.length + needConsent.length > 0
      const native = !/^https?:\/\//i.test(nextURL)
      if (!native && !incomplete) return finish(redirect(nextURL))
      page.result = {
        kind: incomplete
          ? "link-incomplete"
          : approving
            ? "approved"
            : "declined",
        redirectURL: nextURL,
        failedAccounts: failures,
        ...(needConsent.length > 0 ? { consentAccounts: needConsent } : {}),
      }
      return render(page)
    }

    const request = page.appConsent
    if (!request || request.status !== "pending") {
      page.error = publicError(
        msg(
          "This authorization request is no longer available. Start again from the application."
        )
      )
      return render(page, 400)
    }
    const approving = !url.pathname.endsWith("/deny")
    const approvedScopes = approving ? parseAppConsentForm(form, page) : []
    if (approvedScopes === null) {
      page.error = publicError(
        msg("Review the selected permissions, then try again.")
      )
      return render(page, 400)
    }
    if (accepting) {
      const refused = await agree("/auth/consent/accept-terms")
      if (refused) return refused
    }
    const result = await authAPI<{ ok: boolean }>(
      acting,
      "/api/v5/consent-requests/" +
        encodeURIComponent(request.consentID) +
        (approving ? "/approve" : "/decline"),
      { method: "POST", body: approving ? { approvedScopes } : {} }
    )
    if (approving && consentRequired(result))
      return accepting
        ? consentStep(
            "/auth/consent/accept-terms",
            503,
            publicError(consentNotSaved, result)
          )
        : consentStep("/auth/consent/accept-terms", 200, null)
    if (result.status < 200 || result.status >= 300) {
      page.error = publicError(
        msg("The request could not be completed. Please try again."),
        result
      )
      return render(page, result.status === 429 ? 429 : 400)
    }
    page.result = { kind: approving ? "approved" : "declined" }
    return render(page)
  } catch (error) {
    const referenceId = randomUUID()
    console.error("Auth request failed", { referenceId, error })
    return finish(
      event.request.headers.get("Accept")?.includes("application/json")
        ? json({ error: "authentication_unavailable", referenceId }, 503)
        : new Response(
            "Authentication is temporarily unavailable. Reload this page to try again. Reference " +
              referenceId,
            {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            }
          )
    )
  }
}
