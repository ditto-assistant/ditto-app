import { createMutation } from "@tanstack/solid-query";
import { Bot, KeyRound, Pause, Play, Plus, Trash2 } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  agentAccountAPI,
  type ChatAgent,
  chatAgentAPI,
  CONNECTION_DURATIONS,
  type ConnectionDuration,
  expiryLabel,
  queryKeys,
  SESSION_COOLDOWNS,
} from "@heyditto/api-client";
import {
  appendAPIBase,
  createQuery,
  formatDate,
  formatRelative,
  getDittoAppURL,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Notice,
  Pill,
  PillLink,
  SecretReveal,
  Segmented,
  Select,
  StatusChip,
  Switch,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { useAuthScopedQuery, useInvalidate } from "../hooks";

function QueryFallback(props: { error: () => unknown; rows?: number }) {
  return (
    <Show when={props.error()} fallback={<LoadingRows rows={props.rows} />}>
      <Notice tone="coral" title="Could not load this data">
        {errorMessage(props.error())}
      </Notice>
    </Show>
  );
}

/** Agent accounts: standalone Ditto identities that an agent harness claimed. */
export function AgentAccountsPanel() {
  const invalidate = useInvalidate();
  const agents = createQuery(() => ({
    queryKey: queryKeys.agentAccounts,
    queryFn: agentAccountAPI.list,
  }));
  const agentData = useAuthScopedQuery(agents);
  const act = createMutation(() => ({
    mutationFn: (input: { id: string; action: "pause" | "resume" | "revoke" }) =>
      input.action === "pause"
        ? agentAccountAPI.pause(input.id)
        : input.action === "resume"
          ? agentAccountAPI.resume(input.id)
          : agentAccountAPI.revoke(input.id),
    onSuccess: (_, input) => {
      toast.success(`Agent ${input.action}d`);
      void invalidate(queryKeys.agentAccounts);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const update = createMutation(() => ({
    mutationFn: (input: { id: string; readonly?: boolean; readScope?: "all" | "restricted" }) =>
      agentAccountAPI.update(input.id, { readonly: input.readonly, readScope: input.readScope }),
    onSuccess: () => void invalidate(queryKeys.agentAccounts),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <p class="muted small">
        Agent accounts are separate Ditto identities claimed by OpenClaw, Hermes or another harness.
        Pause one to stop it instantly, make it read-only, or restrict which threads it can read.
      </p>
      <Show when={agentData.isReady()} fallback={<QueryFallback error={agentData.error} />}>
        <Show
          when={(agentData.data()?.length ?? 0) > 0}
          fallback={
            <EmptyState
              icon={<Bot aria-hidden="true" />}
              title="No agent accounts"
              description="When an agent signs up and you claim it in the Ditto app, it shows up here for management."
            />
          }
        >
          <div class="rows">
            <KeyedFor each={agentData.data()} by={(agent) => agent.id}>
              {(agent) => (
                <div class="row">
                  <span class="avatar" classList={{ coral: agent().status === "active" }}>
                    <Bot aria-hidden="true" />
                  </span>
                  <span class="lead">
                    <strong class="cluster">
                      {agent().agentCaller || agent().agentUserID}
                      <StatusChip status={agent().status} />
                      <Show when={agent().readonly}>
                        <Chip>read-only</Chip>
                      </Show>
                      <Chip>
                        {agent().readScope === "restricted"
                          ? `${agent().threadGrantCount} threads`
                          : "all threads"}
                      </Chip>
                    </strong>
                    <small>
                      claimed {formatDate(agent().claimedAt)} · last used{" "}
                      {formatRelative(agent().lastUsedAt)}
                    </small>
                  </span>
                  <span class="trail">
                    <Show when={agent().status !== "revoked"}>
                      <Switch
                        checked={agent().readonly}
                        label="Read-only"
                        disabled={update.isPending}
                        onChange={(on) => update.mutate({ id: agent().id, readonly: on })}
                      />
                      <Select
                        aria-label={`Read scope for ${agent().agentCaller || agent().agentUserID}`}
                        value={agent().readScope}
                        disabled={update.isPending}
                        onChange={(event) =>
                          update.mutate({
                            id: agent().id,
                            readScope: event.currentTarget.value as "all" | "restricted",
                          })
                        }
                        options={[
                          { value: "all", label: "Reads all threads" },
                          { value: "restricted", label: "Restricted threads" },
                        ]}
                        style={{
                          "min-height": "36px",
                          padding: "6px 30px 6px 10px",
                          width: "auto",
                        }}
                      />
                      <IconButton
                        label={agent().status === "paused" ? "Resume" : "Pause"}
                        size="sm"
                        disabled={act.isPending}
                        onClick={() =>
                          act.mutate({
                            id: agent().id,
                            action: agent().status === "paused" ? "resume" : "pause",
                          })
                        }
                      >
                        <Show
                          when={agent().status === "paused"}
                          fallback={<Pause aria-hidden="true" />}
                        >
                          <Play aria-hidden="true" />
                        </Show>
                      </IconButton>
                      <IconButton
                        label="Revoke agent"
                        size="sm"
                        danger
                        onClick={() =>
                          confirm({
                            title: "Revoke this agent?",
                            danger: true,
                            confirmLabel: "Revoke",
                            body: <p>The agent loses access permanently and cannot be resumed.</p>,
                            onConfirm: () => act.mutateAsync({ id: agent().id, action: "revoke" }),
                          })
                        }
                      >
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    </Show>
                  </span>
                </div>
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/** Chat agents (first-class agents owning threads) and the credentials that write into them. */
export function ChatAgentsPanel() {
  const invalidate = useInvalidate();
  const agents = createQuery(() => ({
    queryKey: queryKeys.chatAgents,
    queryFn: () => chatAgentAPI.list(),
  }));
  const agentData = useAuthScopedQuery(agents);
  const [name, setName] = createSignal("");
  const [open, setOpen] = createSignal("");
  const create = createMutation(() => ({
    mutationFn: () => chatAgentAPI.create({ name: name().trim() }),
    onSuccess: (agent) => {
      toast.success(`Agent ${agent.name} created`);
      setName("");
      setOpen(agent.id);
      void invalidate(queryKeys.chatAgents);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const update = createMutation(() => ({
    mutationFn: (input: { id: string; status?: string; pinned?: boolean; name?: string }) =>
      chatAgentAPI.update(input.id, input),
    onSuccess: () => void invalidate(queryKeys.chatAgents),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <p class="muted small">
        An agent owns threads: its main thread plus the sessions coding agents and MCP clients open.
        Attach a connection so a credential writes into that agent instead of your main thread.
      </p>
      <div class="inline-form">
        <Field label="New agent" class="grow">
          <Input
            value={name()}
            placeholder="Deploy bot"
            onInput={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => event.key === "Enter" && name().trim() && create.mutate()}
          />
        </Field>
        <Pill
          tone="dark"
          busy={create.isPending}
          disabled={name().trim().length < 2}
          onClick={() => create.mutate()}
          style={{ height: "44px" }}
        >
          <Plus aria-hidden="true" /> Create agent
        </Pill>
      </div>
      <Show when={agentData.isReady()} fallback={<QueryFallback error={agentData.error} />}>
        <Show
          when={(agentData.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">No agents yet beyond your main thread.</p>}
        >
          <div class="rows">
            <For each={(agentData.data() ?? []).map((agent) => agent.id)}>
              {(agentId) => {
                const agent = createMemo(() =>
                  (agentData.data() ?? []).find((row) => row.id === agentId),
                );
                return (
                  <Show when={agent()}>
                    {(current) => (
                      <>
                        <button
                          type="button"
                          class="row"
                          onClick={() => setOpen(open() === agentId ? "" : agentId)}
                          style={{
                            width: "100%",
                            "text-align": "left",
                            background: "none",
                            border: "0",
                            cursor: "pointer",
                          }}
                        >
                          <span class="avatar" classList={{ coral: current().kind === "main" }}>
                            <Bot aria-hidden="true" />
                          </span>
                          <span class="lead">
                            <strong class="cluster">
                              {current().name || "Untitled agent"}
                              <Chip>{current().kind}</Chip>
                              <StatusChip status={current().status} />
                            </strong>
                            <small>
                              {current().threadCount} threads · {current().connections.length}{" "}
                              connections · active {formatRelative(current().lastActivityAt)}
                            </small>
                          </span>
                          <span class="trail">
                            <span class="meta">{open() === agentId ? "hide" : "manage"}</span>
                          </span>
                        </button>
                        <Show when={open() === agentId}>
                          <div style={{ padding: "0 18px 18px" }}>
                            <AgentConnections
                              agent={current()}
                              onToggleStatus={() =>
                                update.mutate({
                                  id: current().id,
                                  status: current().status === "active" ? "paused" : "active",
                                })
                              }
                              onTogglePinned={() =>
                                update.mutate({ id: current().id, pinned: !current().pinned })
                              }
                            />
                          </div>
                        </Show>
                      </>
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function AgentConnections(props: {
  agent: ChatAgent;
  onToggleStatus: () => void;
  onTogglePinned: () => void;
}) {
  const invalidate = useInvalidate();
  const connections = createQuery(() => ({
    queryKey: queryKeys.chatAgentConnections(props.agent.id),
    queryFn: () => chatAgentAPI.connections(props.agent.id),
  }));
  const connectionData = useAuthScopedQuery(connections, () => props.agent.id);
  const [name, setName] = createSignal("");
  const [expiry, setExpiry] = createSignal<ConnectionDuration>("1mo");
  const [cooldown, setCooldown] = createSignal<number>(600);
  const [minted, setMinted] = createSignal("");
  const mint = createMutation(() => ({
    mutationFn: () =>
      chatAgentAPI.createConnection(props.agent.id, {
        kind: "mcp_api_key",
        name: name().trim() || "MCP key",
        sessionCooldownSeconds: cooldown(),
        mint: { name: name().trim() || "MCP key", expiresIn: expiry() },
      }),
    onSuccess: (connection) => {
      setMinted(connection.key ?? "");
      setName("");
      void invalidate(
        queryKeys.chatAgentConnections(props.agent.id),
        queryKeys.chatAgents,
        queryKeys.mcpKeys,
      );
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: (connectionId: string) =>
      chatAgentAPI.deleteConnection(props.agent.id, connectionId),
    onSuccess: () => {
      toast.success("Connection removed");
      void invalidate(
        queryKeys.chatAgentConnections(props.agent.id),
        queryKeys.chatAgents,
        queryKeys.mcpKeys,
      );
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <div class="cluster">
        <Show when={props.agent.kind !== "main"}>
          <Pill size="sm" tone="ghost" onClick={props.onToggleStatus}>
            {props.agent.status === "active" ? "Pause agent" : "Resume agent"}
          </Pill>
        </Show>
        <Pill size="sm" tone="ghost" onClick={props.onTogglePinned}>
          {props.agent.pinned ? "Unpin" : "Pin in sidebar"}
        </Pill>
        <span class="tiny muted mono">kg {props.agent.kgId || "main"}</span>
      </div>
      <Show when={minted()}>
        <SecretReveal
          secret={minted()}
          title="Connection key minted"
          note="Use it as the MCP Authorization bearer for this agent."
          onDismiss={() => setMinted("")}
        />
      </Show>
      <div class="inline-form">
        <Field label="New MCP connection" class="grow">
          <Input
            value={name()}
            placeholder="Claude Code · laptop"
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        <Field label="Expires" class="narrow">
          <Select
            value={expiry()}
            onChange={(event) => setExpiry(event.currentTarget.value as ConnectionDuration)}
            options={CONNECTION_DURATIONS.map((d) => ({ value: d, label: expiryLabel(d) }))}
          />
        </Field>
        <Field label="Session ends after" class="narrow">
          <Select
            value={String(cooldown())}
            onChange={(event) => setCooldown(Number(event.currentTarget.value))}
            options={SESSION_COOLDOWNS.map((s) => ({
              value: String(s),
              label: `${s / 60} min idle`,
            }))}
          />
        </Field>
        <Pill
          tone="dark"
          busy={mint.isPending}
          data-testid="mint-mcp-key"
          onClick={() => mint.mutate()}
          style={{ height: "44px" }}
        >
          <KeyRound aria-hidden="true" /> Mint key
        </Pill>
      </div>
      <Show
        when={connectionData.isReady()}
        fallback={<QueryFallback error={connectionData.error} rows={1} />}
      >
        <Show
          when={(connectionData.data()?.length ?? 0) > 0}
          fallback={<p class="tiny muted">No connections yet.</p>}
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Connection</th>
                  <th>Kind</th>
                  <th>Expires</th>
                  <th>Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <KeyedFor each={connectionData.data()} by={(connection) => connection.id}>
                  {(connection) => (
                    <tr>
                      <td>
                        <strong>{connection().name || "Unnamed"}</strong>
                        <div class="tiny muted mono">{connection().refId}</div>
                      </td>
                      <td class="tiny">{connection().kind.replace(/_/g, " ")}</td>
                      <td class="tiny muted">
                        {connection().expiresAt ? formatDate(connection().expiresAt) : "Never"}
                      </td>
                      <td class="tiny muted">{formatRelative(connection().lastUsedAt)}</td>
                      <td class="end">
                        <IconButton
                          label={`Remove ${connection().name}`}
                          size="sm"
                          danger
                          onClick={() =>
                            confirm({
                              title: "Remove this connection?",
                              danger: true,
                              confirmLabel: "Remove",
                              body: (
                                <p>
                                  The credential stops writing into this agent. Minted MCP keys are
                                  revoked.
                                </p>
                              ),
                              onConfirm: () => remove.mutateAsync(connection().id),
                            })
                          }
                        >
                          <Trash2 aria-hidden="true" />
                        </IconButton>
                      </td>
                    </tr>
                  )}
                </KeyedFor>
              </tbody>
            </table>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/**
 * Personal MCP keys have one home: the Ditto app, beside the MCP servers they
 * unlock (DITTO-2128). The console owns organization and endpoint keys, so it
 * links to the app here instead of offering a second editor for the same keys.
 */
export function MCPKeysLink(props: { mcpURL: string }) {
  const href = () => appendAPIBase(new URL("/connections/mcp", getDittoAppURL())).href;
  return (
    <div class="stack">
      <p class="muted small">
        MCP keys give Codex, Claude Code, Cursor and other MCP clients access to your memory at{" "}
        <code>{props.mcpURL}</code>. They are yours, not your organization's, so you create and
        revoke them in the Ditto app under Customize → MCP servers &amp; tools.
      </p>
      <div>
        <PillLink tone="dark" href={href()} target="_blank" rel="noopener noreferrer">
          Manage MCP keys in the Ditto app
        </PillLink>
      </div>
    </div>
  );
}

export function IntegrationsGuide(props: { mcpURL: string }) {
  const [tab, setTab] = createSignal<"claude" | "codex" | "cursor">("claude");
  const snippet = () => {
    switch (tab()) {
      case "codex":
        return `# ~/.codex/config.toml\n[mcp_servers.ditto]\nurl = "${props.mcpURL}"\nbearer_token_env_var = "DITTO_MCP_KEY"`;
      case "cursor":
        return `// .cursor/mcp.json\n{\n  "mcpServers": {\n    "ditto": {\n      "url": "${props.mcpURL}",\n      "headers": { "Authorization": "Bearer $DITTO_MCP_KEY" }\n    }\n  }\n}`;
      default:
        return `claude mcp add --transport http ditto ${props.mcpURL} \\\n  --header "Authorization: Bearer $DITTO_MCP_KEY"`;
    }
  };
  return (
    <div class="stack">
      <Segmented
        label="Client"
        value={tab()}
        onChange={setTab}
        options={[
          { value: "claude", label: "Claude Code" },
          { value: "codex", label: "Codex" },
          { value: "cursor", label: "Cursor" },
        ]}
      />
      <div class="code">
        <div class="code-head">
          <span>{tab()} · MCP</span>
        </div>
        <pre>
          <code>{snippet()}</code>
        </pre>
      </div>
    </div>
  );
}
