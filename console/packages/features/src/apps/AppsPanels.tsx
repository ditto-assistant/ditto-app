import { createMutation } from "@tanstack/solid-query";
import {
  Archive,
  KeyRound,
  LayoutGrid,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Trash2,
  Upload,
} from "lucide-solid";
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  type AdminKey,
  type AdminScope,
  appAPI,
  type AppResponse,
  atLimit,
  type Company,
  type CreatedAdminKey,
  fileToBase64,
  graphAPI,
  isMainScope,
  queryKeys,
  scopeLabel,
  TRYOUT_SCOPES,
  usageLabel,
} from "@heyditto/api-client";
import { createQuery, formatDate, formatRelative, getAPIBase } from "@heyditto/console-core";
import {
  Checkbox,
  Chip,
  confirm,
  CopyButton,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  KV,
  LoadingRows,
  Notice,
  Pill,
  SecretReveal,
  StatusChip,
  Switch,
  Tabs,
  TextLink,
  Textarea,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { AppAccessPanel } from "./AppAccessPanel";
import { AppConsentRationale, AppEndpointsPanel, ConsentPreview } from "./AppConsentPanels";
import { AppInferenceSetup } from "./AppInferenceSetup";
import { GraphCard } from "../graphs/GraphCard";
import { useAuthScopedQuery, useInvalidate, useUsage } from "../hooks";

const SUPERSCOPE = "*";
const MAX_ICON_BYTES = 512 * 1024;
const ICON_TYPES = ["image/png", "image/jpeg", "image/webp"];

function QueryFallback(props: { error: () => unknown; rows?: number }) {
  return (
    <Show when={props.error()} fallback={<LoadingRows rows={props.rows} />}>
      <Notice tone="coral" title="Could not load this data">
        {errorMessage(props.error())}
      </Notice>
    </Show>
  );
}

function appListingSeed(app: AppResponse) {
  const metadata = app.metadata;
  return {
    appID: app.appID,
    description: metadata?.description ?? "",
    landing: metadata?.landingURL ?? "",
    appURL: metadata?.appURL ?? "",
    x: metadata?.xURL ?? "",
    youtube: metadata?.youtubeURL ?? "",
    instagram: metadata?.instagramURL ?? "",
    linkedin: metadata?.linkedinURL ?? "",
  };
}

export function useApps(companyId: () => string) {
  return createQuery(() => ({
    queryKey: queryKeys.apps(companyId()),
    queryFn: () => appAPI.listForCompany(companyId()),
    enabled: companyId() !== "",
  }));
}

/** Apps owned by the active organization, with creation. */
export function AppsList(props: {
  companyId: string;
  company: Company | null;
  canManage: boolean;
  onOpen: (app: AppResponse) => void;
}) {
  const invalidate = useInvalidate();
  const usage = useUsage();
  const apps = useApps(() => props.companyId);
  const appData = useAuthScopedQuery(apps, () => props.companyId);
  const [name, setName] = createSignal("");
  const [secret, setSecret] = createSignal<AppResponse | null>(null);
  const create = createMutation(() => ({
    mutationFn: () => appAPI.create(name().trim(), props.companyId),
    onSuccess: (app) => {
      toast.success(`Created ${app.name}`);
      setName("");
      if (app.appSecret) setSecret(app);
      void invalidate(queryKeys.apps(props.companyId), queryKeys.entitlements, queryKeys.graphs);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const capped = () => atLimit(usage.apps());
  const canCreate = () => !create.isPending && !capped() && name().trim().length >= 2;
  return (
    <div class="stack">
      <Show when={!props.companyId}>
        <Notice tone="coral" title="Apps live inside an organization">
          Developer apps belong to a personal or team organization. Pick one in the switcher above,
          or create your first organization; your personal org works with narrow limits.
        </Notice>
      </Show>
      <Show when={secret()}>
        {(app) => (
          <SecretReveal
            secret={app().appSecret ?? ""}
            title={`App secret for ${app().name}`}
            note="Signs server-to-server consent callbacks. Shown once; rotate it from the OAuth tab if lost."
            onDismiss={() => setSecret(null)}
          />
        )}
      </Show>
      <Show when={props.companyId && props.canManage}>
        <div class="inline-form">
          <Field
            label="New app"
            class="grow"
            hint={
              usageLabel(usage.apps())
                ? `${usageLabel(usage.apps())} apps on your plan.`
                : "Each app has its own keys, listing, OAuth client and tester invites."
            }
          >
            <Input
              value={name()}
              placeholder="Acme Assistant"
              disabled={capped()}
              onInput={(event) => setName(event.currentTarget.value)}
              onKeyDown={(event) =>
                event.key === "Enter" && !event.isComposing && canCreate() && create.mutate()
              }
            />
          </Field>
          <Pill
            tone="coral"
            busy={create.isPending}
            disabled={!canCreate()}
            title={capped() ? "You've reached your plan's app limit" : undefined}
            data-testid="create-app"
            onClick={() => create.mutate()}
            style={{ height: "44px" }}
          >
            <Plus aria-hidden="true" /> Create app
          </Pill>
        </div>
      </Show>
      <Show when={props.companyId}>
        <Show when={appData.isReady()} fallback={<QueryFallback error={appData.error} />}>
          <Show
            when={(appData.data()?.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<LayoutGrid aria-hidden="true" />}
                title="No apps yet"
                description="Create your first app to publish it, invite testers and mint admin API keys."
              />
            }
          >
            <div class="rows">
              <KeyedFor each={appData.data()} by={(app) => app.appID}>
                {(app) => (
                  <button
                    type="button"
                    class="row"
                    onClick={() => props.onOpen(app())}
                    style={{
                      width: "100%",
                      "text-align": "left",
                      background: "none",
                      border: "0",
                      cursor: "pointer",
                    }}
                  >
                    <span class="avatar coral">
                      <LayoutGrid aria-hidden="true" />
                    </span>
                    <span class="lead">
                      <strong class="cluster">
                        {app().name || app().appID}
                        <Show when={app().archived}>
                          <Chip tone="amber">Archived</Chip>
                        </Show>
                      </strong>
                      <small>
                        {app().appID} · created {formatDate(app().createdAt)}
                      </small>
                    </span>
                    <span class="trail">
                      <StatusChip status={app().enabled ? "enabled" : "disabled"} />
                    </span>
                  </button>
                )}
              </KeyedFor>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

type AppTab = "general" | "access" | "listing" | "oauth" | "keys" | "tryout" | "dittos";

/** Everything about one app. */
export function AppDetail(props: {
  app: AppResponse;
  companyId: string;
  companies: Company[];
  canManage: boolean;
  onDeleted: () => void;
}) {
  const invalidate = useInvalidate();
  const [tab, setTab] = createSignal<AppTab>("general");
  const companyName = () => {
    const company = props.companies.find((c) => c.id === props.companyId);
    return company?.name || company?.slug || "";
  };
  const refresh = () => invalidate(queryKeys.apps(props.companyId), queryKeys.graphs);
  const update = createMutation(() => ({
    mutationFn: (updates: Parameters<typeof appAPI.update>[1]) =>
      appAPI.update(props.app.appID, updates),
    onSuccess: () => {
      toast.success("Saved");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: () => appAPI.remove(props.app.appID),
    onSuccess: () => {
      toast.success("App deleted");
      void refresh();
      void invalidate(queryKeys.entitlements);
      props.onDeleted();
    },
  }));
  const [name, setName] = createSignal(props.app.name);
  const [nameSeed, setNameSeed] = createSignal({ appID: props.app.appID, name: props.app.name });
  createEffect(
    on(
      () => ({ appID: props.app.appID, name: props.app.name }),
      (current) => {
        const previous = nameSeed();
        if (current.appID !== previous.appID || name() === previous.name) setName(current.name);
        setNameSeed(current);
      },
      { defer: true },
    ),
  );
  return (
    <div class="stack" style={{ gap: "20px" }}>
      <div class="cluster">
        <StatusChip status={props.app.enabled ? "enabled" : "disabled"} />
        <Show when={props.app.archived}>
          <Chip tone="amber">Archived</Chip>
        </Show>
        <span class="tiny muted mono">{props.app.appID}</span>
        <CopyButton value={props.app.appID} label="app id" size="sm" />
      </div>
      <Tabs
        label="App sections"
        value={tab()}
        onChange={setTab}
        options={[
          { value: "general", label: "General" },
          { value: "access", label: "Access" },
          { value: "listing", label: "Listing & publish" },
          { value: "oauth", label: "Sign in with Ditto" },
          { value: "keys", label: "Admin keys" },
          { value: "tryout", label: "Tester link" },
          { value: "dittos", label: "Spaces" },
        ]}
      />
      <Show when={tab() === "general"}>
        <div class="stack">
          <div class="inline-form">
            <Field label="App name" class="grow" hint="Also the public store-listing name.">
              <Input
                value={name()}
                disabled={!props.canManage}
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </Field>
            <Pill
              tone="dark"
              disabled={
                !props.canManage || name().trim() === "" || name().trim() === props.app.name
              }
              busy={update.isPending}
              onClick={() => update.mutate({ name: name().trim() })}
              style={{ height: "44px" }}
            >
              Rename
            </Pill>
          </div>
          <Show when={props.canManage}>
            <Switch
              checked={props.app.enabled}
              label="Enabled"
              hint="Disabling immediately gates off this app's API keys."
              disabled={update.isPending}
              onChange={(on) => update.mutate({ enabled: on })}
            />
            <div
              class="between"
              style={{ "padding-top": "12px", "border-top": "1px solid var(--line-soft)" }}
            >
              <div class="stack-sm">
                <p class="small">
                  Archiving delists the app and flags it as no longer maintained, but keys keep
                  working. Deleting removes the app permanently; your users keep their app memory
                  either way.
                </p>
              </div>
              <div class="cluster">
                <Pill
                  size="sm"
                  tone="ghost"
                  busy={update.isPending}
                  onClick={() => update.mutate({ archived: !props.app.archived })}
                >
                  <Archive aria-hidden="true" /> {props.app.archived ? "Unarchive" : "Archive app"}
                </Pill>
                <Pill
                  size="sm"
                  tone="danger"
                  onClick={() =>
                    confirm({
                      title: `Delete ${props.app.name || props.app.appID}?`,
                      danger: true,
                      confirmLabel: "Delete app",
                      typeToConfirm: props.app.appID,
                      body: (
                        <p>
                          This permanently deletes <code>{props.app.appID}</code>, its API keys,
                          store listing and tester invites. Your users keep their app memory.
                        </p>
                      ),
                      onConfirm: () => remove.mutateAsync(),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" /> Delete app
                </Pill>
              </div>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={tab() === "access"}>
        <AppAccessPanel
          app={props.app}
          companyName={companyName()}
          canManage={props.canManage}
          onSaved={() => void refresh()}
        />
      </Show>
      <Show when={tab() === "listing"}>
        <AppListing app={props.app} canManage={props.canManage} onSaved={() => void refresh()} />
      </Show>
      <Show when={tab() === "oauth"}>
        <AppOAuth
          app={props.app}
          companyId={props.companyId}
          canManage={props.canManage}
          onSaved={refresh}
        />
      </Show>
      <Show when={tab() === "keys"}>
        <AdminKeys appId={props.app.appID} canManage={props.canManage} />
      </Show>
      <Show when={tab() === "tryout"}>
        <TryoutLinkPanel appId={props.app.appID} canManage={props.canManage} />
      </Show>
      <Show when={tab() === "dittos"}>
        <AppDittos app={props.app} companies={props.companies} canManage={props.canManage} />
      </Show>
    </div>
  );
}

function AppListing(props: { app: AppResponse; canManage: boolean; onSaved: () => void }) {
  const invalidate = useInvalidate();
  const publish = createQuery(() => ({
    queryKey: queryKeys.appPublish(props.app.appID),
    queryFn: () => appAPI.publishRequest(props.app.appID),
  }));
  const publishData = useAuthScopedQuery(publish, () => props.app.appID);
  const initial = appListingSeed(props.app);
  const [description, setDescription] = createSignal(initial.description);
  const [landing, setLanding] = createSignal(initial.landing);
  const [appURL, setAppURL] = createSignal(initial.appURL);
  const [x, setX] = createSignal(initial.x);
  const [youtube, setYoutube] = createSignal(initial.youtube);
  const [instagram, setInstagram] = createSignal(initial.instagram);
  const [linkedin, setLinkedin] = createSignal(initial.linkedin);
  const [metadataSeed, setMetadataSeed] = createSignal(initial);
  const [tagline, setTagline] = createSignal("");
  const [iconURL, setIconURL] = createSignal("");
  const [publishSeed, setPublishSeed] = createSignal({
    appID: props.app.appID,
    tagline: "",
    iconURL: "",
  });
  createEffect(() => {
    const previous = metadataSeed();
    const current = appListingSeed(props.app);
    if (JSON.stringify(current) === JSON.stringify(previous)) return;
    const changedApp = current.appID !== previous.appID;
    if (changedApp || description() === previous.description) setDescription(current.description);
    if (changedApp || landing() === previous.landing) setLanding(current.landing);
    if (changedApp || appURL() === previous.appURL) setAppURL(current.appURL);
    if (changedApp || x() === previous.x) setX(current.x);
    if (changedApp || youtube() === previous.youtube) setYoutube(current.youtube);
    if (changedApp || instagram() === previous.instagram) setInstagram(current.instagram);
    if (changedApp || linkedin() === previous.linkedin) setLinkedin(current.linkedin);
    setMetadataSeed(current);
  });
  createEffect(() => {
    const previous = publishSeed();
    const current = {
      appID: props.app.appID,
      tagline: publishData.data()?.tagline ?? "",
      iconURL: publishData.data()?.iconUrl ?? "",
    };
    if (JSON.stringify(current) === JSON.stringify(previous)) return;
    const changedApp = current.appID !== previous.appID;
    if (changedApp || tagline() === previous.tagline) setTagline(current.tagline);
    if (changedApp || iconURL() === previous.iconURL) setIconURL(current.iconURL);
    setPublishSeed(current);
  });
  const saveMeta = createMutation(() => ({
    mutationFn: () =>
      appAPI.update(props.app.appID, {
        description: description().trim(),
        landingURL: landing().trim(),
        appURL: appURL().trim(),
        xURL: x().trim(),
        youtubeURL: youtube().trim(),
        instagramURL: instagram().trim(),
        linkedinURL: linkedin().trim(),
      }),
    onSuccess: () => {
      toast.success("Listing saved");
      props.onSaved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const submit = createMutation(() => ({
    mutationFn: () =>
      appAPI.submitPublishRequest(props.app.appID, {
        name: props.app.name,
        tagline: tagline().trim(),
        description: description().trim(),
        iconURL: iconURL(),
      }),
    onSuccess: () => {
      toast.success("Submitted for review");
      void invalidate(queryKeys.appPublish(props.app.appID));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const upload = createMutation(() => ({
    mutationFn: async (file: File) => {
      if (!ICON_TYPES.includes(file.type)) throw new Error("Icon must be PNG, JPEG or WebP");
      if (file.size > MAX_ICON_BYTES) throw new Error("Icon must be 512 KB or smaller");
      return appAPI.uploadIcon(props.app.appID, file.type, await fileToBase64(file));
    },
    onSuccess: (result) => {
      setIconURL(result.iconURL);
      toast.success("Icon uploaded");
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const status = () => publishData.data()?.status ?? "";
  return (
    <div class="stack" style={{ gap: "24px" }}>
      <Show when={publishData.error()}>
        <Notice tone="coral" title="Could not load publishing status">
          {errorMessage(publishData.error())}
        </Notice>
      </Show>
      <div class="grid-2">
        <Field label="Description" class="span-2">
          <Textarea
            rows={3}
            value={description()}
            placeholder="What does your app do?"
            disabled={!props.canManage}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
        <Field label="Landing page">
          <Input
            type="url"
            value={landing()}
            placeholder="https://acme.com"
            disabled={!props.canManage}
            onInput={(event) => setLanding(event.currentTarget.value)}
          />
        </Field>
        <Field label="App link" hint="Opened from the user's Apps tab in Ditto.">
          <Input
            type="url"
            value={appURL()}
            placeholder="https://app.acme.com"
            disabled={!props.canManage}
            onInput={(event) => setAppURL(event.currentTarget.value)}
          />
        </Field>
        <Field label="X">
          <Input
            type="url"
            value={x()}
            disabled={!props.canManage}
            onInput={(event) => setX(event.currentTarget.value)}
          />
        </Field>
        <Field label="YouTube">
          <Input
            type="url"
            value={youtube()}
            disabled={!props.canManage}
            onInput={(event) => setYoutube(event.currentTarget.value)}
          />
        </Field>
        <Field label="Instagram">
          <Input
            type="url"
            value={instagram()}
            disabled={!props.canManage}
            onInput={(event) => setInstagram(event.currentTarget.value)}
          />
        </Field>
        <Field label="LinkedIn">
          <Input
            type="url"
            value={linkedin()}
            disabled={!props.canManage}
            onInput={(event) => setLinkedin(event.currentTarget.value)}
          />
        </Field>
      </div>
      <Show when={props.canManage}>
        <div class="form-foot">
          <Pill tone="dark" size="sm" busy={saveMeta.isPending} onClick={() => saveMeta.mutate()}>
            Save listing
          </Pill>
        </div>
      </Show>
      <div class="panel soft">
        <div class="panel-head">
          <h3>Public store</h3>
          <StatusChip status={status() || "not submitted"} />
        </div>
        <div class="panel-body">
          <Show when={publishData.data()?.reviewNotes}>
            <Notice tone="coral" title="Review notes">
              {publishData.data()?.reviewNotes}
            </Notice>
          </Show>
          <div class="grid-2">
            <Field label="Tagline" hint="One line under the app name.">
              <Input
                value={tagline()}
                disabled={!props.canManage}
                onInput={(event) => setTagline(event.currentTarget.value)}
              />
            </Field>
            <Field label="Icon" hint="PNG, JPEG or WebP up to 512 KB.">
              <div class="cluster">
                <Show when={iconURL()}>
                  <img
                    src={iconURL()}
                    alt=""
                    width="44"
                    height="44"
                    style={{ "border-radius": "10px", border: "1px solid var(--line)" }}
                  />
                </Show>
                <label class="pill" style={{ cursor: props.canManage ? "pointer" : "not-allowed" }}>
                  <Upload aria-hidden="true" /> {upload.isPending ? "Uploading…" : "Upload icon"}
                  <input
                    type="file"
                    accept={ICON_TYPES.join(",")}
                    hidden
                    disabled={!props.canManage}
                    onChange={(event) =>
                      event.currentTarget.files?.[0] && upload.mutate(event.currentTarget.files[0])
                    }
                  />
                </label>
              </div>
            </Field>
          </div>
          <Show when={publishData.data()?.requestedAt}>
            <p class="tiny muted">
              Submitted {formatRelative(publishData.data()?.requestedAt)}
              {publishData.data()?.reviewedAt
                ? ` · reviewed ${formatRelative(publishData.data()!.reviewedAt)}`
                : ""}
            </p>
          </Show>
        </div>
        <Show when={props.canManage}>
          <div class="panel-foot">
            <Pill tone="coral" size="sm" busy={submit.isPending} onClick={() => submit.mutate()}>
              <Rocket aria-hidden="true" />{" "}
              {status() === "pending"
                ? "Resubmit for review"
                : status() === "approved"
                  ? "Update listing"
                  : "Submit for review"}
            </Pill>
          </div>
        </Show>
      </div>
    </div>
  );
}

function AppOAuth(props: {
  app: AppResponse;
  companyId: string;
  canManage: boolean;
  onSaved: () => void;
}) {
  const base = getAPIBase();
  const [secret, setSecret] = createSignal("");
  const [origin, setOrigin] = createSignal("");
  const rotate = createMutation(() => ({
    mutationFn: () => appAPI.rotateSecret(props.app.appID),
    onSuccess: (result) => {
      setSecret(result.appSecret);
      toast.success("Secret rotated");
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const verify = createMutation(() => ({
    mutationFn: () => appAPI.verifyCallbackOrigin(props.app.appID, origin().trim()),
    onSuccess: () =>
      toast.success("Verification started — follow the challenge returned to your server"),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const endpoints = [
    { k: "Issuer", v: base },
    { k: "Discovery", v: `${base}/.well-known/openid-configuration` },
    { k: "Authorization", v: `${base}/authorize` },
    { k: "Token", v: `${base}/token` },
    { k: "UserInfo", v: `${base}/userinfo` },
    { k: "JWKS", v: `${base}/.well-known/jwks.json` },
  ];
  return (
    <div class="stack" style={{ gap: "24px" }}>
      <p class="muted small">
        Let users sign in to your app with their Ditto account (OpenID Connect). The client id is
        the app id; redirect URIs must be verified callback origins; the client secret is the app
        secret.
      </p>
      <KV
        items={[
          {
            k: "Client ID",
            v: (
              <span class="cluster">
                {props.app.appID} <CopyButton value={props.app.appID} label="client id" size="sm" />
              </span>
            ),
            mono: true,
          },
          {
            k: "Launch URL",
            v: props.app.metadata?.appURL || (
              <span class="muted">Set an App link under Listing</span>
            ),
            mono: true,
          },
          ...endpoints.map((e) => ({
            k: e.k,
            v: (
              <span class="cluster">
                {e.v} <CopyButton value={e.v} label={e.k} size="sm" />
              </span>
            ),
            mono: true,
          })),
        ]}
      />
      <AppConsentRationale app={props.app} canManage={props.canManage} onSaved={props.onSaved} />
      <AppEndpointsPanel app={props.app} companyId={props.companyId} canManage={props.canManage} />
      <ConsentPreview appId={props.app.appID} />
      <AppInferenceSetup />
      <Show when={secret()}>
        <SecretReveal
          secret={secret()}
          title="New app secret"
          note="Update your server now; the previous secret stopped working."
          onDismiss={() => setSecret("")}
        />
      </Show>
      <Show when={props.canManage}>
        <div class="grid-2">
          <div class="panel soft">
            <div class="panel-head">
              <h3>Callback origins</h3>
            </div>
            <div class="panel-body">
              <p class="tiny muted">
                Verify the origin your server receives consent callbacks on. Ditto issues a
                challenge your origin must answer.
              </p>
              <div class="inline-form">
                <Field label="Origin" class="grow">
                  <Input
                    mono
                    type="url"
                    value={origin()}
                    placeholder="https://api.acme.com"
                    onInput={(event) => setOrigin(event.currentTarget.value)}
                  />
                </Field>
                <Pill
                  tone="dark"
                  size="sm"
                  busy={verify.isPending}
                  disabled={!origin().startsWith("http")}
                  onClick={() => verify.mutate()}
                  style={{ height: "44px" }}
                >
                  Verify
                </Pill>
              </div>
            </div>
          </div>
          <div class="panel soft">
            <div class="panel-head">
              <h3>App secret</h3>
            </div>
            <div class="panel-body">
              <p class="tiny muted">
                Signs server-to-server consent callbacks. Rotating invalidates the current secret
                immediately.
              </p>
              <Pill
                tone="danger"
                size="sm"
                busy={rotate.isPending}
                onClick={() =>
                  confirm({
                    title: "Rotate the app secret?",
                    danger: true,
                    confirmLabel: "Rotate",
                    body: (
                      <p>
                        Your server must switch to the new secret right away; signed callbacks with
                        the old one fail.
                      </p>
                    ),
                    onConfirm: () => rotate.mutateAsync(),
                  })
                }
              >
                <RefreshCw aria-hidden="true" /> Rotate secret
              </Pill>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}

function selectionFromScopes(scopes: string[], catalog: AdminScope[]) {
  if (scopes.includes(SUPERSCOPE)) return new Set(catalog.map((s) => s.key));
  return new Set(scopes.filter((s) => catalog.some((c) => c.key === s)));
}

function ScopeSelector(props: {
  catalog: AdminScope[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [advanced, setAdvanced] = createSignal(false);
  const keys = (action: string) =>
    props.catalog.filter((s) => s.action === action).map((s) => s.key);
  const allOn = (action: string) =>
    keys(action).length > 0 && keys(action).every((k) => props.selected.has(k));
  const setGroup = (action: string, on: boolean) => {
    const next = new Set(props.selected);
    for (const key of keys(action)) {
      if (on) next.add(key);
      else next.delete(key);
    }
    props.onChange(next);
  };
  return (
    <div class="stack-sm">
      <Checkbox
        checked={allOn("read")}
        onChange={(on) => setGroup("read", on)}
        label="Read access"
        hint="View provisioned users and their agent accounts."
      />
      <Checkbox
        checked={allOn("write")}
        onChange={(on) => setGroup("write", on)}
        label="Write access"
        hint="Provision users and create or link agent accounts."
      />
      <TextLink onClick={() => setAdvanced(!advanced())}>
        {advanced() ? "Hide individual scopes" : "Choose individual scopes"}
      </TextLink>
      <Show when={advanced()}>
        <div class="grid-2">
          <For each={props.catalog}>
            {(scope) => (
              <Checkbox
                checked={props.selected.has(scope.key)}
                onChange={(on) => {
                  const next = new Set(props.selected);
                  if (on) next.add(scope.key);
                  else next.delete(scope.key);
                  props.onChange(next);
                }}
                label={scope.key}
                hint={scope.description}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function AdminKeys(props: { appId: string; canManage: boolean }) {
  const invalidate = useInvalidate();
  const catalog = createQuery(() => ({
    queryKey: queryKeys.adminScopes,
    queryFn: appAPI.scopes,
    staleTime: 10 * 60_000,
  }));
  const keys = createQuery(() => ({
    queryKey: queryKeys.appKeys(props.appId),
    queryFn: () => appAPI.keys(props.appId),
  }));
  const catalogData = useAuthScopedQuery(catalog, () => "admin-scopes");
  const keyData = useAuthScopedQuery(keys, () => props.appId);
  const [name, setName] = createSignal("");
  const [selected, setSelected] = createSignal<Set<string>>(new Set());
  const [created, setCreated] = createSignal<CreatedAdminKey | null>(null);
  const [editing, setEditing] = createSignal<AdminKey | null>(null);
  const [editName, setEditName] = createSignal("");
  const [editSelected, setEditSelected] = createSignal<Set<string>>(new Set());
  const scopes = () => catalogData.data()?.scopes ?? [];
  const toScopes = (set: Set<string>) =>
    scopes().length > 0 && scopes().every((s) => set.has(s.key))
      ? [catalogData.data()?.all ?? SUPERSCOPE]
      : Array.from(set);
  const create = createMutation(() => ({
    mutationFn: () =>
      appAPI.createKey(props.appId, { name: name().trim(), scopes: toScopes(selected()) }),
    onSuccess: (key) => {
      setCreated(key);
      setName("");
      setSelected(new Set<string>());
      toast.success("Admin key created");
      void invalidate(queryKeys.appKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const update = createMutation(() => ({
    mutationFn: (key: AdminKey) =>
      appAPI.updateKey(props.appId, key.id, {
        name: editName().trim(),
        scopes: toScopes(editSelected()),
      }),
    onSuccess: () => {
      toast.success("Key updated");
      setEditing(null);
      void invalidate(queryKeys.appKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (keyId: number) => appAPI.revokeKey(props.appId, keyId),
    onSuccess: () => {
      toast.success("Key revoked");
      void invalidate(queryKeys.appKeys(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const swagger = `${getAPIBase()}/api/admin/v1/swagger/`;
  return (
    <div class="stack" style={{ gap: "20px" }}>
      <p class="muted small">
        Admin keys let your servers provision Ditto users and agent accounts programmatically. Scope
        each key to what that service needs.{" "}
        <a class="text-link" href={swagger} target="_blank" rel="noreferrer">
          Admin API reference ↗
        </a>
      </p>
      <Show when={created()}>
        {(key) => (
          <SecretReveal
            secret={key().key}
            title={`Key “${key().name}” created`}
            onDismiss={() => setCreated(null)}
          />
        )}
      </Show>
      <Show when={props.canManage}>
        <div class="panel soft">
          <div class="panel-body">
            <Field label="Key name">
              <Input
                value={name()}
                placeholder="Provisioning service"
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </Field>
            <Show
              when={catalogData.isReady()}
              fallback={<QueryFallback error={catalogData.error} rows={1} />}
            >
              <ScopeSelector catalog={scopes()} selected={selected()} onChange={setSelected} />
            </Show>
            <div class="form-foot">
              <Pill
                tone="dark"
                size="sm"
                busy={create.isPending}
                disabled={name().trim() === "" || selected().size === 0}
                onClick={() => create.mutate()}
              >
                <KeyRound aria-hidden="true" /> Create admin key
              </Pill>
            </div>
          </div>
        </div>
      </Show>
      <Show when={keyData.isReady()} fallback={<QueryFallback error={keyData.error} rows={2} />}>
        <Show
          when={(keyData.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">No admin keys yet.</p>}
        >
          <div class="rows">
            <KeyedFor each={keyData.data()} by={(key) => key.id}>
              {(key) => (
                <>
                  <div class="row compact">
                    <span class="avatar paper">
                      <KeyRound aria-hidden="true" />
                    </span>
                    <span class="lead">
                      <strong class="cluster">
                        {key().name || `Key ${key().id}`}
                        <Show when={key().revoked}>
                          <Chip tone="coral">revoked</Chip>
                        </Show>
                      </strong>
                      <small>
                        {key().scopes.includes(SUPERSCOPE)
                          ? "all scopes"
                          : `${key().scopes.length} scope(s)`}{" "}
                        · created {formatDate(key().createdAt)} · last used{" "}
                        {formatRelative(key().lastUsedAt)}
                      </small>
                    </span>
                    <span class="trail">
                      <Show when={props.canManage && !key().revoked}>
                        <IconButton
                          label={`Edit ${key().name}`}
                          disabled={!scopes().length}
                          size="sm"
                          onClick={() => {
                            setEditing(editing()?.id === key().id ? null : key());
                            setEditName(key().name);
                            setEditSelected(selectionFromScopes(key().scopes, scopes()));
                          }}
                        >
                          <Pencil aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={`Revoke ${key().name}`}
                          size="sm"
                          danger
                          onClick={() =>
                            confirm({
                              title: "Revoke this key?",
                              danger: true,
                              confirmLabel: "Revoke key",
                              body: (
                                <p>
                                  Services using it lose access immediately. This cannot be undone.
                                </p>
                              ),
                              onConfirm: () => revoke.mutateAsync(key().id),
                            })
                          }
                        >
                          <Trash2 aria-hidden="true" />
                        </IconButton>
                      </Show>
                    </span>
                  </div>
                  <Show when={editing()?.id === key().id}>
                    <div class="row" style={{ display: "block" }}>
                      <div class="stack">
                        <Field label="Name">
                          <Input
                            value={editName()}
                            onInput={(event) => setEditName(event.currentTarget.value)}
                          />
                        </Field>
                        <ScopeSelector
                          catalog={scopes()}
                          selected={editSelected()}
                          onChange={setEditSelected}
                        />
                        <div class="form-foot">
                          <TextLink onClick={() => setEditing(null)}>Cancel</TextLink>
                          <Pill
                            tone="dark"
                            size="sm"
                            busy={update.isPending}
                            disabled={!scopes().length}
                            onClick={() => update.mutate(key())}
                          >
                            Save key
                          </Pill>
                        </div>
                      </div>
                    </div>
                  </Show>
                </>
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function TryoutLinkPanel(props: { appId: string; canManage: boolean }) {
  const invalidate = useInvalidate();
  const link = createQuery(() => ({
    queryKey: queryKeys.appTryout(props.appId),
    queryFn: () => appAPI.tryoutLink(props.appId),
  }));
  const linkData = useAuthScopedQuery(link, () => props.appId);
  const [scopes, setScopes] = createSignal<string[]>([]);
  const [seeded, setSeeded] = createSignal(false);
  createEffect(
    on(
      () => props.appId,
      () => {
        setScopes([]);
        setSeeded(false);
      },
      { defer: true },
    ),
  );
  createEffect(() => {
    if (linkData.data() && !seeded()) {
      setScopes(linkData.data()!.requestedScopes);
      setSeeded(true);
    }
  });
  const put = createMutation(() => ({
    mutationFn: (input: { enabled: boolean; rotate?: boolean }) =>
      appAPI.putTryoutLink(props.appId, {
        enabled: input.enabled,
        requestedScopes: scopes(),
        rotate: input.rotate,
      }),
    onSuccess: () => {
      toast.success("Tester link saved");
      void invalidate(queryKeys.appTryout(props.appId));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const locked = () => linkData.data()?.scopesLocked ?? false;
  const toggleScope = (scope: string, on: boolean) =>
    setScopes(on ? [...scopes(), scope] : scopes().filter((s) => s !== scope));
  return (
    <Show when={linkData.data()} fallback={<QueryFallback error={linkData.error} rows={2} />}>
      {(data) => (
        <div class="stack" style={{ gap: "20px" }}>
          <p class="muted small">
            One shareable link lets testers provision your app's Ditto memory in their own account
            before the app is published. Pre-request the permissions your app needs; testers still
            confirm each one.
          </p>
          <Show when={props.canManage}>
            <Switch
              checked={data().enabled}
              label="Tester link enabled"
              disabled={put.isPending}
              onChange={(on) => put.mutate({ enabled: on })}
            />
          </Show>
          <Show when={data().enabled && data().acceptURL}>
            <div class="url-line">
              <span class="method">LINK</span>
              <code>{data().acceptURL}</code>
              <span class="cluster">
                <CopyButton value={data().acceptURL} label="tester link" size="sm" />
                <Show when={props.canManage}>
                  <IconButton
                    label="Rotate link"
                    size="sm"
                    onClick={() =>
                      confirm({
                        title: "Rotate the tester link?",
                        confirmLabel: "Rotate",
                        body: (
                          <p>The current link stops working; share the new one with testers.</p>
                        ),
                        onConfirm: () => put.mutateAsync({ enabled: true, rotate: true }),
                      })
                    }
                  >
                    <RefreshCw aria-hidden="true" />
                  </IconButton>
                </Show>
              </span>
            </div>
          </Show>
          <div class="stack-sm">
            <span class="field-label">
              Pre-requested permissions
              {locked() ? " · locked after first redemption" : ""}
            </span>
            <Checkbox
              checked
              disabled
              label={scopeLabel("memories:read:app")}
              hint="Always granted — your app's own isolated memory."
              onChange={() => undefined}
            />
            <div class="grid-2">
              <For each={TRYOUT_SCOPES.filter((s) => s !== "memories:read:app")}>
                {(scope) => (
                  <Checkbox
                    checked={scopes().includes(scope)}
                    disabled={locked() || !props.canManage || put.isPending}
                    onChange={(on) => toggleScope(scope, on)}
                    label={scopeLabel(scope)}
                    hint={isMainScope(scope) ? "Sensitive: main-memory access" : scope}
                  />
                )}
              </For>
            </div>
            <Show when={props.canManage && !locked()}>
              <div class="form-foot">
                <Pill
                  tone="dark"
                  size="sm"
                  busy={put.isPending}
                  onClick={() => put.mutate({ enabled: data().enabled })}
                >
                  Save permissions
                </Pill>
              </div>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

function AppDittos(props: { app: AppResponse; companies: Company[]; canManage: boolean }) {
  const invalidate = useInvalidate();
  const graphs = createQuery(() => ({ queryKey: queryKeys.graphs, queryFn: graphAPI.listMine }));
  const graphData = useAuthScopedQuery(graphs, () => props.app.appID);
  const children = createMemo(() =>
    (graphData.data() ?? []).filter((g) => g.parentAppID === props.app.appID),
  );
  const [name, setName] = createSignal("");
  const create = createMutation(() => ({
    mutationFn: () => graphAPI.create({ name: name().trim(), parentAppID: props.app.appID }),
    onSuccess: () => {
      toast.success("Space created under this app");
      setName("");
      void invalidate(queryKeys.graphs);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <p class="muted small">
        An app owns Spaces: separate knowledge spaces with their own keys, all grouped under the
        app.
      </p>
      <Show when={props.canManage}>
        <div class="inline-form">
          <Field label="New space under this app" class="grow">
            <Input
              value={name()}
              placeholder="Customer FAQ"
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Pill
            tone="dark"
            busy={create.isPending}
            disabled={name().trim().length < 2}
            onClick={() => create.mutate()}
            style={{ height: "44px" }}
          >
            <Plus aria-hidden="true" /> Create
          </Pill>
        </div>
      </Show>
      <Show
        when={graphData.isReady()}
        fallback={<QueryFallback error={graphData.error} rows={2} />}
      >
        <Show
          when={children().length > 0}
          fallback={<p class="muted small">No Spaces under this app yet.</p>}
        >
          <div class="stack">
            <For each={children()}>
              {(graph) => (
                <GraphCard
                  graph={{
                    appID: graph.appID,
                    name: graph.name,
                    slug: graph.slug,
                    kind: graph.kind,
                    archived: graph.archived,
                    parentName: props.app.name,
                    role: "owner",
                  }}
                  companies={props.companies}
                  canManage={props.canManage}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export { Link2 };
