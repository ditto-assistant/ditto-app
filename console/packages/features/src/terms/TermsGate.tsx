import { useQueryClient } from "@tanstack/solid-query";
import {
  Ban,
  Bot,
  ChevronDown,
  DoorOpen,
  FileText,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-solid";
import { createMemo, createSignal, For, type JSX, Match, Show, Switch } from "solid-js";
import {
  hasAcceptedCurrentTerms,
  hasAIDataConsent,
  PRIVACY_POLICY_URL,
  queryKeys,
  termsAPI,
  type TermsStatus,
} from "@heyditto/api-client";
import { createQuery, useAuth } from "@heyditto/console-core";
import {
  confirm,
  ConsoleTopbar,
  errorMessage,
  ErrorState,
  Pill,
  SessionSplash,
} from "@heyditto/console-ui";
import { Markdown } from "../review/ui";
import "./terms.css";

type Product = "Admin" | "Developer";

/**
 * ditto-app `src/components/onboarding/steps/TermsStep.tsx` POINTS, word for
 * word: a plain-language reading of Terms of Service v2.0 sections 1, 3, 4, 5,
 * 7 and 10 and the AI processing notice. The full text, which the checkbox
 * agrees to, comes from the backend. Change both surfaces together.
 */
const POINTS: Array<{ icon: typeof ShieldCheck; title: string; body: string }> = [
  {
    icon: ShieldCheck,
    title: "You're 18 or older",
    body: "Ditto is for adults. Continuing confirms you're at least 18 and can accept these terms for yourself.",
  },
  {
    icon: FileText,
    title: "What you make stays yours",
    body: "You keep the rights to what you put in and to what Ditto writes for you. Ditto stores it so it can remember you.",
  },
  {
    icon: Sparkles,
    title: "AI can be wrong",
    body: "Check what Ditto writes before you rely on it, and confirm anything important before an agent acts for you.",
  },
  {
    icon: Send,
    title: "AI providers handle your requests",
    body: "To answer, Ditto sends the messages, files and context a request needs to the AI provider serving it.",
  },
  {
    icon: Ban,
    title: "No abuse, fraud or illegal use",
    body: "Accounts that harm people or break the law can be suspended. Automated high-stakes decisions about people are not allowed.",
  },
  {
    icon: DoorOpen,
    title: "Leave whenever you want",
    body: "You can stop using Ditto and ask us to delete your data. Some records stay briefly in backups and security logs.",
  },
];

/** ditto-app `AIDataConsentDetails`, word for word. */
const DATA_CATEGORIES = [
  "messages and prompts",
  "photos, files, and audio you attach",
  "voice transcripts and live voice audio",
  "memory context and connected-app results used in a request",
];
const PROVIDERS =
  "OpenAI, Anthropic, Google/Gemini, xAI, Mistral, Cerebras, OpenRouter, and providers routed through OpenRouter";

type Decision = "wait" | "error" | "terms" | "accepted";

/**
 * The account Terms of Service, before anything else in the console.
 *
 * Same text, version and records as the Ditto app's onboarding: an account
 * that accepted the current version there walks straight in, one that has not
 * gets the same agreement, and acceptance is recorded only on its explicit
 * action. Once the gate opens it stays open for this identity, so a background
 * refetch can never swap the console back out from under someone.
 */
export function TermsGate(props: { product: Product; enabled: boolean; children: JSX.Element }) {
  const auth = useAuth();
  const userID = () => auth.user()?.userID ?? "";
  const terms = createQuery(() => ({
    queryKey: queryKeys.termsOfService,
    queryFn: termsAPI.current,
    enabled: props.enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  }));
  const status = createQuery(() => ({
    queryKey: queryKeys.termsStatus(userID()),
    queryFn: () => termsAPI.status(userID()),
    enabled: props.enabled && Boolean(userID()),
    retry: 1,
  }));

  const decision = createMemo<{ uid: string | null; value: Decision }>((previous) => {
    const uid = userID();
    if (!props.enabled) return { uid: null, value: "accepted" };
    if (previous?.uid === uid && previous.value === "accepted") return previous;
    const tos = terms.data;
    const accepted = status.data;
    let value: Decision;
    if ((terms.isError && !tos) || (status.isError && !accepted)) value = "error";
    else if (!tos || !accepted) value = "wait";
    else value = hasAcceptedCurrentTerms(accepted, tos) ? "accepted" : "terms";
    return { uid, value };
  });

  return (
    <Switch>
      <Match when={decision().value === "accepted"}>{props.children}</Match>
      <Match when={decision().value === "wait"}>
        <SessionSplash product={props.product} message="Checking your Terms of Service" />
      </Match>
      <Match when={decision().value === "error"}>
        <TermsFrame product={props.product}>
          <main class="terms" data-testid="terms-error-state">
            <ErrorState
              level={1}
              title="The Terms of Service couldn't load"
              message="Check your connection and try again. The console opens once Ditto can confirm your Terms."
              onRetry={() => {
                void terms.refetch();
                void status.refetch();
              }}
            />
          </main>
        </TermsFrame>
      </Match>
      <Match when={decision().value === "terms"}>
        <TermsScreen
          product={props.product}
          updateOnly={status.data?.has_accepted === true}
          tosID={terms.data!.id}
          tosVersion={terms.data!.version}
          content={terms.data!.content}
        />
      </Match>
    </Switch>
  );
}

function TermsFrame(props: { product: Product; children: JSX.Element }) {
  return (
    <>
      <div class="glow" aria-hidden="true" />
      <div class="shell" data-console-kind={props.product === "Admin" ? "admin" : "developer"}>
        <ConsoleTopbar product={props.product} />
        {props.children}
      </div>
    </>
  );
}

function TermsScreen(props: {
  product: Product;
  updateOnly: boolean;
  tosID: number;
  tosVersion: string;
  content: string;
}) {
  const auth = useAuth();
  const client = useQueryClient();
  const userID = () => auth.user()?.userID ?? "";
  const consentKey = () => JSON.stringify([userID(), props.tosID, props.tosVersion]);
  const [agreement, setAgreement] = createSignal("");
  const agreed = () => agreement() === consentKey();
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const [open, setOpen] = createSignal<"terms" | "ai" | null>(null);
  const toggle = (panel: "terms" | "ai") =>
    setOpen((current) => (current === panel ? null : panel));
  // The Terms can be recorded while the AI consent after it fails: a retry
  // then records only what is missing.
  let termsRecordedFor = "";

  const accept = async () => {
    const uid = userID();
    if (!uid || saving() || !agreed()) return;
    const key = consentKey();
    const version = props.tosVersion;
    setSaving(true);
    setError("");
    try {
      if (termsRecordedFor !== key) {
        const result = await termsAPI.accept(uid, props.tosID);
        if (!result?.success) throw new Error("Unable to save consent. Please try again.");
        termsRecordedFor = key;
      }
      if (key !== consentKey()) return;
      // As the app does: the one checkbox also covers AI processing, recorded
      // only when the account has not already given it. Decided from a fresh
      // read of the session's own rows, never from a pending or failed one:
      // the route has no user in its path, so a cached answer could belong to
      // an account the session has since switched away from.
      const existing = await client.fetchQuery({
        queryKey: queryKeys.acknowledgements(uid),
        queryFn: termsAPI.acknowledgements,
        staleTime: 0,
      });
      if (key !== consentKey()) return;
      if (!hasAIDataConsent(existing)) await termsAPI.acceptAIDataConsent();
      if (key !== consentKey()) return;
      void client.invalidateQueries({ queryKey: queryKeys.acknowledgements(uid) });
      // Set rather than refetched, as the app does: a read racing the write
      // could still say "not accepted".
      client.setQueryData<TermsStatus>(queryKeys.termsStatus(uid), {
        has_accepted: true,
        tos_version: version,
        accepted_at: new Date().toISOString(),
      });
    } catch (cause) {
      setError(errorMessage(cause, "Unable to save consent. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const decline = () =>
    confirm({
      title: "Sign out?",
      body: "Ditto needs you to accept the Terms of Service before you can use it. You can sign out instead and come back any time.",
      confirmLabel: "Sign out",
      cancelLabel: "Keep reviewing",
      danger: true,
      onConfirm: () => auth.signOut(),
    });

  return (
    <TermsFrame product={props.product}>
      <main class="terms" data-testid="terms-screen" aria-labelledby="terms-title">
        <header class="terms-head">
          <span class="kicker">Terms of Service · v{props.tosVersion}</span>
          <h1 id="terms-title" class="display">
            {props.updateOnly ? "We've updated our Terms" : "Welcome to Ditto"}
          </h1>
          <p>
            {props.updateOnly
              ? "Here's what they mean in plain words. Agree to keep using Ditto."
              : "Before you start, here's what you're agreeing to — in plain words, with the full terms one tap away."}
          </p>
        </header>

        <ul class="terms-points" role="list">
          <For each={POINTS}>
            {(point) => (
              <li>
                <span class="terms-icon" aria-hidden="true">
                  <point.icon />
                </span>
                <span>
                  <strong>{point.title}</strong>
                  <span>{point.body}</span>
                </span>
              </li>
            )}
          </For>
        </ul>

        <div class="terms-disclosures">
          <Disclosure
            id="terms-full"
            label="Read the full Terms of Service"
            open={open() === "terms"}
            onToggle={() => toggle("terms")}
          >
            <div class="terms-full" data-testid="terms-full-text" tabindex="0">
              <Markdown source={props.content} />
            </div>
          </Disclosure>
          <Disclosure
            id="terms-ai"
            label="What gets sent to AI providers"
            open={open() === "ai"}
            onToggle={() => toggle("ai")}
          >
            <div class="terms-ai">
              <div>
                <strong>
                  <FileText aria-hidden="true" /> What may be sent
                </strong>
                <ul>
                  <For each={DATA_CATEGORIES}>{(item) => <li>{item}</li>}</For>
                </ul>
              </div>
              <div>
                <strong>
                  <Bot aria-hidden="true" /> Who receives it
                </strong>
                <p>
                  Ditto and the third-party AI providers needed for the feature or model you choose.
                  Providers may include {PROVIDERS}.
                </p>
              </div>
              <p class="terms-ai-note">
                <Mic aria-hidden="true" />
                Your current model's separate data-retention notice still applies. This permission
                only covers sending data so Ditto can function.
              </p>
            </div>
          </Disclosure>
        </div>

        <label class="terms-agree" for="terms-agree">
          <input
            id="terms-agree"
            type="checkbox"
            data-testid="terms-agree"
            checked={agreed()}
            disabled={saving()}
            onChange={(event) => {
              setError("");
              setAgreement(event.currentTarget.checked ? consentKey() : "");
            }}
          />
          <span>
            I agree to the Terms of Service and consent to Ditto sending my messages, uploads, voice
            data, and relevant app context to Ditto and selected AI providers to provide the
            service, as described here.{" "}
            <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
          </span>
        </label>

        <Show when={error()}>
          <p class="inline-error" role="alert" data-testid="terms-error">
            {error()}
          </p>
        </Show>

        <footer class="terms-actions">
          <Pill
            tone="coral"
            data-testid="terms-accept"
            disabled={!agreed()}
            busy={saving()}
            onClick={() => void accept()}
          >
            Agree and continue
          </Pill>
          <Pill tone="ghost" data-testid="terms-decline" disabled={saving()} onClick={decline}>
            Decline
          </Pill>
        </footer>
      </main>
    </TermsFrame>
  );
}

function Disclosure(props: {
  id: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  return (
    <div class="terms-disclosure" classList={{ "is-open": props.open }}>
      <button
        type="button"
        aria-expanded={props.open}
        aria-controls={props.id}
        onClick={() => props.onToggle()}
      >
        {props.label}
        <ChevronDown aria-hidden="true" />
      </button>
      <Show when={props.open}>
        <div id={props.id}>{props.children}</div>
      </Show>
    </div>
  );
}
