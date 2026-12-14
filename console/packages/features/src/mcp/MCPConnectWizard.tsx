import { createMemo, createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";
import { createMutation } from "@tanstack/solid-query";
import {
  MCP_AUTH_TYPES,
  MCP_TRANSPORTS,
  type MCPConnection,
  type MCPConnectionInput,
  mcpConnectionAPI,
  queryKeys,
  transportLabel,
} from "@heyditto/api-client";
import { runOAuthPopup } from "@heyditto/console-core";
import {
  Checkbox,
  errorMessage,
  Field,
  Input,
  Notice,
  Pill,
  Segmented,
  TextLink,
  toast,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

/**
 * Connecting an MCP server, one decision at a time.
 *
 * The flow is a stepper rather than a form because the steps genuinely depend
 * on each other: whether you are asked for a URL depends on where the
 * connection lives, whether you are asked for headers depends on whether the
 * server wants OAuth, and you cannot choose tools before something has told you
 * what the server offers. A single form would have to render every field for
 * every path and let people fill in the ones that turn out not to apply.
 *
 * Each step is answerable from what is on screen. Nothing asks the person to go
 * and find a value from somewhere else, except the one thing only they have:
 * the server's URL.
 */

type Step = "where" | "server" | "authorize" | "review";

const STEPS: ReadonlyArray<{ id: Step; label: string }> = [
  { id: "where", label: "Where" },
  { id: "server", label: "Server" },
  { id: "authorize", label: "Authorize" },
  { id: "review", label: "Review" },
];

export interface MCPConnectWizardProps {
  companyId: string;
  companyName: string;
  onDone: (connection: MCPConnection) => void;
  onCancel: () => void;
}

function suggestedServerName(value: string): string {
  try {
    const labels = new URL(value).hostname.split(".").filter(Boolean);
    const name = labels.find((label) => !["mcp", "api", "www"].includes(label.toLowerCase()));
    return name
      ? name.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
      : "";
  } catch {
    return "";
  }
}

export function MCPConnectWizard(props: MCPConnectWizardProps) {
  const invalidate = useInvalidate();

  const [step, setStep] = createSignal<Step>("where");
  const [name, setName] = createSignal("");
  const [url, setUrl] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [transport, setTransport] =
    createSignal<(typeof MCP_TRANSPORTS)[number]>("streamable_http");
  const [authType, setAuthType] = createSignal<(typeof MCP_AUTH_TYPES)[number]>("oauth");
  const [headers, setHeaders] = createSignal<Array<{ key: string; value: string }>>([
    { key: "Authorization", value: "" },
  ]);
  const [created, setCreated] = createSignal<MCPConnection | null>(null);
  const [authorized, setAuthorized] = createSignal(false);
  const [authNote, setAuthNote] = createSignal("");
  const [oauthConnecting, setOAuthConnecting] = createSignal(false);

  const trimmedName = () => name().trim();
  const trimmedURL = () => url().trim();

  /**
   * A URL is only usable if it is absolute and HTTPS. Checking it here rather
   * than letting the backend reject it means the person finds out while they
   * are still looking at the field they typed it into.
   */
  const urlProblem = createMemo(() => {
    const value = trimmedURL();
    if (!value) return "";
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return "That does not look like a full URL — include https://";
    }
    if (parsed.protocol !== "https:") {
      // Not pedantry: the connection carries a bearer token on every request.
      return "The server must be reachable over https.";
    }
    return "";
  });

  const connectionName = () => trimmedName() || suggestedServerName(trimmedURL());
  const canLeaveServerStep = () => !!connectionName() && !!trimmedURL() && !urlProblem();

  const filledHeaders = () =>
    headers().filter((header) => header.key.trim() && header.value.trim());

  const connectionInput = (): MCPConnectionInput => ({
    name: connectionName(),
    description: description().trim(),
    transport: transport(),
    config: {
      url: trimmedURL(),
      authType: authType(),
      headers:
        authType() === "headers"
          ? Object.fromEntries(
              filledHeaders().map((header) => [header.key.trim(), header.value.trim()]),
            )
          : undefined,
    },
  });

  const create = createMutation(() => ({
    mutationFn: () => mcpConnectionAPI.create(props.companyId, connectionInput()),
    onSuccess: (connection: MCPConnection) => {
      setCreated(connection);
      void invalidate(queryKeys.mcpConnections(props.companyId));
      // A header-authenticated connection is finished the moment it is stored;
      // only OAuth has anything left to do.
      setStep(connection.config.authType === "oauth" ? "authorize" : "review");
    },
    onError: (cause: unknown) => toast.error(errorMessage(cause)),
  }));

  const authorize = createMutation(() => ({
    mutationFn: async () => {
      const connection = created();
      if (!connection) throw new Error("Save the connection first.");
      return runOAuthPopup({
        name: "ditto-mcp-oauth",
        authorizationURL: () => mcpConnectionAPI.startOAuth(props.companyId, connection.id),
      });
    },
    onSuccess: async (outcome) => {
      void invalidate(queryKeys.mcpConnections(props.companyId));
      switch (outcome.status) {
        case "completed":
          setAuthorized(true);
          setAuthNote("");
          setStep("review");
          return;
        case "cancelled":
          // The callback runs on the API origin, so on some hosts the window
          // closing is all we ever see. Saying "we could not tell" is more
          // useful than claiming either outcome.
          setAuthNote(
            "The window closed before we heard back. If you finished signing in, the connection list will show it as connected.",
          );
          setStep("review");
          return;
        case "blocked":
          setAuthNote("Your browser blocked the popup. Allow popups for this site and try again.");
          return;
        default:
          setAuthNote(outcome.message);
      }
    },
    onError: (cause: unknown) => setAuthNote(errorMessage(cause)),
  }));

  // OAuth is the normal MCP path. Start with the URL the person pasted, create
  // the connection only after a popup has opened in their click gesture, then
  // let the backend's challenge/discovery decide whether that endpoint supports
  // OAuth. This avoids asking people to select a protocol they should not have
  // to understand, while still leaving a deliberate headers path below.
  let oauthDraft: { signature: string; connection: MCPConnection } | undefined;
  const connectWithOAuth = async (): Promise<void> => {
    if (!canLeaveServerStep() || oauthConnecting()) return;
    setOAuthConnecting(true);
    const outcome = await runOAuthPopup({
      name: "ditto-mcp-oauth",
      authorizationURL: async () => {
        const company = props.companyId;
        const input = {
          ...connectionInput(),
          config: { url: trimmedURL(), authType: "oauth" as const },
        };
        const signature = JSON.stringify([company, input]);
        const connection =
          oauthDraft?.signature === signature
            ? oauthDraft.connection
            : await mcpConnectionAPI.create(company, input);
        if (props.companyId !== company) throw new Error("Workspace changed. Start again.");
        oauthDraft = { signature, connection };
        setCreated(connection);
        void invalidate(queryKeys.mcpConnections(company));
        return mcpConnectionAPI.startOAuth(company, connection.id);
      },
    });
    setOAuthConnecting(false);
    switch (outcome.status) {
      case "completed":
        setAuthorized(true);
        setAuthNote("");
        setStep("review");
        return;
      case "cancelled":
        if (!created()) {
          setAuthNote("Sign-in closed before the connection was saved. Try again.");
          return;
        }
        setAuthNote(
          "The window closed before we heard back. If you finished signing in, the connection list will show it as connected.",
        );
        setStep("review");
        return;
      case "blocked":
        setAuthNote("Your browser blocked the popup. Allow popups for this site and try again.");
        return;
      default:
        setAuthNote(outcome.message);
        // A server may have been saved before OAuth discovery rejected it. Keep
        // it mounted so the person can retry or finish configuration later.
        if (created()) setStep("authorize");
    }
  };

  const finish = (): void => {
    const connection = created();
    if (connection) props.onDone(connection);
  };

  return (
    <div class="stack" data-testid="mcp-connect-wizard">
      <ol class="mcp-steps" aria-label="Connect an MCP server">
        <For each={STEPS}>
          {(entry, index) => (
            <li
              classList={{
                "is-current": step() === entry.id,
                "is-done": STEPS.findIndex((s) => s.id === step()) > index(),
              }}
            >
              <span class="mcp-step-num">{index() + 1}</span>
              <span>{entry.label}</span>
            </li>
          )}
        </For>
      </ol>

      <SolidSwitch>
        <Match when={step() === "where"}>
          <div class="stack-sm">
            <p class="lead">
              This connection will belong to {props.companyName}. Anyone who can manage the
              organization can change it, and its endpoints can run its tools.
            </p>
            <Notice title="Connecting for yourself instead?">
              Personal connections live in the Ditto app, under Settings → Agent tools. Those stay
              yours; this one belongs to the organization even after you leave it.
            </Notice>
            <div class="cluster">
              <Pill onClick={() => setStep("server")} data-testid="mcp-wizard-start">
                Continue
              </Pill>
              <TextLink onClick={props.onCancel}>Cancel</TextLink>
            </div>
          </div>
        </Match>

        <Match when={step() === "server"}>
          <div class="stack-sm">
            <Field
              label="Name (optional)"
              hint="What the team will call it. We suggest one from the URL if you leave this blank."
            >
              <Input
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
                placeholder="Linear"
                data-testid="mcp-wizard-name"
              />
            </Field>
            <Field label="Server URL" hint="The MCP endpoint the server publishes." class="span-2">
              <Input
                mono
                value={url()}
                onInput={(event) => setUrl(event.currentTarget.value)}
                placeholder="https://mcp.linear.app/mcp"
                data-testid="mcp-wizard-url"
              />
            </Field>
            <Show when={urlProblem()}>
              <p class="tiny errtext">{urlProblem()}</p>
            </Show>
            <Field label="Description" hint="Optional. Why the team has this connected.">
              <Input
                value={description()}
                onInput={(event) => setDescription(event.currentTarget.value)}
                placeholder="Issues and projects"
              />
            </Field>
            <Field
              label="Transport"
              hint="Streamable HTTP unless the server only speaks the older SSE protocol. Ditto detects it either way; this is what we record."
            >
              <Segmented
                label="Transport"
                value={transport()}
                onChange={setTransport}
                options={MCP_TRANSPORTS.map((value) => ({
                  value,
                  label: transportLabel(value),
                }))}
              />
            </Field>
            <div class="stack-sm">
              <p class="tiny muted">
                Paste an MCP URL and Ditto will check it for OAuth, then open its sign-in page.
              </p>
              <Show when={authNote()}>
                <Notice tone="coral" title="Could not start sign-in">
                  {authNote()}
                </Notice>
              </Show>
              <div class="cluster">
                <Pill
                  onClick={() => void connectWithOAuth()}
                  busy={oauthConnecting()}
                  disabled={!canLeaveServerStep() || oauthConnecting()}
                  data-testid="mcp-wizard-connect-oauth"
                >
                  Sign in with OAuth
                </Pill>
                <TextLink
                  onClick={() => {
                    setAuthType("headers");
                    setStep("authorize");
                  }}
                >
                  Use API key or headers instead
                </TextLink>
                <TextLink onClick={() => setStep("where")}>Back</TextLink>
              </div>
            </div>
          </div>
        </Match>

        <Match when={step() === "authorize"}>
          <div class="stack-sm">
            <Show
              when={created()}
              fallback={
                <>
                  <Show when={authType() === "headers"}>
                    <div class="stack-sm">
                      <p class="tiny muted">
                        Header values are encrypted and never shown again — the connection page
                        lists which headers are set, not what is in them.
                      </p>
                      <For each={headers()}>
                        {(header, index) => (
                          <div class="grid-2">
                            <Field label="Header">
                              <Input
                                value={header.key}
                                onInput={(event) =>
                                  setHeaders((current) =>
                                    current.map((entry, i) =>
                                      i === index()
                                        ? { ...entry, key: event.currentTarget.value }
                                        : entry,
                                    ),
                                  )
                                }
                                placeholder="Authorization"
                              />
                            </Field>
                            <Field label="Value">
                              <Input
                                type="password"
                                value={header.value}
                                onInput={(event) =>
                                  setHeaders((current) =>
                                    current.map((entry, i) =>
                                      i === index()
                                        ? { ...entry, value: event.currentTarget.value }
                                        : entry,
                                    ),
                                  )
                                }
                                placeholder="Bearer …"
                              />
                            </Field>
                          </div>
                        )}
                      </For>
                      <TextLink
                        onClick={() =>
                          setHeaders((current) => [...current, { key: "", value: "" }])
                        }
                      >
                        Add another header
                      </TextLink>
                    </div>
                  </Show>

                  <div class="cluster">
                    <Pill
                      onClick={() => create.mutate()}
                      busy={create.isPending}
                      disabled={
                        create.isPending ||
                        (authType() === "headers" && filledHeaders().length === 0)
                      }
                      data-testid="mcp-wizard-save"
                    >
                      Save connection
                    </Pill>
                    <TextLink onClick={() => setStep("server")}>Back</TextLink>
                  </div>
                </>
              }
            >
              {(connection) => (
                <>
                  <p class="lead">
                    {connection().name} is saved. Sign in to it once so Ditto can hold a token on
                    the organization's behalf.
                  </p>
                  <Show when={authNote()}>
                    <Notice tone="coral" title="About that window">
                      {authNote()}
                    </Notice>
                  </Show>
                  <div class="cluster">
                    <Pill
                      onClick={() => authorize.mutate()}
                      busy={authorize.isPending}
                      disabled={authorize.isPending}
                      data-testid="mcp-wizard-authorize"
                    >
                      Sign in to {connection().name}
                    </Pill>
                    <TextLink onClick={() => setStep("review")}>Do this later</TextLink>
                  </div>
                </>
              )}
            </Show>
          </div>
        </Match>

        <Match when={step() === "review"}>
          <Show when={created()}>
            {(connection) => (
              <div class="stack-sm">
                <p class="lead">
                  {connection().name} is connected to {props.companyName}.
                </p>
                <Show
                  when={connection().config.authType !== "oauth" || authorized()}
                  fallback={
                    <Notice tone="coral" title="Sign-in not confirmed">
                      {authNote() ||
                        "Check the connection list to confirm sign-in before using its tools."}
                    </Notice>
                  }
                >
                  <Notice title="Next: put its tools on an endpoint">
                    A connection on its own does nothing. Open an endpoint's Tools tab to choose
                    which of these tools it may call.
                  </Notice>
                </Show>
                <Checkbox
                  checked
                  disabled
                  label="Destructive tools need approval"
                  hint="Anything this server marks as destructive is held for an owner or admin instead of running. Change that per endpoint."
                  onChange={() => {}}
                />
                <div class="cluster">
                  <Pill onClick={finish} data-testid="mcp-wizard-done">
                    Done
                  </Pill>
                </div>
              </div>
            )}
          </Show>
        </Match>
      </SolidSwitch>
    </div>
  );
}
