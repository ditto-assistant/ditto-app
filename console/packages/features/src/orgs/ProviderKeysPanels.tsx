import { createMutation } from "@tanstack/solid-query";
import { KeyRound, Plus, Share2, Trash2 } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  type Company,
  type CompanyProviderKey,
  companyInferenceAPI,
  isManager,
  personalKeysAPI,
  type ProviderCatalogEntry,
  providerCatalogAPI,
  providerLabel,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatDate,
  formatRelative,
  useAuth,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  Dialog,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Notice,
  Pill,
  Select,
  Switch,
  TextLink,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

export function useProviderCatalog() {
  return createQuery(() => ({
    queryKey: queryKeys.providerCatalog,
    queryFn: providerCatalogAPI.list,
    staleTime: 5 * 60_000,
  }));
}

/** Fields the catalog asks for besides the key itself (Cloudflare account/gateway id, a base URL …). */
function paramFields(entry: ProviderCatalogEntry | undefined) {
  const schema = entry?.paramSchema as
    | { properties?: Record<string, { title?: string; description?: string }>; required?: string[] }
    | undefined;
  const props = schema?.properties ?? {};
  return Object.entries(props).map(([name, def]) => ({
    name,
    label: def.title ?? name.replace(/_/g, " "),
    hint: def.description ?? "",
    required: (schema?.required ?? []).includes(name),
  }));
}

/** Dialog to add a provider key: picks a provider from the catalog, asks for its params. */
export function AddProviderKeyDialog(props: {
  open: boolean;
  scope: string;
  catalog: ProviderCatalogEntry[];
  title: string;
  onClose: () => void;
  onSubmit: (input: {
    provider: string;
    key: string;
    keyType: string;
    templateParams: Record<string, string>;
    baseUrlOverride: string;
  }) => Promise<unknown>;
}) {
  const [provider, setProvider] = createSignal("");
  const [key, setKey] = createSignal("");
  const [params, setParams] = createSignal<Record<string, string>>({});
  const [baseUrl, setBaseUrl] = createSignal("");
  let activeScope = "";
  const clearDraft = () => {
    setProvider("");
    setKey("");
    setParams({});
    setBaseUrl("");
  };
  createEffect(() => {
    const scope = props.scope;
    const open = props.open;
    if (scope !== activeScope || !open) clearDraft();
    activeScope = scope;
  });
  const entry = createMemo(() => props.catalog.find((c) => c.slug === provider()));
  const fields = createMemo(() => paramFields(entry()));
  const wantsBaseUrl = () =>
    provider() === "custom_openai" || fields().some((f) => f.name === "base_url");
  const hintOk = () => {
    const hints = entry()?.keyPrefixHints ?? [];
    return hints.length === 0 || key() === "" || hints.some((h) => key().startsWith(h));
  };
  const ready = () =>
    provider() !== "" &&
    key().trim() !== "" &&
    fields().every(
      (f) => !f.required || f.name === "base_url" || (params()[f.name] ?? "").trim() !== "",
    ) &&
    (!wantsBaseUrl() || baseUrl().trim() !== "");
  const submit = createMutation(() => ({
    mutationFn: () =>
      props.onSubmit({
        provider: provider(),
        key: key().trim(),
        keyType: entry()?.keyType ?? "",
        templateParams: Object.fromEntries(
          Object.entries(params()).filter(([, v]) => v.trim() !== ""),
        ),
        baseUrlOverride: wantsBaseUrl() ? baseUrl().trim() : "",
      }),
    onSuccess: () => {
      clearDraft();
      props.onClose();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={props.title}
      foot={
        <>
          <Pill tone="ghost" onClick={props.onClose}>
            Cancel
          </Pill>
          <Pill
            tone="coral"
            busy={submit.isPending}
            disabled={!ready()}
            onClick={() => submit.mutate()}
          >
            <KeyRound aria-hidden="true" /> Save key
          </Pill>
        </>
      }
    >
      <p>
        Keys are encrypted at rest and never shown again. Only the last four characters stay
        visible.
      </p>
      <Field label="Provider">
        <Select
          value={provider()}
          placeholder="Choose a provider…"
          onChange={(event) => {
            setProvider(event.currentTarget.value);
            setParams({});
            setBaseUrl("");
          }}
          options={props.catalog
            .filter((c) => c.category === "llm" || c.kind === "aggregator" || c.registry)
            .map((c) => ({ value: c.slug, label: c.displayName }))}
        />
      </Field>
      <Show when={entry()?.docsUrl}>
        <p class="tiny muted">
          Get a key at{" "}
          <a class="text-link" href={entry()!.docsUrl} target="_blank" rel="noreferrer">
            {entry()!.docsUrl}
          </a>
        </p>
      </Show>
      <Field
        label="API key"
        hint={
          (entry()?.keyPrefixHints.length ?? 0) > 0
            ? `Usually starts with ${entry()!.keyPrefixHints.join(" or ")}.`
            : undefined
        }
      >
        <Input
          mono
          type="password"
          value={key()}
          aria-invalid={!hintOk()}
          autocomplete="off"
          onInput={(event) => setKey(event.currentTarget.value)}
        />
      </Field>
      <Show when={!hintOk()}>
        <p class="inline-error">That does not look like a {entry()?.displayName} key.</p>
      </Show>
      <Show when={wantsBaseUrl()}>
        <Field label="Base URL" hint="The OpenAI-compatible root, ending in /v1.">
          <Input
            mono
            value={baseUrl()}
            placeholder="https://api.example.com/v1"
            onInput={(event) => setBaseUrl(event.currentTarget.value)}
          />
        </Field>
      </Show>
      <For each={fields().filter((f) => f.name !== "base_url")}>
        {(field) => (
          <Field label={field.label} hint={field.hint || undefined}>
            <Input
              mono
              value={params()[field.name] ?? ""}
              aria-required={field.required}
              onInput={(event) =>
                setParams({ ...params(), [field.name]: event.currentTarget.value })
              }
            />
          </Field>
        )}
      </For>
    </Dialog>
  );
}

/** The organization's provider keys: what powers its endpoints. */
export function OrgProviderKeysPanel(props: {
  companyId: string;
  companyName: string;
  /** Caller-side gate; the backend's `canManage` is always required too. */
  canManage?: boolean;
  /**
   * Offer "Share a personal key", which copies one of the *caller's* own keys
   * into this vault. Only the developer console sets it: in the admin console
   * the operator is looking at someone else's organization, where their own
   * keys have no business.
   */
  allowPersonalShare?: boolean;
}) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const catalog = useProviderCatalog();
  const retainedCatalog = createRetainedQuery({
    query: catalog,
    scope: () => auth.user()?.userID,
  });
  const catalogData = retainedCatalog.data;
  const vault = createQuery(() => ({
    queryKey: queryKeys.companyProviderKeys(props.companyId),
    queryFn: () => companyInferenceAPI.providerKeys(props.companyId),
  }));
  const retainedVault = createRetainedQuery({
    query: vault,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}`,
  });
  const vaultData = retainedVault.data;
  const [adding, setAdding] = createSignal(false);
  const [sharing, setSharing] = createSignal(false);
  const refresh = () => invalidate(queryKeys.companyProviderKeys(props.companyId));
  const patch = createMutation(() => ({
    mutationFn: (input: { keyId: string; enabled?: boolean; priority?: number }) =>
      companyInferenceAPI.patchProviderKey(props.companyId, input.keyId, {
        enabled: input.enabled,
        priority: input.priority,
      }),
    onSuccess: () => void refresh(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: (keyId: string) => companyInferenceAPI.removeProviderKey(props.companyId, keyId),
    onSuccess: () => {
      toast.success("Key removed from the organization");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const rotate = createMutation(() => ({
    mutationFn: (input: { keyId: string; key: string }) =>
      companyInferenceAPI.patchProviderKey(props.companyId, input.keyId, { key: input.key }),
    onSuccess: () => {
      toast.success("Key rotated");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const keys = createMemo(() =>
    [...(vaultData()?.keys ?? [])].sort(
      (a, b) => a.priority - b.priority || a.provider.localeCompare(b.provider),
    ),
  );
  const canManage = () => (props.canManage ?? true) && (vaultData()?.canManage ?? false);
  const label = (key: CompanyProviderKey) =>
    providerLabel(key.catalogSlug || key.provider, catalogData());
  const askRotate = (key: CompanyProviderKey) => {
    let next = "";
    confirm({
      title: `Rotate the ${label(key)} key?`,
      confirmLabel: "Rotate key",
      body: (
        <Field label="New key" hint="Endpoints switch to it on their next request.">
          <Input
            mono
            type="password"
            autocomplete="off"
            aria-label="New key"
            onInput={(event) => (next = event.currentTarget.value)}
          />
        </Field>
      ),
      onConfirm: async () => {
        if (!next.trim()) throw new Error("Enter a new provider key.");
        return rotate.mutateAsync({ keyId: key.id, key: next.trim() });
      },
    });
  };
  return (
    <div class="stack" style={{ gap: "16px" }}>
      <div class="between">
        <span class="kicker">
          {keys().length} provider key{keys().length === 1 ? "" : "s"} · {props.companyName}
        </span>
        <Show when={canManage()}>
          <span class="cluster">
            <Show when={props.allowPersonalShare}>
              <Pill tone="dark" data-testid="share-personal-key" onClick={() => setSharing(true)}>
                <Share2 aria-hidden="true" /> Share a personal key
              </Pill>
            </Show>
            <Pill tone="coral" data-testid="add-provider-key" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" /> Add key
            </Pill>
          </span>
        </Show>
      </div>
      <p class="muted small">
        Org-owned endpoints route through these keys, never through a member's personal ones.
        Members see the provider and the last four characters; owners and admins manage them.
      </p>
      <Show
        when={retainedVault.isReady()}
        fallback={
          <Show when={vault.isError} fallback={<LoadingRows rows={2} />}>
            <p role="alert">Could not load provider keys.</p>
          </Show>
        }
      >
        <Show
          when={keys().length > 0}
          fallback={
            <EmptyState
              icon={<KeyRound aria-hidden="true" />}
              title="No organization keys yet"
              description="Add a provider key here, or share a copy of one of your own personal keys. Endpoints in “Both” or “My own keys” billing use them."
              action={
                canManage() ? (
                  <span class="cluster">
                    <Pill tone="coral" onClick={() => setAdding(true)}>
                      <Plus aria-hidden="true" /> Add the first key
                    </Pill>
                    <Show when={props.allowPersonalShare}>
                      <Pill tone="dark" onClick={() => setSharing(true)}>
                        <Share2 aria-hidden="true" /> Share a personal key
                      </Pill>
                    </Show>
                  </span>
                ) : undefined
              }
            />
          }
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Key</th>
                  <th>Source</th>
                  <th>Priority</th>
                  <th>Last used</th>
                  <th>Enabled</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <KeyedFor each={keys()} by={(key) => key.id}>
                  {(key) => (
                    <tr>
                      <td>
                        <strong>{label(key())}</strong>
                        <Show when={key().baseUrlOverride}>
                          <div class="tiny muted mono">{key().baseUrlOverride}</div>
                        </Show>
                      </td>
                      <td class="mono tiny">…{key().keyHint}</td>
                      <td>
                        <Chip tone={key().source === "shared" ? "blue" : "paper"}>
                          {key().source === "shared" ? "shared from a member" : "added directly"}
                        </Chip>
                      </td>
                      <td class="tiny">
                        <Show
                          when={canManage()}
                          fallback={<span class="muted">{key().priority}</span>}
                        >
                          <Input
                            type="number"
                            min="1"
                            value={key().priority}
                            aria-label={`Priority for ${label(key())}`}
                            style={{ width: "72px" }}
                            onChange={(event) => {
                              const priority = event.currentTarget.valueAsNumber;
                              if (!Number.isSafeInteger(priority) || priority < 1) {
                                event.currentTarget.value = String(key().priority);
                                return;
                              }
                              const field = event.currentTarget;
                              void patch.mutateAsync({ keyId: key().id, priority }).catch(() => {
                                if (field.isConnected && field.valueAsNumber === priority)
                                  field.value = String(key().priority);
                              });
                            }}
                          />
                        </Show>
                      </td>
                      <td class="tiny muted">{formatRelative(key().lastUsedAt)}</td>
                      <td>
                        <Switch
                          checked={key().enabled}
                          disabled={!canManage() || patch.isPending}
                          label={key().enabled ? "On" : "Off"}
                          onChange={(on) => patch.mutate({ keyId: key().id, enabled: on })}
                        />
                      </td>
                      <td class="end">
                        <Show when={canManage()}>
                          <span class="cluster">
                            <TextLink onClick={() => askRotate(key())}>Rotate</TextLink>
                            <IconButton
                              label={`Remove ${label(key())} key`}
                              size="sm"
                              danger
                              onClick={() =>
                                confirm({
                                  title: `Remove the ${label(key())} key from ${props.companyName}?`,
                                  danger: true,
                                  confirmLabel: "Remove key",
                                  body: (
                                    <p>
                                      Org endpoints stop using it immediately. A shared key stays on
                                      the member's personal account.
                                    </p>
                                  ),
                                  onConfirm: () => remove.mutateAsync(key().id),
                                })
                              }
                            >
                              <Trash2 aria-hidden="true" />
                            </IconButton>
                          </span>
                        </Show>
                      </td>
                    </tr>
                  )}
                </KeyedFor>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={canManage() && (vaultData()?.events.length ?? 0) > 0}>
          <details>
            <summary class="tiny muted" style={{ cursor: "pointer" }}>
              {vaultData()!.events.length} audit event(s)
            </summary>
            <div class="stack-sm tiny muted mono" style={{ "padding-top": "8px" }}>
              <For each={vaultData()!.events}>
                {(event) => (
                  <span>
                    {formatDate(event.createdAt)} · {event.event} ·{" "}
                    {providerLabel(event.provider, catalogData())} · by {event.actorUid}
                  </span>
                )}
              </For>
            </div>
          </details>
        </Show>
      </Show>
      <AddProviderKeyDialog
        open={adding()}
        scope={props.companyId}
        title={`Add a provider key to ${props.companyName}`}
        catalog={catalogData() ?? []}
        onClose={() => setAdding(false)}
        onSubmit={async (input) => {
          await companyInferenceAPI.addProviderKey(props.companyId, {
            provider: input.provider,
            catalogSlug: input.provider,
            key: input.key,
            keyType: input.keyType || undefined,
            templateParams: Object.keys(input.templateParams).length
              ? input.templateParams
              : undefined,
            baseUrlOverride: input.baseUrlOverride || undefined,
          });
          toast.success(`${providerLabel(input.provider, catalogData())} key added`);
          await refresh();
        }}
      />
      <SharePersonalKeyDialog
        open={sharing()}
        companyId={props.companyId}
        companyName={props.companyName}
        catalog={catalogData() ?? []}
        onClose={() => setSharing(false)}
      />
    </div>
  );
}

/**
 * One personal key inside the share dialog: whether this organization already
 * holds a copy, and the action either way. Shares are per (key, org), so the
 * row owns its own `shares` query and stays correct when another tab moves it.
 */
function SharePersonalKeyRow(props: {
  companyId: string;
  companyName: string;
  provider: string;
  label: string;
  keyHint: string;
}) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const shares = createQuery(() => ({
    queryKey: queryKeys.personalProviderKeyShares(props.provider),
    queryFn: () => personalKeysAPI.shares(props.provider),
  }));
  const retainedShares = createRetainedQuery({
    query: shares,
    scope: () => `${auth.user()?.userID ?? ""}:${props.provider}:${props.companyId}`,
  });
  const shared = () => (retainedShares.data() ?? []).some((s) => s.companyId === props.companyId);
  const refresh = () =>
    invalidate(
      queryKeys.personalProviderKeyShares(props.provider),
      queryKeys.companyProviderKeys(props.companyId),
    );
  const share = createMutation(() => ({
    mutationFn: () => personalKeysAPI.share(props.provider, props.companyId),
    onSuccess: async () => {
      toast.success(`${props.label} key shared with ${props.companyName}`);
      await refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const unshare = createMutation(() => ({
    mutationFn: () => personalKeysAPI.unshare(props.provider, props.companyId),
    onSuccess: async () => {
      toast.success("Share withdrawn");
      await refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="row">
      <span class="avatar paper">
        <KeyRound aria-hidden="true" />
      </span>
      <span class="lead">
        <strong class="cluster">
          {props.label}
          <code class="tiny muted">…{props.keyHint}</code>
        </strong>
        <small>
          <Show when={retainedShares.isReady()} fallback="checking shares…">
            <Show when={shared()} fallback="not shared with this organization">
              already shared with {props.companyName}
            </Show>
          </Show>
        </small>
      </span>
      <span class="trail cluster">
        <Show
          when={shared()}
          fallback={
            <Pill
              size="sm"
              tone="coral"
              disabled={shares.isPending}
              busy={share.isPending}
              onClick={() => share.mutate()}
            >
              Share a copy
            </Pill>
          }
        >
          <Chip tone="blue">shared</Chip>
          <TextLink onClick={() => unshare.mutate()}>Withdraw</TextLink>
        </Show>
      </span>
    </div>
  );
}

/**
 * Share one of the caller's own provider keys into an organization's vault,
 * from the organization's own page — the same mutation the personal keys panel
 * runs, reachable where someone filling a vault actually looks for it.
 */
export function SharePersonalKeyDialog(props: {
  open: boolean;
  companyId: string;
  companyName: string;
  catalog: ProviderCatalogEntry[];
  onClose: () => void;
}) {
  const auth = useAuth();
  const keys = createQuery(() => ({
    queryKey: queryKeys.personalProviderKeys,
    queryFn: personalKeysAPI.list,
    enabled: props.open,
  }));
  const retainedKeys = createRetainedQuery({
    query: keys,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}`,
  });
  // Sharing is addressed by provider, which means the provider's original key.
  const configured = createMemo(() =>
    (retainedKeys.data() ?? []).filter((k) => k.configured && !k.label),
  );
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={`Share a personal key with ${props.companyName}`}
      foot={
        <Pill tone="ghost" onClick={props.onClose}>
          Done
        </Pill>
      }
    >
      <p>
        The organization gets a copy of the key and its endpoints route through it. Members only
        ever see the provider and the last four characters, and you can withdraw the share any time.
      </p>
      <Show when={retainedKeys.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={configured().length > 0}
          fallback={
            <Notice title="You have no personal provider keys">
              Switch to the Personal context with the workspace switcher, add a key there, then come
              back to share it. You can also add a key straight to this organization.
            </Notice>
          }
        >
          <div class="rows">
            <KeyedFor each={configured()} by={(key) => key.provider}>
              {(key) => (
                <SharePersonalKeyRow
                  companyId={props.companyId}
                  companyName={props.companyName}
                  provider={key().provider}
                  keyHint={key().keyHint}
                  label={providerLabel(key().provider, props.catalog)}
                />
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </Dialog>
  );
}

/** The caller's personal provider keys, each shareable with organizations they manage. */
export function PersonalProviderKeysPanel(props: { companies: Company[] }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const catalog = useProviderCatalog();
  const retainedCatalog = createRetainedQuery({
    query: catalog,
    scope: () => auth.user()?.userID,
  });
  const catalogData = retainedCatalog.data;
  const keys = createQuery(() => ({
    queryKey: queryKeys.personalProviderKeys,
    queryFn: personalKeysAPI.list,
  }));
  const retainedPersonalKeys = createRetainedQuery({
    query: keys,
    scope: () => auth.user()?.userID,
  });
  const [adding, setAdding] = createSignal(false);
  const configured = createMemo(() =>
    (retainedPersonalKeys.data() ?? []).filter((k) => k.configured),
  );
  const manageable = createMemo(() =>
    props.companies.filter((c) => c.kind === "company" && isManager(c.role)),
  );
  const refresh = () => invalidate(queryKeys.personalProviderKeys);
  const toggle = createMutation(() => ({
    mutationFn: (input: { provider: string; label: string; enabled: boolean }) =>
      personalKeysAPI.setEnabled(input.provider, input.enabled, input.label),
    onSuccess: () => void refresh(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: (key: { provider: string; label: string }) =>
      personalKeysAPI.remove(key.provider, key.label),
    onSuccess: () => {
      toast.success("Key removed");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack" style={{ gap: "16px" }}>
      <div class="between">
        <span class="kicker">
          {configured().length} personal provider key{configured().length === 1 ? "" : "s"}
        </span>
        <Pill tone="coral" data-testid="add-provider-key" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" /> Add key
        </Pill>
      </div>
      <p class="muted small">
        Personal endpoints in “My own keys” or “Both” billing use these. Share a key with an
        organization you manage and its endpoints use a copy; withdraw the share any time.
      </p>
      <Show when={retainedPersonalKeys.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={configured().length > 0}
          fallback={
            <EmptyState
              icon={<KeyRound aria-hidden="true" />}
              title="No provider keys"
              description="Bring your OpenRouter, OpenAI, Anthropic, Google or any OpenAI-compatible gateway key. Ditto encrypts it and only ever shows the last four characters."
              action={
                <Pill tone="coral" onClick={() => setAdding(true)}>
                  <Plus aria-hidden="true" /> Add a key
                </Pill>
              }
            />
          }
        >
          <div class="rows">
            {/* A provider can hold a second, labelled key, so the provider alone is not a row's identity. */}
            <KeyedFor each={configured()} by={(key) => key.id || `${key.provider}:${key.label}`}>
              {(key) => (
                <PersonalKeyRow
                  provider={key().provider}
                  keyHint={key().keyHint}
                  enabled={key().enabled}
                  label={
                    providerLabel(key().provider, catalogData()) +
                    (key().label ? ` · ${key().label}` : "")
                  }
                  shareable={!key().label}
                  companies={manageable()}
                  onToggle={(on) =>
                    toggle.mutate({ provider: key().provider, label: key().label, enabled: on })
                  }
                  onRemove={() =>
                    confirm({
                      title: `Remove your ${providerLabel(key().provider, catalogData())}${key().label ? ` · ${key().label}` : ""} key?`,
                      danger: true,
                      confirmLabel: "Remove key",
                      body: (
                        <p>
                          Personal endpoints using it fall back to Ditto credits or fail, depending
                          on their billing mode. Shared copies in organizations stay until
                          withdrawn.
                        </p>
                      ),
                      onConfirm: () =>
                        remove.mutateAsync({ provider: key().provider, label: key().label }),
                    })
                  }
                />
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
      <AddProviderKeyDialog
        open={adding()}
        scope="personal"
        title="Add a personal provider key"
        catalog={catalogData() ?? []}
        onClose={() => setAdding(false)}
        onSubmit={async (input) => {
          await personalKeysAPI.upsert({
            provider: input.provider,
            key: input.key,
            keyType: input.keyType || undefined,
            templateParams: Object.keys(input.templateParams).length
              ? input.templateParams
              : undefined,
            baseUrlOverride: input.baseUrlOverride || undefined,
          });
          toast.success(`${providerLabel(input.provider, catalogData())} key saved`);
          await refresh();
        }}
      />
    </div>
  );
}

function PersonalKeyRow(props: {
  provider: string;
  keyHint: string;
  enabled: boolean;
  label: string;
  /** Sharing addresses a provider's original key; a labelled second key has no share route. */
  shareable: boolean;
  companies: Company[];
  onToggle: (on: boolean) => void;
  onRemove: () => void;
}) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const shares = createQuery(() => ({
    queryKey: queryKeys.personalProviderKeyShares(props.provider),
    queryFn: () => personalKeysAPI.shares(props.provider),
    enabled: props.shareable,
  }));
  const retainedShares = createRetainedQuery({
    query: shares,
    scope: () => `${auth.user()?.userID ?? ""}:${props.provider}`,
  });
  const shareList = () => retainedShares.data() ?? [];
  const [open, setOpen] = createSignal(false);
  const refresh = () =>
    invalidate(queryKeys.personalProviderKeyShares(props.provider), queryKeys.companies);
  const share = createMutation(() => ({
    mutationFn: (companyId: string) => personalKeysAPI.share(props.provider, companyId),
    onSuccess: async (_, companyId) => {
      toast.success("Key shared with the organization");
      await refresh();
      await invalidate(queryKeys.companyProviderKeys(companyId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const unshare = createMutation(() => ({
    mutationFn: (companyId: string) => personalKeysAPI.unshare(props.provider, companyId),
    onSuccess: async (_, companyId) => {
      toast.success("Share withdrawn");
      await refresh();
      await invalidate(queryKeys.companyProviderKeys(companyId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const sharedIds = () => new Set(shareList().map((s) => s.companyId));
  const unshared = () => props.companies.filter((c) => !sharedIds().has(c.id));
  return (
    <div class="row" style={{ "flex-wrap": "wrap" }}>
      <span class="avatar paper">
        <KeyRound aria-hidden="true" />
      </span>
      <span class="lead">
        <strong class="cluster">
          {props.label}
          <code class="tiny muted">…{props.keyHint}</code>
        </strong>
        <small>
          <Show
            when={props.shareable}
            fallback="a second key for this provider: endpoints that select it use it, and it can't be shared"
          >
            <Show when={retainedShares.isReady()} fallback="checking shares…">
              <Show when={shareList().length > 0} fallback="not shared with any organization">
                shared with{" "}
                {shareList()
                  .map((s) => s.companyName || `@${s.companySlug}`)
                  .join(", ")}
              </Show>
            </Show>
          </Show>
        </small>
      </span>
      <span class="trail cluster">
        <Switch
          checked={props.enabled}
          label={props.enabled ? "On" : "Off"}
          onChange={props.onToggle}
        />
        <Show when={props.shareable && props.companies.length > 0}>
          <Pill size="sm" tone="dark" onClick={() => setOpen(!open())}>
            <Share2 aria-hidden="true" /> Share with organization
          </Pill>
        </Show>
        <IconButton label={`Remove ${props.label} key`} size="sm" danger onClick={props.onRemove}>
          <Trash2 aria-hidden="true" />
        </IconButton>
      </span>
      <Show when={open()}>
        <div class="stack-sm" style={{ "flex-basis": "100%", "padding-top": "10px" }}>
          <Show when={props.companies.length === 0}>
            <Notice title="No organization to share with">
              You need to own or administer a team organization first.
            </Notice>
          </Show>
          <KeyedFor each={shareList()} by={(existing) => existing.companyId}>
            {(existing) => (
              <div class="between">
                <span class="small">
                  <Chip tone="blue">shared</Chip>{" "}
                  {existing().companyName || `@${existing().companySlug}`}
                </span>
                <TextLink onClick={() => unshare.mutate(existing().companyId)}>Withdraw</TextLink>
              </div>
            )}
          </KeyedFor>
          <For each={unshared()}>
            {(company) => (
              <div class="between">
                <span class="small">{company.name || `@${company.slug}`}</span>
                <Pill
                  size="sm"
                  tone="coral"
                  busy={share.isPending}
                  onClick={() => share.mutate(company.id)}
                >
                  Share a copy
                </Pill>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
