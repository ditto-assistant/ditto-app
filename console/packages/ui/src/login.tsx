import { Apple, ArrowUpRight, Github, ShieldCheck } from "lucide-solid";
import { For, Show } from "solid-js";
import { serviceURL, getDittoAppURL } from "@heyditto/console-core";
import type { SessionAccount } from "@heyditto/console-core";
import { Avatar } from "./primitives";
import { AppearanceMenu } from "./appearance";
import { DittoSymbol, Wordmark } from "./shell";

type Provider = "google" | "apple" | "github" | "x";

const providers: Array<{ id: Provider; label: string }> = [
  { id: "google", label: "Continue with Google" },
  { id: "apple", label: "Continue with Apple" },
  { id: "github", label: "Continue with GitHub" },
  { id: "x", label: "Continue with X" },
];

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.6 12.23c0-.68-.06-1.33-.17-1.96H12v3.71h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.98-4.32 2.98-7.27Z"
      />
      <path
        fill="currentColor"
        opacity=".7"
        d="M12 22c2.7 0 4.96-.9 6.62-2.42l-3.24-2.5c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.75-5.58-4.1H3.07v2.58A10 10 0 0 0 12 22Z"
      />
      <path
        fill="currentColor"
        opacity=".5"
        d="M6.42 13.94A6 6 0 0 1 6.1 12c0-.67.12-1.33.32-1.94V7.48H3.07A10 10 0 0 0 2 12c0 1.61.39 3.14 1.07 4.52l3.35-2.58Z"
      />
      <path
        fill="currentColor"
        opacity=".85"
        d="M12 5.96c1.47 0 2.78.5 3.82 1.5l2.86-2.87A9.98 9.98 0 0 0 12 2 10 10 0 0 0 3.07 7.48l3.35 2.58C7.2 7.7 9.4 5.96 12 5.96Z"
      />
    </svg>
  );
}

function XMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M17.53 3h3.2l-7 8 8.24 10.9h-6.45l-5.05-6.6-5.78 6.6H1.5l7.48-8.55L1.1 3h6.6l4.57 6.04L17.53 3Zm-1.12 16h1.77L6.7 4.8H4.8L16.4 19Z"
      />
    </svg>
  );
}

function ProviderIcon(props: { id: Provider }) {
  switch (props.id) {
    case "google":
      return <GoogleMark />;
    case "apple":
      return <Apple aria-hidden="true" />;
    case "github":
      return <Github aria-hidden="true" />;
    case "x":
      return <XMark />;
  }
}

export function ConsoleTopbar(props: { product: "Admin" | "Developer" }) {
  return (
    <header class="topbar">
      <a class="topbar-brand" href={serviceURL("landing")} aria-label="Ditto">
        <Wordmark />
        <small>{props.product}</small>
      </a>
      <div class="topbar-center" />
      <div class="topbar-right">
        <a class="pill hide-mobile" href={getDittoAppURL()}>
          Open Ditto <ArrowUpRight aria-hidden="true" />
        </a>
        <AppearanceMenu />
      </div>
    </header>
  );
}

/**
 * Full-screen state while the shared session is being checked. Branded, brief,
 * and distinct from the in-page skeletons.
 */
export function SessionSplash(props: { product: "Admin" | "Developer"; message?: string }) {
  return (
    <>
      <div class="glow" aria-hidden="true" />
      <div class="shell" data-console-kind={props.product === "Admin" ? "admin" : "developer"}>
        <ConsoleTopbar product={props.product} />
        <main class="splash" aria-live="polite" aria-busy="true">
          <div class="splash-mark" aria-hidden="true">
            <DittoSymbol />
          </div>
          <span class="kicker">{props.message ?? "Checking your Ditto session"}</span>
          <div class="splash-bar" aria-hidden="true">
            <i />
          </div>
        </main>
      </div>
    </>
  );
}

const ADMIN_POINTS = [
  ["People", "Members, roles, join links and allowed domains."],
  ["Spaces", "Shared knowledge spaces with scoped keys and grants."],
  ["Access", "One role vocabulary across every space, app and key."],
] as const;

const DEVELOPER_POINTS = [
  ["Endpoints", "One OpenAI-compatible URL with memory, tools and traces."],
  ["Apps", "Admin keys, Sign in with Ditto, tester links, publishing."],
  ["Move resources", "Organize work across your accounts, organizations, and Spaces."],
] as const;

export function LoginScreen(props: {
  product: "Admin" | "Developer";
  isPending: boolean;
  error: string;
  onSignIn: (provider: Provider) => Promise<void>;
  /** Accounts still signed in on this browser that can be resumed without a provider round trip. */
  accounts?: SessionAccount[];
  onContinueAs?: (userID: string) => Promise<void>;
}) {
  const resumable = () => props.accounts ?? [];
  const points = () => (props.product === "Admin" ? ADMIN_POINTS : DEVELOPER_POINTS);
  return (
    <>
      <div class="glow" aria-hidden="true" />
      <div class="shell" data-console-kind={props.product === "Admin" ? "admin" : "developer"}>
        <ConsoleTopbar product={props.product} />
        <main class="login" data-testid="login-screen">
          <section class="login-intro">
            <span class="kicker">{props.product} console</span>
            <h1 class="display">
              <Show
                when={props.product === "Admin"}
                fallback={
                  <>
                    Sign <em>in.</em>
                  </>
                }
              >
                Your team, <em>one</em> Memory.
              </Show>
            </h1>
            <p class="sub">
              {props.product === "Admin"
                ? "Sign in to manage your organization: people, roles, Spaces and access, in one place."
                : "Build on the endpoint that remembers."}
            </p>
            <ul class="login-points">
              <For each={points()}>
                {([title, text], index) => (
                  <li>
                    <span class="n">0{index() + 1}</span>
                    <strong>{title}</strong>
                    <span>{text}</span>
                  </li>
                )}
              </For>
            </ul>
          </section>
          <section class="login-panel" aria-labelledby="sign-in-title">
            <div class="login-panel-head">
              <div>
                <h2 id="sign-in-title">
                  {resumable().length > 0 ? "Welcome back" : "Sign in to Ditto"}
                </h2>
                <p>
                  {resumable().length > 0
                    ? "These accounts are still signed in on this browser. Pick one, or sign in with another."
                    : "Same account as the Ditto app. One sign-in follows you across every HeyDitto site."}
                </p>
              </div>
            </div>
            <Show when={resumable().length > 0}>
              <div class="resume-list" aria-label="Continue as">
                <For each={resumable()}>
                  {(account) => (
                    <button
                      type="button"
                      class="resume-item"
                      data-testid="continue-as"
                      data-user-id={account.userID}
                      disabled={props.isPending}
                      onClick={() => void props.onContinueAs?.(account.userID)}
                    >
                      <Avatar name={account.displayName || account.email} tone="paper" />
                      <span class="who">
                        <strong>{account.displayName || account.email}</strong>
                        <small>{account.email}</small>
                      </span>
                      <span class="tiny muted">Continue</span>
                    </button>
                  )}
                </For>
              </div>
              <div class="menu-label" style={{ padding: "6px 0 0" }}>
                Or sign in with
              </div>
            </Show>
            <div class="provider-list">
              <For each={providers}>
                {(provider) => (
                  <button
                    type="button"
                    class="pill"
                    data-testid={`sign-in-${provider.id}`}
                    disabled={props.isPending}
                    onClick={() => void props.onSignIn(provider.id)}
                  >
                    <ProviderIcon id={provider.id} />
                    {provider.label}
                    <Show when={props.isPending}>
                      <span class="spinner" aria-hidden="true" style={{ "margin-left": "auto" }} />
                    </Show>
                  </button>
                )}
              </For>
            </div>
            <Show when={props.error}>
              <p class="inline-error" role="alert">
                {props.error}
              </p>
            </Show>
            <div class="login-foot">
              <span class="chip">
                <ShieldCheck aria-hidden="true" /> First-party session
              </span>
              <span class="tiny muted">
                Already signed in on another HeyDitto site? This page opens on its own.
              </span>
            </div>
          </section>
        </main>
      </div>
    </>
  );
}
