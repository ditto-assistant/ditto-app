import { randomUUID } from "node:crypto"
import { msg } from "solid-translate"
import { isNavigableOAuthRedirect } from "@/lib/oauthRedirect"
import type { AuthPageData } from "./contracts"
import {
  parseAppConsentForm,
  parseOAuthConsentForm,
  selectedLinkAccountIDs,
  validOAuthFormParams,
} from "./consentForms"
import {
  actingContext,
  authAPI,
  authRequestContext,
  authResponse,
  loadAuthPage,
  publicError,
  readAuthForm,
  readAuthSession,
  safeReturnTo,
  validAuthPost,
} from "./server"
import type { AuthRequestContext } from "./server"

interface AuthEvent {
  request: Request
  locals: Record<string, unknown>
  nativeEvent?: { socket?: { remoteAddress?: string } }
}

function field(form: FormData, key: string): string | null {
  const values = form.getAll(key)
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null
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
        !["/", "/login", "/signup", "/oauth/consent"].includes(url.pathname) &&
        !/^\/apps\/consent\/[A-Za-z0-9_-]+$/.test(url.pathname)
      )
        return finish(new Response("Not found", { status: 404 }))
      const page = await loadAuthPage(context)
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
            { error: "sign_in_failed", referenceId: session.referenceId },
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
      return finish(json({ returnTo: target }))
    }
    const initialSession = await readAuthSession(context)
    if (url.pathname === "/auth/switch") {
      const userID = field(form, "userID")
      if (
        !userID ||
        !initialSession?.accounts.some((account) => account.userID === userID)
      )
        return finish(
          new Response("Sign in to that account again.", { status: 401 })
        )
      const result = await authAPI(context, "/api/v5/auth/session/switch", {
        method: "POST",
        body: { userID },
      })
      if (result.status >= 200 && result.status < 300)
        return finish(redirect(target))
      const page = await loadAuthPage(context, target)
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
        return finish(redirect(target))
      const page = await loadAuthPage(context, target)
      page.error = publicError(
        msg("Couldn't sign out. Please try again."),
        result
      )
      return render(page, 503)
    }
    if (url.pathname === "/auth/login") {
      const page = await loadAuthPage(context, target)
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
        "/auth/consent/approve",
        "/auth/consent/deny",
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
    if (url.pathname.startsWith("/auth/oauth/")) {
      if (!page.oauth || !validOAuthFormParams(page))
        return finish(
          new Response("Start again from the application you came from.", {
            status: 400,
          })
        )
      const approving = url.pathname.endsWith("/approve")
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
      const result = await authAPI<{
        redirect_url: string
        account_links?: { user_code: string }[]
      }>(acting, approving ? "/api/v2/oauth/authorize" : "/api/v2/oauth/deny", {
        method: "POST",
        body,
      })
      const nextURL = result.data?.redirect_url
      if (
        !nextURL ||
        !isNavigableOAuthRedirect(nextURL, page.oauth.params.redirect_uri)
      ) {
        page.error = publicError(
          msg(
            "The connection could not be completed. Start again from the application."
          ),
          result
        )
        return render(page, result.status === 429 ? 429 : 400)
      }
      const failures: string[] = []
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
                { method: "POST", body: { user_code: code } }
              )
            : null
          if (approval?.data?.success !== true)
            failures.push(account.email || account.displayName || userID)
        }
      }
      const native = !/^https?:\/\//i.test(nextURL)
      if (!native && failures.length === 0) return finish(redirect(nextURL))
      page.result = {
        kind:
          failures.length > 0
            ? "link-incomplete"
            : approving
              ? "approved"
              : "declined",
        redirectURL: nextURL,
        failedAccounts: failures,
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
    const approving = url.pathname.endsWith("/approve")
    const approvedScopes = approving ? parseAppConsentForm(form, page) : []
    if (approvedScopes === null) {
      page.error = publicError(
        msg("Review the selected permissions, then try again.")
      )
      return render(page, 400)
    }
    const result = await authAPI<{ ok: boolean }>(
      acting,
      "/api/v5/consent-requests/" +
        encodeURIComponent(request.consentID) +
        (approving ? "/approve" : "/decline"),
      { method: "POST", body: approving ? { approvedScopes } : {} }
    )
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
