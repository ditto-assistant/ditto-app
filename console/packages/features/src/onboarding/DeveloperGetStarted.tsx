import { useQueryClient } from "@tanstack/solid-query";
import { Check, CircleDashed, ExternalLink, Github, Server, Terminal } from "lucide-solid";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  Show,
  Switch,
} from "solid-js";
import {
  agentAccountAPI,
  developerAPI,
  endpointSnippets,
  inferenceAPI,
  mcpKeyAPI,
  type OnboardingProfile,
  type OnboardingProfilePatch,
  type OnboardingRole,
  onboardingProfileAPI,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  getAPIBase,
  getDittoAppURL,
  getInferenceBase,
  useAuth,
  useWorkspace,
} from "@heyditto/console-core";
import {
  Chip,
  CodeBlock,
  errorMessage,
  Input,
  LoadingRows,
  Pill,
  PillLink,
  Segmented,
  TextLink,
  toast,
} from "@heyditto/console-ui";
import { CreateEndpointDialog } from "../endpoints/EndpointsPanels";
import { useAuthScopedQuery } from "../hooks";
import { useGitHubConnect } from "../review/github";
import { type GitHubAccess, gitHubAccessReady } from "../review/githubAccess";
import { DeveloperOverviewPage } from "../overview/DeveloperOverview";
import {
  creditMeter,
  DEVELOPER_STEPS,
  type DeveloperSignals,
  type DeveloperStepID,
  finishSteps,
  firstTouchPatch,
  formatTokens,
  type HomeDecision,
  homeDecision,
  nextOpenStep,
  rewardFor,
  ROLE_OPTIONS,
  roleLabel,
  skipSteps,
  stepState,
  unrecordedCompletions,
} from "./developerOnboarding";
import "./get-started.css";

/** The overview page's own query key for the personal 30-day window, so both share one cache. */
const personalOverviewKey = (userID: string) => ["developer-overview", userID, "", 30] as const;

/** No retry on a 4xx: an older backend without the profile route must not hold up the page. */
const retryUnlessClientError = (failureCount: number, error: unknown) => {
  const status = (error as { status?: number } | null)?.status ?? 0;
  return !(status >= 400 && status < 500) && failureCount < 1;
};

function useOnboardingProfileQuery(enabled: () => boolean = () => true) {
  const auth = useAuth();
  const userID = () => auth.user()?.userID ?? "";
  return createQuery(() => ({
    queryKey: queryKeys.onboardingProfile(userID()),
    queryFn: onboardingProfileAPI.get,
    enabled: Boolean(userID()) && enabled(),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  }));
}

function usePersonalEndpointsQuery(enabled: () => boolean = () => true) {
  const auth = useAuth();
  const uid = () => auth.user()?.userID ?? "";
  return createQuery(() => ({
    queryKey: [...queryKeys.endpoints(""), uid()],
    queryFn: () => inferenceAPI.list(""),
    enabled: !!uid() && enabled(),
    staleTime: 30_000,
  }));
}

/**
 * The developer home: first-run setup for a new personal account whose shared
 * onboarding profile is neither completed nor dismissed, the overview for
 * everyone else. It decides once per identity and workspace, so a refetch
 * (the endpoint someone just created) never swaps the page under them.
 */
export function DeveloperHomePage() {
  const auth = useAuth();
  const workspace = useWorkspace();
  const personal = () => workspace.companyId() === "";
  const profile = useOnboardingProfileQuery(personal);
  const endpoints = usePersonalEndpointsQuery(personal);
  // Decided synchronously from whatever is cached, so a return visit renders
  // its page on the first pass instead of a loading frame and a swap. Once
  // decided it latches per identity and workspace: later refetches only re-run
  // this memo when that scope changes.
  const scope = () => `${auth.user()?.userID ?? ""}:${workspace.companyId()}`;
  const [exitedFor, setExitedFor] = createSignal<string>();
  const latched = createMemo<{ scope: string; value: HomeDecision }>((previous) => {
    const current = scope();
    if (previous?.scope === current && previous.value !== "wait") return previous;
    return {
      scope: current,
      value: homeDecision({
        personal: personal(),
        profile: profile.data,
        profileFailed: profile.isError,
        endpoints: endpoints.data?.endpoints.filter((e) => !e.companyId).length,
        endpointsFailed: endpoints.isError,
      }),
    };
  });
  const decision = (): HomeDecision => (exitedFor() === scope() ? "overview" : latched().value);

  return (
    <Switch>
      <Match when={decision() === "get-started"}>
        <DeveloperGetStartedPage onExit={() => setExitedFor(scope())} />
      </Match>
      <Match when={decision() === "overview"}>
        <DeveloperOverviewPage />
      </Match>
      <Match when={decision() === "wait"}>
        <div class="page" aria-busy="true">
          <LoadingRows />
        </div>
      </Match>
    </Switch>
  );
}

/**
 * Developer first-run setup. Reads and writes the account onboarding profile
 * the Ditto app uses, links to the console's existing flows for every action,
 * and derives each step's completion from real data wherever the console can
 * see it.
 */
export function DeveloperGetStartedPage(props: {
  /** Called after setup is finished or skipped. */
  onExit: () => void;
  /** Where the query string for first-touch acquisition comes from; tests pass one. */
  search?: string;
}) {
  const auth = useAuth();
  const client = useQueryClient();
  const userID = () => auth.user()?.userID ?? "";

  const profileQuery = useOnboardingProfileQuery();
  const profileData = useAuthScopedQuery(profileQuery);
  const profile = () => profileData.data();

  const endpointsQuery = usePersonalEndpointsQuery();
  const endpointsData = useAuthScopedQuery(endpointsQuery);
  const personalEndpoints = createMemo(() =>
    (endpointsData.data()?.endpoints ?? []).filter((e) => !e.companyId),
  );
  const firstEndpoint = () => personalEndpoints()[0];
  const baseUrl = () => endpointsData.data()?.baseUrl ?? `${getInferenceBase()}/v1`;

  const overviewQuery = createQuery(() => ({
    queryKey: personalOverviewKey(userID()),
    queryFn: () => developerAPI.overview(30, ""),
    enabled: Boolean(userID()) && personalEndpoints().length > 0,
    staleTime: 30_000,
  }));
  const overview = useAuthScopedQuery(overviewQuery);

  const agentsQuery = createQuery(() => ({
    queryKey: queryKeys.agentAccounts,
    queryFn: agentAccountAPI.list,
  }));
  const agents = useAuthScopedQuery(agentsQuery);
  const mcpKeysQuery = createQuery(() => ({
    queryKey: queryKeys.mcpKeys,
    queryFn: mcpKeyAPI.list,
  }));
  const mcpKeys = useAuthScopedQuery(mcpKeysQuery);
  // The connection, installation and repositories themselves, not the
  // reward: accounts that connected GitHub before rewards existed (or after
  // the offer window) never earn one. Shares the Review page's cache entries.
  const [githubError, setGithubError] = createSignal("");
  const github = useGitHubConnect(userID, setGithubError);
  // An action's error describes the state it failed in: once GitHub reports a
  // different one (connected in another tab, say), it no longer applies.
  createEffect(on(github.access, () => setGithubError(""), { defer: true }));
  const signals = createMemo<DeveloperSignals>(() => ({
    endpoints: personalEndpoints().length,
    requests: overview.data()?.requests ?? 0,
    agentConnected:
      (agents.data() ?? []).some((agent) => agent.status !== "revoked") ||
      (mcpKeys.data() ?? []).some((key) => !key.revokedAt && Boolean(key.lastUsedAt)),
    // Only a successful answer that Ditto can read a repository. A failed
    // check is "error" and completes nothing, reward or not.
    githubConnected: gitHubAccessReady(github.access()),
    githubAccess: github.access(),
  }));

  // One PATCH at a time, each landing in the profile cache for the identity
  // that sent it: the account can switch while a request is in flight.
  let queue: Promise<unknown> = Promise.resolve();
  const send = (patch: OnboardingProfilePatch) => {
    const owner = userID();
    const run = queue.then(async () => {
      if (owner !== userID()) throw new Error("Account changed");
      const next = await onboardingProfileAPI.patch(patch);
      client.setQueryData(queryKeys.onboardingProfile(owner), next);
      return next;
    });
    queue = run.catch(() => undefined);
    return run;
  };

  // First touch: acquisition and the default role, once per identity.
  const firstTouches = new Map<string, OnboardingProfilePatch>();
  const attempted = new Set<string>();
  createEffect(() => {
    const current = profile();
    const owner = userID();
    if (!current || !owner || attempted.has(owner)) return;
    const search = props.search ?? (typeof window !== "undefined" ? window.location.search : "");
    const patch = firstTouches.get(owner) ?? firstTouchPatch(current, search);
    if (!patch) return;
    firstTouches.set(owner, patch);
    attempted.add(owner);
    send(patch)
      .catch((err) => {
        // A campaign parameter the server rejects must not cost the referrer.
        if (
          [400, 422].includes((err as { status?: number })?.status ?? 0) &&
          owner === userID() &&
          patch.acquisition &&
          Object.keys(patch.acquisition).length > 2
        )
          return send({
            ...patch,
            acquisition: {
              referrer: patch.acquisition.referrer!,
              audience: patch.acquisition.audience!,
            },
          });
        throw err;
      })
      .then(
        () => firstTouches.delete(owner),
        () => attempted.delete(owner),
      );
  });

  // Record what the console observed done, so the app does not ask again.
  const recording = new Set<string>();
  createEffect(() => {
    const current = profile();
    if (!current) return;
    const steps = unrecordedCompletions(current, signals());
    if (!steps) return;
    const key = `${userID()}:${Object.keys(steps).sort().join(",")}`;
    if (recording.has(key)) return;
    recording.add(key);
    send({ steps }).catch(() => recording.delete(key));
  });

  const [busy, setBusy] = createSignal<"" | "finish" | "dismiss" | "role" | DeveloperStepID>("");
  const act = async (kind: NonNullable<ReturnType<typeof busy>>, patch: OnboardingProfilePatch) => {
    setBusy(kind);
    try {
      await send(patch);
      return true;
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not save your setup. Try again."));
      return false;
    } finally {
      setBusy("");
    }
  };
  const skip = (id: DeveloperStepID) => void act(id, { steps: skipSteps(id) });
  const finish = async () => {
    const current = profile();
    if (!current) return;
    if (await act("finish", { completed: true, steps: finishSteps(current, signals()) }))
      props.onExit();
  };
  const dismiss = async () => {
    if (await act("dismiss", { dismissed: true })) props.onExit();
  };

  // A step's "Check" spinner answers the click only. Tying it to isFetching
  // made it spin on every mount and background refetch nobody asked for.
  const [checking, setChecking] = createSignal<DeveloperStepID | "">("");
  const check = (id: DeveloperStepID, refetch: () => Promise<unknown>) => {
    setChecking(id);
    void refetch().finally(() => setChecking((current) => (current === id ? "" : current)));
  };

  /** undefined follows the first open step; "none" is everything folded by hand. */
  const [expanded, setExpanded] = createSignal<DeveloperStepID | "none" | undefined>();
  const current = () => {
    const p = profile();
    const choice = expanded();
    if (!p || choice === "none") return undefined;
    return choice ?? nextOpenStep(p, signals());
  };
  const allResolved = () => {
    const p = profile();
    return Boolean(p && !nextOpenStep(p, signals()));
  };

  return (
    <div class="page get-started" data-testid="developer-get-started">
      <header class="get-started-head">
        <span class="kicker">Get started</span>
        <h1 class="display">Give your code a memory.</h1>
        <p>
          A Router endpoint, one request through it and your coding agent connected. Ditto keeps
          what matters between sessions. Every step can wait.
        </p>
      </header>

      <Show
        when={profile()}
        fallback={
          <Show when={profileData.error()} fallback={<LoadingRows rows={4} />}>
            <div class="notice">
              <div class="body">
                <strong>Setup is unavailable right now.</strong>
                <p>Your endpoints and keys work as usual. Try again in a moment.</p>
                <div class="act">
                  <Pill onClick={() => void profileQuery.refetch()}>Retry</Pill>
                  <Pill tone="ghost" onClick={() => props.onExit()}>
                    Go to overview
                  </Pill>
                </div>
              </div>
            </div>
          </Show>
        }
      >
        {(p) => (
          <>
            <RolePicker
              profile={p()}
              busy={busy() === "role"}
              onChoose={(role, detail) =>
                void act("role", {
                  role,
                  roleDetail: role === "other" ? detail : "",
                  steps: { role: "completed" },
                })
              }
            />

            <Show when={p().credits?.eligible ? p().credits : null}>
              {(credits) => <CreditMeter credits={credits()} />}
            </Show>

            <ol class="get-started-steps">
              <For each={DEVELOPER_STEPS}>
                {(step, index) => {
                  const state = () => stepState(step.id, p(), signals());
                  const open = () => current() === step.id;
                  const reward = () =>
                    step.id === "github" ? rewardFor(p().credits, "github") : 0;
                  return (
                    <li
                      class="get-started-step"
                      data-step={step.id}
                      data-state={state()}
                      classList={{ "is-open": open() }}
                    >
                      <button
                        type="button"
                        class="get-started-step-head"
                        aria-expanded={open()}
                        onClick={() => setExpanded(open() ? "none" : step.id)}
                      >
                        <span class="get-started-mark" aria-hidden="true">
                          <Show when={state() === "done"} fallback={index() + 1}>
                            <Check />
                          </Show>
                        </span>
                        <span class="get-started-step-title">{step.title}</span>
                        <span class="get-started-step-chips">
                          <Show when={step.optional && state() !== "done"}>
                            <Chip>Optional</Chip>
                          </Show>
                          <Show when={reward() > 0}>
                            <Chip tone="green">+{formatTokens(reward())} tokens</Chip>
                          </Show>
                          <Show when={state() === "done"}>
                            <Chip tone="green" dot>
                              Done
                            </Chip>
                          </Show>
                          <Show when={state() === "skipped"}>
                            <Chip>Skipped</Chip>
                          </Show>
                        </span>
                      </button>
                      <Show when={open()}>
                        <div class="get-started-step-body">
                          <Switch>
                            <Match when={step.id === "router"}>
                              <RouterStep
                                endpoint={firstEndpoint()}
                                onCreated={() => {
                                  setExpanded(undefined);
                                  void client.invalidateQueries({
                                    queryKey: queryKeys.endpoints(""),
                                  });
                                }}
                              />
                            </Match>
                            <Match when={step.id === "first-request"}>
                              <FirstRequestStep
                                endpoint={firstEndpoint()}
                                baseUrl={baseUrl()}
                                checking={checking() === "first-request"}
                                onCheck={() => check("first-request", overviewQuery.refetch)}
                              />
                            </Match>
                            <Match when={step.id === "agent"}>
                              <AgentStep
                                connected={signals().agentConnected}
                                checking={checking() === "agent"}
                                onCheck={() =>
                                  check("agent", () =>
                                    Promise.all([agentsQuery.refetch(), mcpKeysQuery.refetch()]),
                                  )
                                }
                              />
                            </Match>
                            <Match when={step.id === "github"}>
                              <GitHubStep
                                access={github.access()}
                                login={github.login()}
                                installedOn={github.installation.data()?.accountLogin ?? ""}
                                repositories={github.repositories.data()?.repos.length ?? 0}
                                reward={reward()}
                                error={githubError()}
                                connecting={github.busy() || github.verifyingConnect()}
                                installing={github.installing()}
                                verifying={github.verifying()}
                                unconfirmed={github.unconfirmed()}
                                connectUnconfirmed={github.connectUnconfirmed()}
                                checking={checking() === "github"}
                                onConnect={() => void github.connect()}
                                onInstall={() => void github.install()}
                                onChangeRepositories={() => void github.install({ change: true })}
                                onCheck={() => {
                                  setGithubError("");
                                  check("github", () =>
                                    Promise.all([github.recheck(), profileQuery.refetch()]),
                                  );
                                }}
                              />
                            </Match>
                          </Switch>
                          <Show when={state() === "open"}>
                            <div class="get-started-step-skip">
                              <TextLink
                                disabled={busy() === step.id}
                                data-testid={`get-started-skip-${step.id}`}
                                onClick={() => {
                                  setExpanded(undefined);
                                  skip(step.id);
                                }}
                              >
                                Skip this step
                              </TextLink>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ol>

            <footer class="get-started-foot">
              <Pill
                tone={allResolved() ? "coral" : "dark"}
                busy={busy() === "finish"}
                data-testid="get-started-finish"
                onClick={() => void finish()}
              >
                {allResolved() ? "Finish setup" : "Finish and go to overview"}
              </Pill>
              <TextLink
                disabled={busy() === "dismiss"}
                data-testid="get-started-dismiss"
                onClick={() => void dismiss()}
              >
                Skip setup
              </TextLink>
              <span class="get-started-note">
                Opening Ditto later picks up from here; it will not ask again.
              </span>
            </footer>
          </>
        )}
      </Show>
    </div>
  );
}

function RolePicker(props: {
  profile: OnboardingProfile;
  busy: boolean;
  onChoose: (role: OnboardingRole, detail: string) => void;
}) {
  const [editing, setEditing] = createSignal(false);
  const [other, setOther] = createSignal(false);
  const [detail, setDetail] = createSignal(props.profile.roleDetail);
  const label = () =>
    props.profile.role === "other" && props.profile.roleDetail
      ? props.profile.roleDetail
      : roleLabel(props.profile.role) || "Developer";
  const choose = (role: OnboardingRole) => {
    if (role === "other") {
      setOther(true);
      return;
    }
    setEditing(false);
    setOther(false);
    props.onChoose(role, "");
  };
  return (
    <section class="get-started-role" aria-label="Your role" data-testid="get-started-role">
      <p>
        You're set up as <strong>{label()}</strong>.{" "}
        <TextLink
          aria-expanded={editing()}
          data-testid="get-started-change-role"
          onClick={() => setEditing(!editing())}
        >
          {editing() ? "Keep it" : "Change"}
        </TextLink>
      </p>
      <Show when={editing()}>
        <div class="get-started-roles" role="radiogroup" aria-label="What do you do?">
          <For each={ROLE_OPTIONS}>
            {(option) => (
              <button
                type="button"
                role="radio"
                class="pill sm"
                data-role={option.id}
                aria-checked={props.profile.role === option.id}
                disabled={props.busy}
                onClick={() => choose(option.id)}
              >
                {option.label}
              </button>
            )}
          </For>
        </div>
        <Show when={other()}>
          <div class="inline-form">
            <Input
              value={detail()}
              maxLength={80}
              aria-label="In a few words"
              placeholder="In a few words"
              onInput={(event) => setDetail(event.currentTarget.value)}
            />
            <Pill
              tone="dark"
              disabled={!detail().trim()}
              busy={props.busy}
              onClick={() => {
                setEditing(false);
                setOther(false);
                props.onChoose("other", detail().trim().slice(0, 80));
              }}
            >
              Save
            </Pill>
          </div>
        </Show>
      </Show>
    </section>
  );
}

function CreditMeter(props: { credits: NonNullable<OnboardingProfile["credits"]> }) {
  const meter = () => creditMeter(props.credits);
  const until = () => {
    if (!props.credits.eligibleUntil) return "";
    const date = new Date(props.credits.eligibleUntil);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  return (
    <section class="get-started-credits" data-testid="get-started-credits">
      <div class="between">
        <strong>
          {formatTokens(meter().have)} of {formatTokens(meter().cap)} free tokens
        </strong>
        <Show when={until()}>
          <span class="muted small">Offer ends {until()}</span>
        </Show>
      </div>
      <div
        class="get-started-meter"
        role="meter"
        aria-label="Free tokens earned"
        aria-valuemin={0}
        aria-valuemax={meter().cap}
        aria-valuenow={meter().have}
      >
        <span style={{ width: `${Math.round(meter().fraction * 100)}%` }} />
      </div>
      <p class="muted small">
        {formatTokens(props.credits.signupGrant)} for signing up, more for each app you connect in
        Ditto.
      </p>
    </section>
  );
}

function StepText(props: { children: JSX.Element }) {
  return <p class="get-started-text">{props.children}</p>;
}

function RouterStep(props: {
  endpoint: { id: string; name: string; slug: string } | undefined;
  onCreated: () => void;
}) {
  const [creating, setCreating] = createSignal(false);
  return (
    <div class="stack">
      <Show
        when={props.endpoint}
        fallback={
          <>
            <StepText>
              An endpoint is one OpenAI-compatible URL with its own model, memory and keys. Clients
              pick it by its slug.
            </StepText>
            <div class="cluster">
              <Pill
                tone="coral"
                data-testid="get-started-create-endpoint"
                onClick={() => setCreating(true)}
              >
                <Server aria-hidden="true" /> Create endpoint
              </Pill>
            </div>
          </>
        }
      >
        {(endpoint) => (
          <StepText>
            <strong>{endpoint().name || endpoint().slug}</strong> is ready as{" "}
            <code>model = "{endpoint().slug}"</code>.{" "}
            <a class="text-link" href={`/endpoints/${endpoint().id}`}>
              Open settings
            </a>
          </StepText>
        )}
      </Show>
      <CreateEndpointDialog
        open={creating()}
        companyId=""
        onClose={() => setCreating(false)}
        onCreated={() => {
          setCreating(false);
          props.onCreated();
        }}
      />
    </div>
  );
}

function FirstRequestStep(props: {
  endpoint: { id: string; slug: string } | undefined;
  baseUrl: string;
  checking: boolean;
  onCheck: () => void;
}) {
  return (
    <Show
      when={props.endpoint}
      fallback={<StepText>Create an endpoint first; its snippets appear here.</StepText>}
    >
      {(endpoint) => {
        const snippets = () => endpointSnippets(props.baseUrl, endpoint().slug);
        return (
          <div class="stack">
            <StepText>
              The CLI signs in through your browser and mints a short-lived key, so there is nothing
              to copy. For cURL or an SDK, create a key on the endpoint first.
            </StepText>
            <CodeBlock title="Coding agent · Ditto CLI" code={snippets().cli} />
            <CodeBlock title="cURL · OpenAI compatible" code={snippets().curl} />
            <div class="cluster">
              <Pill busy={props.checking} onClick={props.onCheck}>
                Check for requests
              </Pill>
              <PillLink href={`/endpoints/${endpoint().id}?tab=connect#endpoint-keys`}>
                Create a key
              </PillLink>
            </div>
          </div>
        );
      }}
    </Show>
  );
}

export function mcpSetupCommand(agent: "claude" | "codex", mcpURL: string) {
  return agent === "codex"
    ? `codex mcp add ditto --url ${mcpURL}`
    : `claude mcp add --transport http ditto ${mcpURL}`;
}

function AgentStep(props: { connected: boolean; checking: boolean; onCheck: () => void }) {
  const [agent, setAgent] = createSignal<"claude" | "codex">("claude");
  const mcpURL = `${getAPIBase()}/mcp`;
  return (
    <Show
      when={!props.connected}
      fallback={<StepText>A coding agent is connected to your Ditto over MCP.</StepText>}
    >
      <div class="stack">
        <StepText>
          One command gives Claude Code or Codex your Ditto memory over MCP. Run it, open the claim
          link your agent prints, then check here.
        </StepText>
        <Segmented
          label="Coding agent"
          value={agent()}
          onChange={setAgent}
          options={[
            { value: "claude", label: "Claude Code" },
            { value: "codex", label: "Codex" },
          ]}
        />
        <CodeBlock
          title={agent() === "codex" ? "Codex · MCP" : "Claude Code · MCP"}
          code={mcpSetupCommand(agent(), mcpURL)}
        />
        <div class="cluster">
          <Pill busy={props.checking} data-testid="get-started-check-agent" onClick={props.onCheck}>
            <Terminal aria-hidden="true" /> Check connection
          </Pill>
          <a class="text-link" href="/agents">
            Prefer an MCP key? Agents & keys
          </a>
        </div>
      </div>
    </Show>
  );
}

function GitHubStep(props: {
  access: GitHubAccess;
  login: string;
  installedOn: string;
  repositories: number;
  reward: number;
  error: string;
  connecting: boolean;
  installing: boolean;
  /** Reading GitHub again after a connection or installation. */
  verifying: boolean;
  /** That wait ended without GitHub reporting what was expected. */
  unconfirmed: boolean;
  /** A connection wait ended without the server reporting it. */
  connectUnconfirmed: boolean;
  checking: boolean;
  onConnect: () => void;
  onInstall: () => void;
  onChangeRepositories: () => void;
  onCheck: () => void;
}) {
  const appsURL = () => new URL("/settings/apps", getDittoAppURL()).href;
  const who = () => (props.login ? ` as @${props.login}` : "");
  const check = () => (
    <Pill busy={props.checking} data-testid="get-started-check-github" onClick={props.onCheck}>
      <CircleDashed aria-hidden="true" /> Check again
    </Pill>
  );
  return (
    <div class="stack" data-testid="get-started-github-step" data-access={props.access}>
      <Switch>
        <Match when={props.access === "loading"}>
          <StepText>Checking your GitHub connection…</StepText>
          <div class="cluster">{check()}</div>
        </Match>
        <Match when={props.access === "error"}>
          <StepText>Ditto couldn't reach GitHub just now. Your setup is saved.</StepText>
          <div class="cluster">{check()}</div>
        </Match>
        <Match when={props.access === "connect" || props.access === "reconnect"}>
          <StepText>
            <Show
              when={props.access === "reconnect"}
              fallback="Two quick steps on GitHub: connect your account, then install the Ditto Code app on the repositories your agent should read."
            >
              GitHub asked to be connected again. Reconnect, and Ditto picks up where you left off.
            </Show>
            <Show when={props.reward > 0}>
              {" "}
              Connecting it adds {formatTokens(props.reward)} free tokens.
            </Show>
          </StepText>
          <div class="cluster">
            <Pill
              tone="dark"
              busy={props.connecting}
              data-testid="get-started-github"
              onClick={props.onConnect}
            >
              <Github aria-hidden="true" />{" "}
              {props.access === "reconnect" ? "Reconnect GitHub" : "Connect GitHub"}
            </Pill>
            <a class="text-link" href={appsURL()} target="_blank" rel="noopener">
              Or connect it in the Ditto app
            </a>
            {check()}
          </div>
        </Match>
        <Match when={props.access === "install"}>
          <StepText>
            GitHub is connected{who()}. Now install the Ditto Code app and choose the repositories
            Ditto can read: connecting alone gives it none. Asked an organization owner to approve
            it? This step completes once they do.
          </StepText>
          <div class="cluster">
            <Pill
              tone="dark"
              busy={props.installing || props.verifying}
              data-testid="get-started-install"
              onClick={props.onInstall}
            >
              <Github aria-hidden="true" /> Install Ditto Code <ExternalLink aria-hidden="true" />
            </Pill>
            {check()}
          </div>
        </Match>
        <Match when={props.access === "no-repos"}>
          <StepText>
            Ditto Code is installed{props.installedOn ? ` on @${props.installedOn}` : ""}, but it
            can't read any repository yet. Choose at least one on GitHub.
          </StepText>
          <div class="cluster">
            <Pill
              tone="dark"
              busy={props.installing || props.verifying}
              data-testid="get-started-choose-repos"
              onClick={props.onChangeRepositories}
            >
              <Github aria-hidden="true" /> Choose repositories <ExternalLink aria-hidden="true" />
            </Pill>
            {check()}
          </div>
        </Match>
        <Match when={props.access === "ready"}>
          <StepText>
            GitHub is connected{who()}
            {props.repositories > 0
              ? ` and Ditto can read ${props.repositories} ${props.repositories === 1 ? "repository" : "repositories"}.`
              : "."}{" "}
            <button type="button" class="text-link" onClick={props.onChangeRepositories}>
              Change repositories
            </button>
          </StepText>
        </Match>
      </Switch>
      <Show when={props.access !== "ready" && props.access !== "error"}>
        <Show
          when={props.verifying}
          fallback={
            <Switch>
              {/* Organization approval belongs to the install step only. */}
              <Match when={props.unconfirmed && props.access === "install"}>
                <p class="tiny muted" role="status" data-testid="get-started-github-unconfirmed">
                  GitHub hasn't reported it yet. If an organization owner has to approve Ditto Code,
                  this step completes once they do; otherwise check again in a moment.
                </p>
              </Match>
              <Match
                when={
                  props.connectUnconfirmed &&
                  (props.access === "connect" || props.access === "reconnect")
                }
              >
                <p class="tiny muted" role="status" data-testid="get-started-github-unconfirmed">
                  Ditto hasn't seen the connection yet. Check again in a moment, or connect GitHub
                  again.
                </p>
              </Match>
            </Switch>
          }
        >
          <p class="tiny muted" role="status" data-testid="get-started-github-verifying">
            <span class="spinner" aria-hidden="true" />{" "}
            {props.access === "connect" || props.access === "reconnect"
              ? "Checking your GitHub connection…"
              : "Checking GitHub for your repositories…"}
          </p>
        </Show>
      </Show>
      <Show when={props.error}>
        <p class="inline-error" role="alert" data-testid="get-started-github-error">
          {props.error}
        </p>
      </Show>
    </div>
  );
}
