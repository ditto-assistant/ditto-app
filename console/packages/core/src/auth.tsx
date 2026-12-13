import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  TwitterAuthProvider,
} from "firebase/auth";
import {
  type Accessor,
  batch,
  createContext,
  createSignal,
  type JSX,
  onMount,
  useContext,
} from "solid-js";
import { APIError, fetchDitto } from "./client";
import { getFirebaseAuth, isFirebaseConfigured } from "./firebase";
import { queryClient } from "./query-client";
import { isSimulator, simulatorToken } from "./simulator";

/** One account signed in on this browser across HeyDitto sites. */
export type SessionAccount = {
  userID: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  emailVerified: boolean;
  active: boolean;
};

export type SessionUser = {
  userID: string;
  email: string;
  emailVerified: boolean;
};

type SessionResponse = SessionUser & { accounts?: SessionAccount[] };

export type ProviderName = "google" | "apple" | "github" | "x";

type AuthContextValue = {
  user: Accessor<SessionUser | null>;
  /** Every account the browser keeps signed in, active one first. */
  accounts: Accessor<SessionAccount[]>;
  isPending: Accessor<boolean>;
  error: Accessor<string>;
  sessionError: Accessor<string>;
  refresh: () => Promise<void>;
  /** Sign in with a provider. Adds the account to the roster and makes it active. */
  signIn: (provider: ProviderName, options?: SignInOptions) => Promise<void>;
  /** Make another roster account the active one. */
  switchAccount: (userID: string) => Promise<void>;
  /** Sign one roster account out; the next one becomes active if needed. */
  removeAccount: (userID: string) => Promise<void>;
  /** Sign every account out on every HeyDitto site. */
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>();

export type SignInOptions = {
  /**
   * Show the provider's account chooser instead of silently reusing the
   * browser's current provider session. Needed when adding a second account
   * from a Chrome profile that is signed in to several Google accounts.
   */
  selectAccount?: boolean;
};

function providerFor(name: ProviderName, options: SignInOptions = {}) {
  switch (name) {
    case "google": {
      const provider = new GoogleAuthProvider();
      if (options.selectAccount) provider.setCustomParameters({ prompt: "select_account" });
      return provider;
    }
    case "apple":
      return new OAuthProvider("apple.com");
    case "github":
      return new GithubAuthProvider();
    case "x":
      return new TwitterAuthProvider();
  }
}

function sortAccounts(accounts: SessionAccount[]) {
  return [...accounts].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

export function AuthProvider(props: { children: JSX.Element }) {
  const [user, setUser] = createSignal<SessionUser | null>(null);
  const [accounts, setAccounts] = createSignal<SessionAccount[]>([]);
  const [isPending, setIsPending] = createSignal(true);
  const [error, setError] = createSignal("");
  const [sessionError, setSessionError] = createSignal("");

  let sessionRequest = 0;

  const applySession = (session: SessionResponse) => {
    const next = session.userID
      ? { userID: session.userID, email: session.email, emailVerified: session.emailVerified }
      : null;
    // Keep the same object while the identity is unchanged so consumers keyed
    // on the user (the whole console shell) do not remount on a re-check.
    const current = user();
    batch(() => {
      if (current?.userID !== next?.userID) queryClient.clear();
      setAccounts(sortAccounts(session.accounts ?? []));
      if (
        current &&
        next &&
        current.userID === next.userID &&
        current.email === next.email &&
        current.emailVerified === next.emailVerified
      ) {
        return;
      }
      setUser(next);
    });
  };

  /**
   * Re-read the shared session. The first check (and any check while nobody
   * is signed in) shows the splash; later checks run silently so the console
   * never flashes while it is in use.
   */
  const refresh = async () => {
    const request = ++sessionRequest;
    if (!user()) setIsPending(true);
    setError("");
    setSessionError("");
    try {
      const session = await fetchDitto<SessionResponse>("/api/v5/auth/session");
      if (request !== sessionRequest) return;
      applySession(session);
    } catch (cause) {
      if (request !== sessionRequest) return;
      if (cause instanceof APIError && cause.status === 401) {
        applySession({ userID: "", email: "", emailVerified: false });
      } else if (!user() && !(cause instanceof APIError)) {
        // A pre-login session check that never reached the server — a network
        // or CORS failure rather than an HTTP response, so `fetch` threw a
        // TypeError and no APIError was raised. On a cross-site Workers preview
        // the session GET is bearer-gated before anyone signs in, so this is
        // the expected anonymous-bootstrap state, not a fatal outage: show the
        // sign-in surface. Auth is still required to proceed (the backend keeps
        // denying the unauthenticated cross-origin request); we only stop the
        // console from dead-ending on a boundary before the user can log in.
        // Scoped to `!user()` so a transient blip on an already-signed-in
        // refresh still surfaces as an error instead of signing them out.
        applySession({ userID: "", email: "", emailVerified: false });
      } else {
        setSessionError(cause instanceof Error ? cause.message : "Unable to check your session");
      }
    } finally {
      if (request === sessionRequest) setIsPending(false);
    }
  };

  /** Drop every cached query so the next account never sees the previous one's data. */
  const resetForIdentityChange = () => {
    ++sessionRequest;
    batch(() => {
      setIsPending(true);
      setUser(null);
      setAccounts([]);
      queryClient.clear();
    });
  };

  const signIn = async (providerName: ProviderName, options: SignInOptions = {}) => {
    ++sessionRequest;
    setIsPending(true);
    setError("");
    try {
      // Once any account is on this browser the user is adding or switching,
      // so the provider must show its chooser rather than reuse its session.
      const selectAccount = options.selectAccount ?? accounts().length > 0;
      // The simulator has no Firebase: the mock accepts a stub bearer token.
      const token = isSimulator()
        ? simulatorToken(providerName)
        : await (
            await signInWithPopup(getFirebaseAuth(), providerFor(providerName, { selectAccount }))
          ).user.getIdToken();
      await fetchDitto<void>("/api/v5/auth/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      resetForIdentityChange();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed");
      setIsPending(false);
    }
  };

  const switchAccount = async (userID: string) => {
    if (user()?.userID === userID) return;
    ++sessionRequest;
    setError("");
    try {
      // fetchDitto serializes the body; pass the object, not a JSON string.
      await fetchDitto<void>("/api/v5/auth/session/switch", {
        method: "POST",
        body: { userID },
      });
      resetForIdentityChange();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't switch accounts");
    }
  };

  const removeAccount = async (userID: string) => {
    ++sessionRequest;
    setError("");
    try {
      await fetchDitto<void>(`/api/v5/auth/session?userID=${encodeURIComponent(userID)}`, {
        method: "DELETE",
      });
      if (user()?.userID === userID) resetForIdentityChange();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't remove that account");
    }
  };

  const signOut = async () => {
    ++sessionRequest;
    setIsPending(true);
    setError("");
    try {
      await fetchDitto<void>("/api/v5/auth/session", { method: "DELETE" });
      resetForIdentityChange();
      if (isFirebaseConfigured()) await firebaseSignOut(getFirebaseAuth());
      setUser(null);
      setAccounts([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-out failed");
    } finally {
      setIsPending(false);
    }
  };

  onMount(() => void refresh());

  return (
    <AuthContext.Provider
      value={{
        user,
        accounts,
        isPending,
        error,
        sessionError,
        refresh,
        signIn,
        switchAccount,
        removeAccount,
        signOut,
      }}
    >
      {props.children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
