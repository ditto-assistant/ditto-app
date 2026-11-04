/// <reference lib="dom" />
/**
 * Credential flows against a real Firebase Auth emulator.
 *
 * The unit suite mocks `firebase/auth`, so it can only assert that we call the
 * SDK correctly — not what the SDK and Identity Platform actually do. These
 * tests use the REAL SDK against the emulator, which is the only deterministic
 * way to cover the OAuth-only path: a federated identity can be created here
 * without a Google account, without consent, and without touching the shared
 * `ditto-app-dev` project.
 *
 * Run with `bun run test:auth-emulator` (boots the emulator). Skipped, loudly,
 * when the emulator is not reachable.
 */
import { deleteApp, type FirebaseApp, initializeApp } from "firebase/app"
import {
  type Auth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAdditionalUserInfo,
  getAuth,
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  unlink,
} from "firebase/auth"
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest"

// The shared test setup mocks the SDK for the unit suite; this file needs the
// real one, which is the entire point of running against an emulator.
vi.unmock("firebase/auth")
vi.unmock("firebase/app")

const EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "127.0.0.1:9099"
const PROJECT = "demo-ditto"

let auth: Auth
let app: FirebaseApp

// authCredentials resolves its target through this module; everything else —
// the SDK, the credential formats, the error codes — stays real.
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => auth,
  getActiveAccountID: () => "default",
}))

vi.mock("@/api/getUser", async () => {
  const { DittoHTTPError } = await import("@/types/errors")
  return {
    getUserForAuth: async () => ({ err: new DittoHTTPError(404, "not found") }),
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" },
}))

const reachable = await fetch(
  `http://${EMULATOR}/emulator/v1/projects/${PROJECT}/config`
)
  .then((r) => r.ok)
  .catch(() => false)

const { changePassword, createPassword, ReauthCancelledError } =
  await import("./authCredentials")
const { prepareGitHubRecovery, removeUnprovisionedGitHubIdentity } =
  await import("./githubUnprovisionedRecovery")

/** A federated sign-in the emulator accepts without any real Google account. */
async function signInWithSyntheticGoogle(email: string, sub: string) {
  const credential = GoogleAuthProvider.credential(
    JSON.stringify({ sub, email, email_verified: true })
  )
  return signInWithCredential(auth, credential)
}

const unique = () => Math.random().toString(36).slice(2, 10)

describe.skipIf(!reachable)(
  "credential flows against the Auth emulator",
  () => {
    beforeAll(async () => {
      // Production has email enumeration protection ON, which changes which
      // errors surface at all. Match it, or these tests would assert against
      // behaviour the real project does not have.
      await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signIn: { allowDuplicateEmails: false },
          emailPrivacyConfig: { enableImprovedEmailPrivacy: true },
        }),
      })
      app = initializeApp({ apiKey: "fake-api-key", projectId: PROJECT }, "emu")
      auth = getAuth(app)
      connectAuthEmulator(auth, `http://${EMULATOR}`, { disableWarnings: true })
    })

    afterEach(async () => {
      await signOut(auth).catch(() => {})
    })

    afterAll(async () => {
      await deleteApp(app).catch(() => {})
    })

    it("links a GitHub identity to the proved Ditto account and signs back into the same uid", async () => {
      const email = `github-owner-${unique()}@example.com`
      const { user } = await createUserWithEmailAndPassword(
        auth,
        email,
        "original-password"
      )
      const uid = user.uid
      const verified = await fetch(
        `http://${EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-api-key`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer owner",
          },
          body: JSON.stringify({ localId: uid, emailVerified: true }),
        }
      )
      expect(verified.ok).toBe(true)
      await user.reload()
      expect(user.emailVerified).toBe(true)
      const githubID = `github-${unique()}`
      const credential = GithubAuthProvider.credential(
        JSON.stringify({
          sub: githubID,
          email: `different-${unique()}@example.com`,
          email_verified: true,
        })
      )
      await linkWithCredential(user, credential)
      expect(
        user.providerData.find(
          (provider) => provider.providerId === "github.com"
        )?.uid
      ).toBe(githubID)
      expect(user.email).toBe(email)
      expect(user.emailVerified).toBe(true)
      await signOut(auth)
      const signedIn = await signInWithCredential(auth, credential)
      expect(signedIn.user.uid).toBe(uid)
      expect(signedIn.user.email).toBe(email)
      await unlink(signedIn.user, "github.com")
      await signOut(auth)
      const passwordLogin = await signInWithEmailAndPassword(
        auth,
        email,
        "original-password"
      )
      expect(passwordLogin.user.uid).toBe(uid)
      expect(
        passwordLogin.user.providerData.some(
          (provider) => provider.providerId === "github.com"
        )
      ).toBe(false)
    })

    it("refuses to attach an already-linked GitHub identity to a different Ditto account", async () => {
      const credential = GithubAuthProvider.credential(
        JSON.stringify({ sub: `github-${unique()}` })
      )
      const first = await createUserWithEmailAndPassword(
        auth,
        `first-${unique()}@example.com`,
        "original-password"
      )
      await linkWithCredential(first.user, credential)
      await signOut(auth)
      const second = await createUserWithEmailAndPassword(
        auth,
        `second-${unique()}@example.com`,
        "original-password"
      )
      await expect(
        linkWithCredential(second.user, credential)
      ).rejects.toMatchObject({ code: "auth/credential-already-in-use" })
      expect(auth.currentUser?.uid).toBe(second.user.uid)
      expect(
        second.user.providerData.some(
          (provider) => provider.providerId === "github.com"
        )
      ).toBe(false)
    })

    it("rejects a provider link on a disabled synthetic identity", async () => {
      const github = GithubAuthProvider.credential(
        JSON.stringify({ sub: `github-disabled-${unique()}` })
      )
      const { user } = await signInWithCredential(auth, github)
      // Force the client to hold an ID token minted before the admin update.
      await user.getIdToken()
      const disabled = await fetch(
        `http://${EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-api-key`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer owner",
          },
          body: JSON.stringify({ localId: user.uid, disableUser: true }),
        }
      )
      expect(disabled.ok).toBe(true)
      const google = GoogleAuthProvider.credential(
        JSON.stringify({ sub: `google-disabled-${unique()}` })
      )
      await expect(linkWithCredential(user, google)).rejects.toMatchObject({
        code: "auth/user-disabled",
      })
    })

    it("links the same type of provider on an enabled synthetic identity", async () => {
      const github = GithubAuthProvider.credential(
        JSON.stringify({ sub: `github-enabled-${unique()}` })
      )
      const { user } = await signInWithCredential(auth, github)
      const googleID = `google-enabled-${unique()}`
      const google = GoogleAuthProvider.credential(
        JSON.stringify({ sub: googleID })
      )
      const linked = await linkWithCredential(user, google)
      expect(
        linked.user.providerData.some(
          (p) => p.providerId === "google.com" && p.uid === googleID
        )
      ).toBe(true)
    })

    it("releases a new no-email GitHub identity after explicit cleanup so an existing account can link it", async () => {
      const credential = GithubAuthProvider.credential(
        JSON.stringify({ sub: `github-no-email-${unique()}` })
      )
      const created = await signInWithCredential(auth, credential)
      expect(getAdditionalUserInfo(created)?.isNewUser).toBe(true)
      expect(created.user.email).toBeNull()
      const grant = await prepareGitHubRecovery(created, "default", auth)
      expect(grant).not.toBeNull()
      await signOut(auth)
      const existing = await createUserWithEmailAndPassword(
        auth,
        `existing-${unique()}@example.com`,
        "original-password"
      )
      await expect(
        linkWithCredential(existing.user, credential)
      ).rejects.toMatchObject({ code: "auth/credential-already-in-use" })
      await signOut(auth)
      await removeUnprovisionedGitHubIdentity(grant!)
      await signInWithEmailAndPassword(
        auth,
        existing.user.email!,
        "original-password"
      )
      const linked = await linkWithCredential(auth.currentUser!, credential)
      expect(linked.user.uid).toBe(existing.user.uid)
    })

    // ---------------------------------------------------------------------
    // The same-email link — the OAuth-only path — CANNOT be covered here.
    //
    // Measured against this emulator, both configurations diverge from real
    // Firebase, whose documented account-upgrade flow links the account's own
    // address:
    //   allowDuplicateEmails=false -> linking the account's OWN email is
    //     rejected `auth/email-already-in-use`; the emulator's duplicate check
    //     matches the user's own account. Linking a DIFFERENT email succeeds.
    //   allowDuplicateEmails=true  -> a federated sign-in yields `email: null`,
    //     so there is no address to link in the first place.
    //
    // Skipped rather than adapted: a test that passes only by working around
    // both divergences would assert emulator behaviour, not ours. This is the
    // gap the manual Google step closes — see MANUAL-GOOGLE-TEST.md. The
    // mocked unit suite still covers our call sequence and provider handling.
    it.skip("links a password to a federated account (emulator cannot: see above)", () => {})

    it("changes the account email when a link uses a different address", async () => {
      // Why `createPassword` takes no email parameter and always passes
      // `user.email`. Demonstrated rather than quoted from the docs: a link
      // whose credential carries some other address silently REPLACES the
      // account email, with no ownership proof — which is exactly what routing
      // email changes through verifyBeforeUpdateEmail exists to prevent.
      const email = `oauth-${unique()}@example.com`
      await signInWithSyntheticGoogle(email, `google-${unique()}`)
      expect(auth.currentUser?.email).toBe(email)

      const other = `attacker-${unique()}@example.com`
      await linkWithCredential(
        auth.currentUser!,
        EmailAuthProvider.credential(other, "some-password-123")
      )

      expect(auth.currentUser?.email).toBe(other)
      expect(auth.currentUser?.emailVerified).toBe(false)
    })

    it("refuses to set a password on an account that already has one", async () => {
      // Guarded before Firebase is called at all, so the message is ours and
      // does not depend on which code the backend happens to return.
      const email = `pw-${unique()}@example.com`
      await createUserWithEmailAndPassword(auth, email, "original-password")

      await expect(
        createPassword("second-password", async () => ({
          kind: "password",
          password: "original-password",
        }))
      ).rejects.toMatchObject({ code: "auth/provider-already-linked" })
    })

    it("does NOT change the password when the current one is wrong", async () => {
      // The bug this suite exists for. updatePassword takes no old password and
      // succeeds on its own inside the recent-login window, so before the fix a
      // wrong "Current password" was ignored and the change went through.
      const email = `pw-${unique()}@example.com`
      await createUserWithEmailAndPassword(auth, email, "original-password")

      await expect(
        changePassword("attacker-chosen-password", async () => ({
          kind: "password",
          password: "not-the-right-password",
        }))
      ).rejects.toMatchObject({ code: "auth/invalid-credential" })

      await signOut(auth)
      // The old password must still work, and the new one must not.
      await expect(
        signInWithEmailAndPassword(auth, email, "attacker-chosen-password")
      ).rejects.toMatchObject({ code: expect.stringContaining("auth/") })
      const { user } = await signInWithEmailAndPassword(
        auth,
        email,
        "original-password"
      )
      expect(user.email).toBe(email)
    })

    it("changes the password when the current one is right", async () => {
      const email = `pw-${unique()}@example.com`
      await createUserWithEmailAndPassword(auth, email, "original-password")

      await changePassword("rotated-password", async () => ({
        kind: "password",
        password: "original-password",
      }))

      await signOut(auth)
      const { user } = await signInWithEmailAndPassword(
        auth,
        email,
        "rotated-password"
      )
      expect(user.email).toBe(email)
    })

    it("performs nothing when the user cancels re-authentication", async () => {
      const email = `pw-${unique()}@example.com`
      await createUserWithEmailAndPassword(auth, email, "original-password")

      await expect(
        changePassword("should-never-apply", async () => {
          throw new ReauthCancelledError()
        })
      ).rejects.toBeInstanceOf(ReauthCancelledError)

      await signOut(auth)
      const { user } = await signInWithEmailAndPassword(
        auth,
        email,
        "original-password"
      )
      expect(user.email).toBe(email)
    })
  }
)

describe.skipIf(reachable)("Auth emulator", () => {
  it("is not running — start it with `bun run test:auth-emulator`", () => {
    expect(reachable).toBe(false)
  })
})
