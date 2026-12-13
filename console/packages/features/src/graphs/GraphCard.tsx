import { createMutation } from "@tanstack/solid-query";
import {
  Archive,
  ArrowRightLeft,
  Database,
  KeyRound,
  Pencil,
  Rocket,
  Share2,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from "lucide-solid";
import { createEffect, createMemo, createSignal, For, Show, on, untrack } from "solid-js";
import {
  type Company,
  graphAPI,
  type GraphKey,
  type GraphShare,
  type MintedGraphKey,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatDate,
  truncateMiddle,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  CopyButton,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Pill,
  RoleChip,
  SecretReveal,
  Segmented,
  Select,
  TextLink,
  toast,
} from "@heyditto/console-ui";
import { useInvalidate, useMCPTools } from "../hooks";
import { useOrgDirectory } from "../people/directory";
import { externalWarning, PersonPicker, type PickedPerson } from "../people/PersonPicker";
import { GraphKeyThreadEditor } from "./GraphKeyThreadEditor";
import { ToolPicker } from "./ToolPicker";

export type GraphSummary = {
  appID: string;
  name: string;
  slug?: string;
  kind: string;
  /** Owning app or Space; empty/undefined for a top-level Space. */
  parentAppID?: string;
  parentName?: string;
  /** Backend-computed slug path (`ditto/translation`) on company lists. */
  path?: string;
  isMain?: boolean;
  archived?: boolean;
  /** The caller's effective role on this space (owner/admin/editor/viewer). */
  role?: string;
  kgID?: string;
};

export type GraphPanel = "keys" | "access" | "transfer" | "settings";
type Panel = GraphPanel | null;

/**
 * One Space (knowledge graph) with everything an owner does to it: scoped
 * keys, access grants, ownership transfer, promotion to an app, renaming,
 * archiving and deletion. Shared by the Admin console (company Spaces) and the
 * Developer console (personal spaces).
 */
export function GraphCard(props: {
  graph: GraphSummary;
  /** Organizations the caller manages — used for transfers and promotion targets. */
  companies: Company[];
  canManage: boolean;
  allowPromote?: boolean;
  onChanged?: () => void;
  /** Query keys to invalidate after mutations, in addition to the graph's own. */
  refreshKeys?: ReadonlyArray<readonly unknown[]>;
  initiallyOpen?: Panel;
}) {
  const invalidate = useInvalidate();
  const [panel, setPanel] = createSignal<Panel>(props.initiallyOpen ?? null);
  const refresh = () => {
    void invalidate(queryKeys.graphs, ...(props.refreshKeys ?? []));
    props.onChanged?.();
  };
  const toggle = (next: Exclude<Panel, null>) => setPanel(panel() === next ? null : next);

  return (
    <article class="panel">
      <header class="panel-head">
        <div class="cluster" style={{ "min-width": "0", flex: "1" }}>
          <span class="avatar" classList={{ coral: props.graph.kind === "app" }}>
            <Database aria-hidden="true" />
          </span>
          <div class="stack-sm" style={{ "min-width": "0", gap: "2px" }}>
            <div class="cluster">
              <h3 class="truncate">{props.graph.name || props.graph.appID}</h3>
              <Show when={props.graph.kind === "app"}>
                <Chip tone="coral">App</Chip>
              </Show>
              <Show when={props.graph.isMain}>
                <Chip tone="ink">Main</Chip>
              </Show>
              <Show when={props.graph.archived}>
                <Chip tone="amber">Archived</Chip>
              </Show>
              <Show when={props.graph.role}>
                <RoleChip role={props.graph.role ?? ""} />
              </Show>
            </div>
            <span class="tiny muted mono truncate">
              {props.graph.slug ? `@${props.graph.slug} · ` : ""}
              {props.graph.appID}
              {props.graph.parentName ? ` · in ${props.graph.parentName}` : ""}
            </span>
          </div>
        </div>
        <div class="cluster">
          <Pill
            size="sm"
            tone={panel() === "keys" ? "dark" : "paper"}
            onClick={() => toggle("keys")}
          >
            <KeyRound aria-hidden="true" /> Keys
          </Pill>
          <Pill
            size="sm"
            tone={panel() === "access" ? "dark" : "paper"}
            onClick={() => toggle("access")}
            disabled={!props.canManage}
          >
            <Share2 aria-hidden="true" /> Access
          </Pill>
          <Show when={props.canManage}>
            <Pill
              size="sm"
              tone={panel() === "transfer" ? "dark" : "paper"}
              onClick={() => toggle("transfer")}
            >
              <ArrowRightLeft aria-hidden="true" /> Move
            </Pill>
            <Pill
              size="sm"
              tone={panel() === "settings" ? "dark" : "paper"}
              onClick={() => toggle("settings")}
            >
              <Pencil aria-hidden="true" /> Settings
            </Pill>
          </Show>
        </div>
      </header>
      <Show when={panel()}>
        {(open) => (
          <div class="panel-body">
            <GraphPanelBody
              graph={props.graph}
              panel={open()}
              companies={props.companies}
              canManage={props.canManage}
              allowPromote={props.allowPromote}
              onChanged={refresh}
            />
          </div>
        )}
      </Show>
    </article>
  );
}

/**
 * The body of one Space management panel — keys, access, move or settings
 * (with archive/delete). Rendered by `GraphCard` and by the compact hierarchy rows.
 */
export function GraphPanelBody(props: {
  graph: GraphSummary;
  panel: GraphPanel;
  companies: Company[];
  canManage: boolean;
  allowPromote?: boolean;
  onChanged: () => void;
  /** Called after the space is deleted (e.g. to leave its detail page). */
  onDeleted?: () => void;
  /** Organization in context: scopes the people picker and the External marking. */
  companyId?: string;
  companyName?: string;
}) {
  const isViewer = () => props.graph.role === "viewer";
  return (
    <>
      <Show when={props.panel === "keys"}>
        <GraphKeysPanel
          appId={props.graph.appID}
          readOnly={isViewer()}
          canManage={props.canManage}
        />
      </Show>
      <Show when={props.panel === "access"}>
        <GraphAccessPanel
          appId={props.graph.appID}
          companies={props.companies}
          companyId={props.companyId}
          companyName={props.companyName}
        />
      </Show>
      <Show when={props.panel === "transfer"}>
        <GraphTransferPanel
          graph={props.graph}
          companies={props.companies}
          allowPromote={props.allowPromote}
          onChanged={props.onChanged}
          companyId={props.companyId}
          companyName={props.companyName}
        />
      </Show>
      <Show when={props.panel === "settings"}>
        <GraphSettingsPanel graph={props.graph} onChanged={props.onChanged} />
        <GraphDangerZone
          graph={props.graph}
          onChanged={props.onChanged}
          onDeleted={props.onDeleted}
          framed
        />
      </Show>
    </>
  );
}

/** Archive/unarchive and permanent deletion of one Space. */
export function GraphDangerZone(props: {
  graph: GraphSummary;
  onChanged: () => void;
  onDeleted?: () => void;
  /** Draw the hairline that separates it from a settings form above. */
  framed?: boolean;
}) {
  const archive = createMutation(() => ({
    mutationFn: () => graphAPI.update(props.graph.appID, { archived: !props.graph.archived }),
    onSuccess: () => {
      toast.success(props.graph.archived ? "Space unarchived" : "Space archived");
      props.onChanged();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: () => graphAPI.remove(props.graph.appID),
    onSuccess: () => {
      toast.success("Space deleted");
      props.onChanged();
      props.onDeleted?.();
    },
  }));
  return (
    <div
      class="between danger-zone"
      style={
        props.framed
          ? { "padding-top": "8px", "border-top": "1px solid var(--line-soft)" }
          : undefined
      }
    >
      <Pill size="sm" tone="ghost" busy={archive.isPending} onClick={() => archive.mutate()}>
        <Archive aria-hidden="true" /> {props.graph.archived ? "Unarchive" : "Archive"}
      </Pill>
      <Pill
        size="sm"
        tone="danger"
        onClick={() =>
          confirm({
            title: `Delete ${props.graph.name || props.graph.appID}?`,
            danger: true,
            confirmLabel: "Delete Space",
            typeToConfirm: props.graph.slug || props.graph.appID,
            body: (
              <p>
                This permanently deletes the space <code>{props.graph.appID}</code>, all of its
                memories and every key scoped to it. Other spaces and your main memory are
                unaffected. This cannot be undone.
              </p>
            ),
            onConfirm: () => remove.mutateAsync(),
          })
        }
      >
        <Trash2 aria-hidden="true" /> Delete
      </Pill>
    </div>
  );
}

function GraphKeysPanel(props: { appId: string; readOnly: boolean; canManage: boolean }) {
  const invalidate = useInvalidate();
  const tools = useMCPTools();
  const settledTools = createRetainedQuery({ query: tools, scope: () => "mcp-tools" });
  const keys = createQuery(() => ({
    queryKey: queryKeys.graphKeys(props.appId),
    queryFn: () => graphAPI.keys(props.appId),
  }));
  const settledKeys = createRetainedQuery({ query: keys, scope: () => props.appId });
  const [name, setName] = createSignal("");
  const [selectedTools, setSelectedTools] = createSignal<string[]>([]);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [minted, setMinted] = createSignal<MintedGraphKey | null>(null);
  const [editing, setEditing] = createSignal<GraphKey | null>(null);
  const [editingTools, setEditingTools] = createSignal<string[]>([]);
  const [threadsFor, setThreadsFor] = createSignal<number | null>(null);
  createEffect(
    on(
      () => props.appId,
      () => {
        setName("");
        setSelectedTools([]);
        setPickerOpen(false);
        setMinted(null);
        setEditing(null);
        setEditingTools([]);
        setThreadsFor(null);
      },
      { defer: true },
    ),
  );

  const mint = createMutation(() => ({
    mutationFn: async () => {
      const appId = props.appId;
      const key = await graphAPI.mintKey(appId, {
        name: name().trim() || undefined,
        tools: selectedTools(),
      });
      return { appId, key };
    },
    onSuccess: ({ appId, key }) => {
      void invalidate(queryKeys.graphKeys(appId));
      if (appId !== props.appId) return;
      setMinted(key);
      setName("");
      setSelectedTools([]);
      setPickerOpen(false);
      void invalidate(queryKeys.graphKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (keyId: number) => graphAPI.revokeKey(props.appId, keyId),
    onSuccess: () => {
      toast.success("Key revoked");
      void invalidate(queryKeys.graphKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const saveTools = createMutation(() => ({
    mutationFn: (input: { keyId: number; tools: string[] }) =>
      graphAPI.updateKeyTools(input.keyId, input.tools),
    onSuccess: () => {
      toast.success("Tool access saved");
      setEditing(null);
      void invalidate(queryKeys.graphKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  return (
    <div class="stack">
      <p class="muted small">
        A graph key is a CI/agent MCP key locked to this one Space. It can never reach your main
        memory.
        {props.readOnly
          ? " Keys you mint here are read-only because you have the viewer role."
          : ""}
      </p>
      <Show when={minted()}>
        {(key) => (
          <SecretReveal
            secret={key().apiKey}
            title={`Key “${key().name || "Unnamed"}” minted`}
            note="Store it in your CI secret manager; it is shown only once."
            onDismiss={() => setMinted(null)}
          />
        )}
      </Show>
      <div class="inline-form">
        <Field label="Key name" class="grow">
          <Input
            value={name()}
            placeholder="GitHub Actions · deploy"
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        <Pill
          size="sm"
          tone="ghost"
          onClick={() => setPickerOpen(!pickerOpen())}
          style={{ height: "44px" }}
        >
          Tools · {selectedTools().length === 0 ? "all" : selectedTools().length}
        </Pill>
        <Pill
          tone="dark"
          busy={mint.isPending}
          onClick={() => mint.mutate()}
          style={{ height: "44px" }}
        >
          <KeyRound aria-hidden="true" /> Generate key
        </Pill>
      </div>
      <Show when={pickerOpen()}>
        <div class="panel soft">
          <div class="panel-body">
            <Show when={settledTools.data()} fallback={<LoadingRows rows={2} />}>
              {(list) => (
                <ToolPicker
                  tools={list()}
                  selected={selectedTools()}
                  onChange={setSelectedTools}
                  emptyMeansAll
                />
              )}
            </Show>
          </div>
        </div>
      </Show>
      <Show when={settledKeys.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={(settledKeys.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">No keys yet.</p>}
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Tools</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <For each={settledKeys.data()?.map((key) => key.keyID)}>
                  {(keyID) => {
                    const key = () => settledKeys.data()!.find((row) => row.keyID === keyID)!;
                    return (
                      <>
                        <tr>
                          <td>
                            <strong>{key().name || "Unnamed key"}</strong>
                            <div class="tiny muted mono">#{key().keyID}</div>
                          </td>
                          <td class="tiny muted">
                            {(key().tools?.length ?? 0) > 0
                              ? `${key().tools?.length} tools`
                              : "All tools"}
                          </td>
                          <td class="tiny muted">{formatDate(key().createdAt)}</td>
                          <td class="end">
                            <div class="actions">
                              <Show when={props.canManage}>
                                <TextLink
                                  onClick={() => {
                                    setEditing(editing()?.keyID === key().keyID ? null : key());
                                    setEditingTools(key().tools ?? []);
                                    setThreadsFor(null);
                                  }}
                                >
                                  Tools
                                </TextLink>
                                <TextLink
                                  onClick={() => {
                                    setThreadsFor(
                                      threadsFor() === key().keyID ? null : key().keyID,
                                    );
                                    setEditing(null);
                                  }}
                                >
                                  Threads
                                </TextLink>
                              </Show>
                              <IconButton
                                label={`Revoke ${key().name || `key ${key().keyID}`}`}
                                size="sm"
                                danger
                                onClick={() =>
                                  confirm({
                                    title: "Revoke this key?",
                                    danger: true,
                                    confirmLabel: "Revoke",
                                    body: (
                                      <p>Agents and CI jobs using it lose access immediately.</p>
                                    ),
                                    onConfirm: () => revoke.mutateAsync(key().keyID),
                                  })
                                }
                              >
                                <Trash2 aria-hidden="true" />
                              </IconButton>
                            </div>
                          </td>
                        </tr>
                        <Show when={editing()?.keyID === key().keyID}>
                          <tr>
                            <td colSpan={4}>
                              <div class="stack">
                                <Show
                                  when={settledTools.data()}
                                  fallback={<LoadingRows rows={2} />}
                                >
                                  {(list) => (
                                    <ToolPicker
                                      tools={list()}
                                      selected={editingTools()}
                                      onChange={setEditingTools}
                                      emptyMeansAll
                                    />
                                  )}
                                </Show>
                                <div class="form-foot">
                                  <TextLink onClick={() => setEditing(null)}>Cancel</TextLink>
                                  <Pill
                                    size="sm"
                                    tone="dark"
                                    busy={saveTools.isPending}
                                    onClick={() =>
                                      saveTools.mutate({
                                        keyId: key().keyID,
                                        tools: editingTools(),
                                      })
                                    }
                                  >
                                    Save tools
                                  </Pill>
                                </div>
                              </div>
                            </td>
                          </tr>
                        </Show>
                        <Show when={threadsFor() === key().keyID}>
                          <tr>
                            <td colSpan={4}>
                              <GraphKeyThreadEditor
                                appId={props.appId}
                                keyId={key().keyID}
                                onDone={() => setThreadsFor(null)}
                              />
                            </td>
                          </tr>
                        </Show>
                      </>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </Show>
    </div>
  );
}

const SHARE_ROLES = [
  { value: "viewer", label: "Viewer · read" },
  { value: "editor", label: "Editor · read & write" },
  { value: "admin", label: "Admin · manage" },
];

function subjectLabel(share: GraphShare) {
  if (share.subjectType === "company")
    return share.subjectName || share.subjectUsername
      ? `${share.subjectName || ""} @${share.subjectUsername}`.trim()
      : `Organization ${truncateMiddle(share.subjectId, 18)}`;
  if (share.subjectType === "agent")
    return share.subjectName || `Agent ${truncateMiddle(share.subjectId, 18)}`;
  return (
    share.subjectName ||
    share.subjectEmail ||
    (share.subjectUsername ? `@${share.subjectUsername}` : truncateMiddle(share.subjectId, 18))
  );
}

/** Who can reach a space (resource_acl grants): people, organizations, agents. */
export function GraphAccessPanel(props: {
  appId: string;
  companies: Company[];
  /** Organization in context: scopes the people picker and marks outside accounts External. */
  companyId?: string;
  companyName?: string;
}) {
  const invalidate = useInvalidate();
  const shares = createQuery(() => ({
    queryKey: queryKeys.graphShares(props.appId),
    queryFn: () => graphAPI.shares(props.appId),
  }));
  const settledShares = createRetainedQuery({ query: shares, scope: () => props.appId });
  const directory = useOrgDirectory(() => props.companyId ?? "");
  const [subjectKind, setSubjectKind] = createSignal<"user" | "company">("user");
  const [target, setTarget] = createSignal("");
  const [picked, setPicked] = createSignal<PickedPerson | null>(null);
  const [companyId, setCompanyId] = createSignal(props.companies[0]?.id ?? "");
  const [role, setRole] = createSignal("viewer");
  // A directory refresh can replace the company object without changing the grant target.
  const grantScope = createMemo(() => JSON.stringify([props.appId, props.companyId]));
  createEffect(
    on(
      grantScope,
      () => {
        setTarget("");
        setPicked(null);
        setSubjectKind("user");
        setRole("viewer");
        setCompanyId(props.companies[0]?.id ?? "");
      },
      { defer: true },
    ),
  );
  const share = createMutation(() => ({
    mutationFn: () => {
      if (subjectKind() === "company")
        return graphAPI.share(props.appId, { companyId: companyId(), role: role() });
      const chosen = picked();
      if (chosen) return graphAPI.share(props.appId, { userUid: chosen.uid, role: role() });
      const value = target().trim();
      const input =
        value.includes("@") && !value.startsWith("@")
          ? { userEmail: value }
          : { userUsername: value.replace(/^@/, "") };
      return graphAPI.share(props.appId, { ...input, role: role() });
    },
    onSuccess: () => {
      toast.success("Access granted");
      setTarget("");
      setPicked(null);
      void invalidate(queryKeys.graphShares(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (shareId: string) => graphAPI.revokeShare(props.appId, shareId),
    onSuccess: () => {
      toast.success("Access revoked");
      void invalidate(queryKeys.graphShares(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <p class="muted small">
        Grants follow the same ranking everywhere in Ditto: viewer reads, editor reads and writes,
        admin manages. An organization grant covers every active member.
      </p>
      <div class="inline-form">
        <Segmented
          label="Grant to"
          value={subjectKind()}
          onChange={setSubjectKind}
          options={[
            { value: "user", label: "Person" },
            { value: "company", label: "Organization" },
          ]}
        />
        <Show
          when={subjectKind() === "user"}
          fallback={
            <Field label="Organization" class="grow">
              <Select
                value={companyId()}
                onChange={(event) => setCompanyId(event.currentTarget.value)}
                options={props.companies.map((c) => ({
                  value: c.id,
                  label: `${c.name || c.slug} (@${c.slug})`,
                }))}
                placeholder={props.companies.length === 0 ? "No organizations" : undefined}
              />
            </Field>
          }
        >
          <Field label="Email or @handle" class="grow">
            <PersonPicker
              label="Email or @handle"
              value={target()}
              onInput={setTarget}
              onPick={setPicked}
              companyId={props.companyId}
              companyName={props.companyName}
              placeholder="pat@acme.com or @pat"
              excludeUids={(settledShares.data() ?? [])
                .filter((g) => g.subjectType === "user")
                .map((g) => g.subjectId)}
            />
          </Field>
        </Show>
        <Field label="Role" class="narrow">
          <Select
            value={role()}
            onChange={(event) => setRole(event.currentTarget.value)}
            options={SHARE_ROLES}
          />
        </Field>
        <Pill
          tone="dark"
          busy={share.isPending}
          disabled={subjectKind() === "user" ? target().trim().length < 2 : !companyId()}
          onClick={() => share.mutate()}
          style={{ height: "44px" }}
        >
          <Users aria-hidden="true" /> Grant
        </Pill>
      </div>
      <Show when={subjectKind() === "user" && externalWarning(picked(), props.companyName)}>
        {(warning) => (
          <div class="notice amber" role="status">
            <TriangleAlert aria-hidden="true" />
            <div class="body">
              <strong>External account.</strong> {warning()}
            </div>
          </div>
        )}
      </Show>
      <Show when={settledShares.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={(settledShares.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">Only the owner can reach this space so far.</p>}
        >
          <div class="rows">
            <For each={settledShares.data()}>
              {(grant) => (
                <div class="row compact">
                  <span class="avatar paper">
                    {grant.subjectType === "company"
                      ? "ORG"
                      : grant.subjectType === "agent"
                        ? "AI"
                        : "@"}
                  </span>
                  <span class="lead">
                    <strong>{subjectLabel(grant)}</strong>
                    <small>
                      {grant.subjectType}
                      {grant.subjectEmail && grant.subjectType === "user"
                        ? ` · ${grant.subjectEmail}`
                        : ""}
                    </small>
                  </span>
                  <span class="trail">
                    <Show
                      when={
                        props.companyId &&
                        grant.subjectType === "user" &&
                        directory.source() !== "none" &&
                        !directory.insiders().has(grant.subjectId)
                      }
                    >
                      <Chip
                        tone="amber"
                        title={`Outside ${props.companyName || "this organization"}`}
                      >
                        External
                      </Chip>
                    </Show>
                    <RoleChip role={grant.role} />
                    <Show when={grant.role !== "owner"}>
                      <IconButton
                        label={`Revoke access for ${subjectLabel(grant)}`}
                        size="sm"
                        danger
                        onClick={() =>
                          confirm({
                            title: "Revoke access?",
                            danger: true,
                            confirmLabel: "Revoke",
                            body: (
                              <p>
                                <strong>{subjectLabel(grant)}</strong> loses {grant.role} access to
                                this space.
                              </p>
                            ),
                            onConfirm: () => revoke.mutateAsync(grant.id),
                          })
                        }
                      >
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function GraphTransferPanel(props: {
  graph: GraphSummary;
  companies: Company[];
  allowPromote?: boolean;
  onChanged: () => void;
  companyId?: string;
  companyName?: string;
}) {
  const invalidate = useInvalidate();
  const pending = createQuery(() => ({
    queryKey: queryKeys.graphTransfer(props.graph.appID),
    queryFn: () => graphAPI.pendingTransfer(props.graph.appID),
  }));
  const settledTransfer = createRetainedQuery({ query: pending, scope: () => props.graph.appID });
  const [mode, setMode] = createSignal<"account" | "company" | "promote">("account");
  const [target, setTarget] = createSignal("");
  const [picked, setPicked] = createSignal<PickedPerson | null>(null);
  const [companyValue, setCompanyValue] = createSignal(props.companies[0]?.id ?? "");
  const [companySlug, setCompanySlug] = createSignal("");
  createEffect(
    on(
      () => props.graph.appID,
      () => {
        setMode("account");
        setTarget("");
        setPicked(null);
        setCompanySlug("");
        setCompanyValue(props.companies[0]?.id ?? "");
      },
      { defer: true },
    ),
  );
  const manageable = createMemo(() =>
    props.companies.filter(
      (c) => c.role === "owner" || c.role === "admin" || c.kind === "personal",
    ),
  );
  const transfer = createMutation(() => ({
    mutationFn: () => {
      if (mode() === "company") {
        return companyValue() === "__other__"
          ? graphAPI.createTransfer(props.graph.appID, {
              targetCompanySlug: companySlug().replace(/^@/, "").trim(),
            })
          : graphAPI.createTransfer(props.graph.appID, { targetCompanyId: companyValue() });
      }
      const chosen = picked();
      return graphAPI.createTransfer(props.graph.appID, {
        target: chosen ? (chosen.handle ? `@${chosen.handle}` : chosen.email) : target().trim(),
      });
    },
    onSuccess: (result) => {
      toast.success(
        result.targetType === "company"
          ? `Transfer offered to ${result.companyName || "the organization"}; a manager accepts it in Admin › Inbox`
          : `Transfer offered to ${result.targetUsername || target()}; they accept it in their Ditto`,
      );
      setTarget("");
      setPicked(null);
      void invalidate(queryKeys.graphTransfer(props.graph.appID));
      props.onChanged();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const cancel = createMutation(() => ({
    mutationFn: () => graphAPI.cancelTransfer(props.graph.appID),
    onSuccess: () => {
      toast.success("Pending transfer cancelled");
      void invalidate(queryKeys.graphTransfer(props.graph.appID));
      props.onChanged();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const pendingLabel = () => {
    const t = settledTransfer.data();
    if (!t) return "";
    if (t.targetType === "company")
      return t.companyName || (t.companySlug ? `@${t.companySlug}` : "an organization");
    return t.targetUsername ? `@${t.targetUsername}` : t.targetEmail || "another account";
  };
  const promote = createMutation(() => ({
    mutationFn: () => graphAPI.promoteToApp(props.graph.appID, companyValue()),
    onSuccess: () => {
      toast.success("This Space is now an app");
      props.onChanged();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const options = () => [
    ...manageable().map((c) => ({ value: c.id, label: `${c.name || c.slug} (@${c.slug})` })),
    ...(mode() === "company"
      ? [{ value: "__other__", label: "Another organization by @handle…" }]
      : []),
  ];
  return (
    <div class="stack">
      <Show when={settledTransfer.data()}>
        {(t) => (
          <div class="rows" data-testid="pending-transfer">
            <div class="row compact">
              <span class="avatar paper">
                <ArrowRightLeft aria-hidden="true" />
              </span>
              <span class="lead">
                <strong>Pending transfer to {pendingLabel()}</strong>
                <small>
                  Offered {formatDate(t().createdAt)} · expires {formatDate(t().expiresAt)}
                  {t().targetType === "company"
                    ? " · a manager accepts it in Admin › Inbox"
                    : t().targetEmail
                      ? ` · ${t().targetEmail}`
                      : ""}
                </small>
              </span>
              <span class="trail">
                <Chip tone="amber">Pending</Chip>
                <Pill
                  size="sm"
                  tone="paper"
                  busy={cancel.isPending}
                  onClick={() =>
                    confirm({
                      title: "Cancel the pending transfer?",
                      confirmLabel: "Cancel transfer",
                      body: (
                        <p>
                          <strong>{pendingLabel()}</strong> will no longer be able to accept{" "}
                          <strong>{props.graph.name || props.graph.appID}</strong>. Nothing has
                          moved yet.
                        </p>
                      ),
                      onConfirm: () => cancel.mutateAsync(),
                    })
                  }
                >
                  <X aria-hidden="true" /> Cancel transfer
                </Pill>
              </span>
            </div>
          </div>
        )}
      </Show>
      <Show when={settledTransfer.data()}>
        <p class="muted small">Offering to someone else replaces the pending transfer.</p>
      </Show>
      <Segmented
        label="Move"
        value={mode()}
        onChange={setMode}
        options={[
          { value: "account", label: "To a person" },
          { value: "company", label: "To an organization" },
          ...(props.allowPromote && props.graph.kind !== "app"
            ? [{ value: "promote" as const, label: "Make it an app" }]
            : []),
        ]}
      />
      <Show when={mode() === "account"}>
        <p class="muted small">
          Offer ownership to another Ditto account. Nothing moves until they accept; you can cancel
          before then.
        </p>
        <div class="inline-form">
          <Field label="Recipient @handle or email" class="grow">
            <PersonPicker
              label="Recipient @handle or email"
              value={target()}
              onInput={setTarget}
              onPick={setPicked}
              companyId={props.companyId}
              companyName={props.companyName}
              placeholder="@pat or pat@acme.com"
            />
          </Field>
          <Pill
            tone="dark"
            busy={transfer.isPending}
            disabled={target().trim().length < 2}
            onClick={() => transfer.mutate()}
            style={{ height: "44px" }}
          >
            <ArrowRightLeft aria-hidden="true" /> Offer transfer
          </Pill>
        </div>
        <Show when={externalWarning(picked(), props.companyName, "would own")}>
          {(warning) => (
            <div class="notice amber" role="status">
              <TriangleAlert aria-hidden="true" />
              <div class="body">
                <strong>External account.</strong> {warning()}
              </div>
            </div>
          )}
        </Show>
      </Show>
      <Show when={mode() === "company"}>
        <p class="muted small">
          Moving a space into an organization is a light ownership swap: memories stay in place and
          members inherit access through their roles. A manager of the target organization accepts
          the transfer.
        </p>
        <div class="inline-form">
          <Field label="Organization" class="grow">
            <Select
              value={companyValue()}
              onChange={(event) => setCompanyValue(event.currentTarget.value)}
              options={options()}
            />
          </Field>
          <Show when={companyValue() === "__other__"}>
            <Field label="@handle" class="narrow">
              <Input
                mono
                value={companySlug()}
                placeholder="acme"
                onInput={(event) => setCompanySlug(event.currentTarget.value)}
              />
            </Field>
          </Show>
          <Pill
            tone="dark"
            busy={transfer.isPending}
            disabled={
              !companyValue() || (companyValue() === "__other__" && companySlug().trim().length < 2)
            }
            onClick={() => transfer.mutate()}
            style={{ height: "44px" }}
          >
            <ArrowRightLeft aria-hidden="true" /> Offer transfer
          </Pill>
        </div>
      </Show>
      <Show when={mode() === "promote"}>
        <p class="muted small">
          Promotion turns this space into a full developer app under an organization you manage. The
          ID and memories never change; the app gains publishing, admin keys, OAuth and tester
          invites.
        </p>
        <div class="inline-form">
          <Field label="Owning organization" class="grow">
            <Select
              value={companyValue()}
              onChange={(event) => setCompanyValue(event.currentTarget.value)}
              options={options()}
            />
          </Field>
          <Pill
            tone="coral"
            busy={promote.isPending}
            disabled={!companyValue() || companyValue() === "__other__"}
            onClick={() => promote.mutate()}
            style={{ height: "44px" }}
          >
            <Rocket aria-hidden="true" /> Make it an app
          </Pill>
        </div>
      </Show>
    </div>
  );
}

/** Rename a space and its handle; shows the knowledge-graph id. */
export function GraphSettingsPanel(props: { graph: GraphSummary; onChanged: () => void }) {
  const [name, setName] = createSignal(props.graph.name);
  const [slug, setSlug] = createSignal(props.graph.slug ?? "");
  let previous = { id: props.graph.appID, name: props.graph.name, slug: props.graph.slug ?? "" };
  createEffect(() => {
    const next = { id: props.graph.appID, name: props.graph.name, slug: props.graph.slug ?? "" };
    untrack(() => {
      if (next.id !== previous.id || name() === previous.name) setName(next.name);
      if (next.id !== previous.id || slug() === previous.slug) setSlug(next.slug);
    });
    previous = next;
  });
  const rename = createMutation(() => ({
    mutationFn: async () => {
      const graph = props.graph;
      const appID = graph.appID;
      const nextName = name().trim(),
        nextSlug = slug().trim();
      const changeName = nextName && nextName !== graph.name;
      const changeSlug = nextSlug && nextSlug !== (graph.slug ?? "");
      if (changeName) await graphAPI.update(appID, { name: nextName });
      if (changeSlug) await graphAPI.renameSlug(appID, nextSlug.replace(/^@/, ""));
    },
    onSuccess: () => {
      toast.success("Saved");
      props.onChanged();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <div class="grid-2">
        <Field label="Name">
          <Input value={name()} onInput={(event) => setName(event.currentTarget.value)} />
        </Field>
        <Field label="Handle" hint="Used in share links and as the model bank name.">
          <Input
            mono
            value={slug()}
            placeholder="my-space"
            onInput={(event) => setSlug(event.currentTarget.value)}
          />
        </Field>
      </div>
      <div class="form-foot">
        <Pill size="sm" tone="dark" busy={rename.isPending} onClick={() => rename.mutate()}>
          Save
        </Pill>
      </div>
      <Show when={props.graph.kgID}>
        <div class="kv-row">
          <span class="k">Knowledge graph id</span>
          <span class="cluster mono tiny">
            {props.graph.kgID} <CopyButton value={props.graph.kgID ?? ""} label="kg id" size="sm" />
          </span>
        </div>
      </Show>
    </div>
  );
}
