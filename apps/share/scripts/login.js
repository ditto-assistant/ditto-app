import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"
import {
  getAuth,
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithCustomToken,
  signInWithPopup,
  TwitterAuthProvider,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"

const config = JSON.parse(
  document.getElementById("firebase-web-config").textContent
)
const auth = getAuth(initializeApp(config))
const errorLine = document.getElementById("sign-in-error")

// signIn runs one Firebase sign-in, exchanges its fresh ID
// token for this host's session cookie, then returns to
// the redirect path.
async function signIn(firebaseSignIn) {
  errorLine.hidden = true
  try {
    const result = await firebaseSignIn()
    const token = await result.user.getIdToken()
    const res = await fetch("/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
    if (res.status !== 204) {
      throw Object.assign(
        new Error("session request failed: " + res.status),
        // This host answers a fresh sign-in with 403 only for a blocked account.
        res.status === 403 ? { code: "account_blocked" } : {}
      )
    }
    const redirect = JSON.parse(
      document.getElementById("sign-in-redirect").textContent
    )
    if (
      typeof redirect === "string" &&
      redirect.startsWith("/") &&
      !redirect.startsWith("//") &&
      new URL(redirect, location.origin).origin === location.origin
    ) {
      location.assign(redirect)
    } else {
      location.reload()
    }
  } catch (err) {
    console.error("sign-in failed", err)
    errorLine.textContent = ["auth/user-disabled", "account_blocked"].includes(
      err?.code
    )
      ? "This account is blocked. If you think this is a mistake, write to support@heyditto.ai."
      : "Sign-in failed. Please try again."
    errorLine.hidden = false
  }
}

// Preview lanes: offer the accounts the lane API holds, and
// sign one in here with a custom token from its handoff
// endpoint. The custom-token sign-in is fresh, so this host
// mints its own session cookie as for a provider sign-in.
// data-state leaves "loading" once the lane API answers:
// "ready" (accounts listed), "empty" or "error". Each account
// button carries data-uid, so a harness can pick one.
const bridge = document.getElementById("preview-session-bridge")
async function bridgePreviewSession(api) {
  const res = await fetch(api + "/api/v5/auth/session", {
    credentials: "include",
  })
  if (!res.ok) {
    bridge.dataset.state = "empty"
    return
  }
  const session = await res.json()
  const list = document.getElementById("preview-session-accounts")
  for (const account of session.accounts ?? []) {
    const button = document.createElement("button")
    button.type = "button"
    button.dataset.testid = "preview-session-account"
    button.dataset.uid = account.userID
    button.className =
      "flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-transparent px-4 py-3 text-left text-sm font-medium text-foreground transition-colors hover:border-border-strong"
    const label = document.createElement("span")
    label.className = "truncate"
    label.textContent = account.email || account.displayName || "Ditto account"
    const action = document.createElement("span")
    action.className = "text-xs text-muted-foreground"
    action.textContent = "Continue"
    button.append(label, action)
    button.addEventListener("click", () =>
      signIn(async () => {
        const handoff = await fetch(api + "/api/v5/auth/session/handoff", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userID: account.userID }),
        })
        if (!handoff.ok) {
          throw new Error("session handoff failed: " + handoff.status)
        }
        const { customToken } = await handoff.json()
        return signInWithCustomToken(auth, customToken)
      })
    )
    list.append(button)
  }
  bridge.hidden = list.childElementCount === 0
  bridge.dataset.state = bridge.hidden ? "empty" : "ready"
}
const previewSessionAPI = document.getElementById("preview-session-api")
if (previewSessionAPI) {
  bridgePreviewSession(JSON.parse(previewSessionAPI.textContent)).catch(
    (err) => {
      bridge.dataset.state = "error"
      console.warn("preview session bridge unavailable", err)
    }
  )
}

// Same providers as the main app's Login component.
const providers = {
  "sign-in-google": () => new GoogleAuthProvider(),
  "sign-in-apple": () => new OAuthProvider("apple.com"),
  "sign-in-x": () => new TwitterAuthProvider(),
  "sign-in-github": () => new GithubAuthProvider(),
}
for (const [id, makeProvider] of Object.entries(providers)) {
  document
    .getElementById(id)
    .addEventListener("click", () =>
      signIn(() => signInWithPopup(auth, makeProvider()))
    )
}
