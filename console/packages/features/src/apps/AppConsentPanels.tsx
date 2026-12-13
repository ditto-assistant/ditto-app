import { createMutation } from "@tanstack/solid-query";
import { Link2, Unlink } from "lucide-solid";
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  type AppEndpoint,
  type AppEndpointBilling,
  type AppResponse,
  appAPI,
  consentScopeLabel,
  inferenceAPI,
  OAUTH_CONSENT_SCOPES,
  queryKeys,
} from "@heyditto/api-client";
import {
  Chip,
  CodeBlock,
  confirm,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  LoadingRows,
  Notice,
  Pill,
  Segmented,
  Select,
  Textarea,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { useAuthScopedQuery, useInvalidate } from "../hooks";
import { createQuery, getInferenceBase } from "@heyditto/console-core";

const RATIONALE_MAX = 280;

const BILLING_OPTIONS: ReadonlyArray<{ value: AppEndpointBilling; label: string }> = [
  { value: "user", label: "User pays" },
  { value: "sponsor", label: "You pay" },
];

export function billingLabel(billing: AppEndpointBilling) {
  return billing === "sponsor" ? "You pay" : "User pays";
}

function rationaleSeed(app: AppResponse): Record<string, string> {
  const out: Record<string, string> = {};
  for (const scope of OAUTH_CONSENT_SCOPES) out[scope] = app.consentRationale?.[scope] ?? "";
  return out;
}

/**
 * Per-scope "why we ask" copy the consent screen shows next to each
 * permission. Saved as a whole map; an empty reason drops the line.
 */
export function AppConsentRationale(props: {
  app: AppResponse;
  canManage: boolean;
  onSaved: () => void;
}) {
  const [draft, setDraft] = createSignal(rationaleSeed(props.app));
  const [seed, setSeed] = createSignal({
    appID: props.app.appID,
    values: rationaleSeed(props.app),
  });
  createEffect(
    on(
      () => ({ appID: props.app.appID, values: rationaleSeed(props.app) }),
      (current) => {
        const previous = seed();
        if (JSON.stringify(current) === JSON.stringify(previous)) return;
        const changedApp = current.appID !== previous.appID;
        const next = { ...draft() };
        for (const scope of OAUTH_CONSENT_SCOPES) {
          if (changedApp || next[scope] === previous.values[scope])
            next[scope] = current.values[scope] ?? "";
        }
        setDraft(next);
        setSeed(current);
      },
      { defer: true },
    ),
  );
  const dirty = createMemo(
    () => JSON.stringify(draft()) !== JSON.stringify(rationaleSeed(props.app)),
  );
  const overLimit = createMemo(() =>
    OAUTH_CONSENT_SCOPES.filter((scope) => (draft()[scope] ?? "").length > RATIONALE_MAX),
  );
  const save = createMutation(() => ({
    mutationFn: () => {
      const consentRationale: Record<string, string> = {};
      for (const scope of OAUTH_CONSENT_SCOPES)
        consentRationale[scope] = draft()[scope]?.trim() ?? "";
      return appAPI.update(props.app.appID, { consentRationale });
    },
    onSuccess: () => {
      toast.success("Consent copy saved");
      props.onSaved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="panel soft">
      <div class="panel-head">
        <h3>Consent screen copy</h3>
        <div class="cluster">
          <Show when={props.canManage}>
            <Pill
              tone="dark"
              size="sm"
              busy={save.isPending}
              disabled={!dirty() || overLimit().length > 0}
              onClick={() => save.mutate()}
            >
              Save copy
            </Pill>
          </Show>
        </div>
      </div>
      <div class="panel-body stack">
        <p class="tiny muted">
          When someone signs in with Ditto, each permission you request is listed with your reason
          for asking. Write one sentence per permission (up to {RATIONALE_MAX} characters). Leave a
          permission blank to show Ditto's default wording.
        </p>
        <div class="grid-2">
          <For each={OAUTH_CONSENT_SCOPES}>
            {(scope) => (
              <Field
                label={consentScopeLabel(scope)}
                hint={`${scope} · ${(draft()[scope] ?? "").length}/${RATIONALE_MAX}${
                  (draft()[scope] ?? "").length > RATIONALE_MAX ? " — too long" : ""
                }`}
              >
                <Textarea
                  rows={2}
                  value={draft()[scope] ?? ""}
                  disabled={!props.canManage}
                  placeholder={
                    scope === "credits:spend"
                      ? "We use your credits to run…"
                      : "Why do you need this?"
                  }
                  onInput={(event) => setDraft({ ...draft(), [scope]: event.currentTarget.value })}
                />
              </Field>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

/**
 * Router endpoints this app owns. App users reach them inference-only with the
 * app's OAuth token (model = slug) and can never see, edit or mint keys on
 * them; billing per endpoint decides whether the consenting user or the app
 * (sponsor) pays.
 */
export function AppEndpointsPanel(props: {
  app: AppResponse;
  companyId: string;
  canManage: boolean;
}) {
  const invalidate = useInvalidate();
  const attached = createQuery(() => ({
    queryKey: queryKeys.appEndpoints(props.app.appID),
    queryFn: () => appAPI.endpoints(props.app.appID),
  }));
  const attachedData = useAuthScopedQuery(attached, () => props.app.appID);
  const candidates = createQuery(() => ({
    queryKey: ["app-endpoint-candidates", props.companyId],
    queryFn: () => inferenceAPI.list(props.companyId),
    enabled: props.canManage,
  }));
  const candidatesData = useAuthScopedQuery(candidates, () => props.companyId);
  const [pick, setPick] = createSignal("");
  const [billing, setBilling] = createSignal<AppEndpointBilling>("user");
  const refresh = () => invalidate(queryKeys.appEndpoints(props.app.appID));
  const attachedIds = createMemo(
    () => new Set((attachedData.data()?.endpoints ?? []).map((e) => e.id)),
  );
  const options = createMemo(() =>
    (candidatesData.data()?.endpoints ?? [])
      .filter((e) => !attachedIds().has(e.id) && e.access?.manage !== false)
      .map((e) => ({ value: e.id, label: `${e.name || e.slug} · ${e.model}` })),
  );
  const attach = createMutation(() => ({
    mutationFn: () => appAPI.attachEndpoint(props.app.appID, pick(), billing()),
    onSuccess: () => {
      toast.success("Endpoint attached");
      setPick("");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const setMode = createMutation(() => ({
    mutationFn: (input: { endpoint: AppEndpoint; billing: AppEndpointBilling }) =>
      appAPI.setEndpointBilling(props.app.appID, input.endpoint.id, input.billing),
    onSuccess: (_, input) => {
      toast.success(`${input.endpoint.slug}: ${billingLabel(input.billing).toLowerCase()}`);
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const detach = createMutation(() => ({
    mutationFn: (endpoint: AppEndpoint) => appAPI.detachEndpoint(props.app.appID, endpoint.id),
    onSuccess: () => {
      toast.success("Endpoint detached");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const base = () => attachedData.data()?.baseUrl || `${getInferenceBase()}/v1`;
  const header = () => attachedData.data()?.onBehalfOfHeader || "X-Ditto-On-Behalf-Of";
  const first = () => attachedData.data()?.endpoints[0];
  return (
    <div class="panel soft">
      <div class="panel-head">
        <h3>App endpoints</h3>
      </div>
      <div class="panel-body stack">
        <p class="tiny muted">
          Attach Router endpoints your app calls on behalf of its users. Users call them with the
          app's access token (model = the endpoint slug) and never see or edit them. Per endpoint,
          choose whether the signed-in user's credits pay (they must have approved{" "}
          <span class="mono">credits:spend</span>) or your organization sponsors the calls.
        </p>
        <Show when={attachedData.data()} fallback={<QueryFallback error={attachedData.error} />}>
          {(data) => (
            <Show
              when={data().endpoints.length > 0}
              fallback={
                <EmptyState
                  title="No endpoints attached"
                  description="Create an endpoint under Router, then attach it here."
                />
              }
            >
              <div class="rows">
                <KeyedFor each={data().endpoints} by={(endpoint) => endpoint.id}>
                  {(endpoint) => (
                    <div class="row" data-testid={`app-endpoint-${endpoint().slug}`}>
                      <Chip tone={endpoint().appBilling === "sponsor" ? "blue" : "green"}>
                        {billingLabel(endpoint().appBilling)}
                      </Chip>
                      <div class="lead">
                        <strong>{endpoint().name || endpoint().slug}</strong>
                        <small class="mono">
                          {endpoint().slug} · {endpoint().model}
                          <Show when={endpoint().status !== "active"}> · {endpoint().status}</Show>
                        </small>
                      </div>
                      <Show when={props.canManage} fallback={<span />}>
                        <div class="trail">
                          <Segmented
                            label={`Billing for ${endpoint().slug}`}
                            value={endpoint().appBilling}
                            options={BILLING_OPTIONS}
                            onChange={(value) =>
                              setMode.mutate({ endpoint: endpoint(), billing: value })
                            }
                          />
                          <IconButton
                            label={`Detach ${endpoint().slug}`}
                            onClick={() =>
                              confirm({
                                title: `Detach ${endpoint().slug}?`,
                                confirmLabel: "Detach",
                                body: (
                                  <p>
                                    App users lose access immediately. The endpoint itself and its
                                    keys are kept.
                                  </p>
                                ),
                                onConfirm: () => detach.mutateAsync(endpoint()),
                              })
                            }
                          >
                            <Unlink aria-hidden="true" />
                          </IconButton>
                        </div>
                      </Show>
                    </div>
                  )}
                </KeyedFor>
              </div>
            </Show>
          )}
        </Show>
        <Show when={props.canManage}>
          <div class="inline-form">
            <Field label="Endpoint" class="grow">
              <Select
                value={pick()}
                placeholder={
                  options().length === 0
                    ? "No unattached endpoints you manage"
                    : "Choose an endpoint"
                }
                options={options()}
                disabled={options().length === 0}
                onChange={(event) => setPick(event.currentTarget.value)}
              />
            </Field>
            <Field label="Billing">
              <Select
                value={billing()}
                options={BILLING_OPTIONS}
                onChange={(event) => setBilling(event.currentTarget.value as AppEndpointBilling)}
              />
            </Field>
            <Pill
              tone="dark"
              size="sm"
              busy={attach.isPending}
              disabled={!pick()}
              onClick={() => attach.mutate()}
              style={{ height: "44px" }}
            >
              <Link2 aria-hidden="true" /> Attach
            </Pill>
          </div>
          <Show when={candidatesData.error()}>
            <Notice tone="coral" title="Could not list your endpoints">
              {errorMessage(candidatesData.error())}
            </Notice>
          </Show>
        </Show>
        <Show when={first()}>
          {(endpoint) => (
            <>
              <CodeBlock
                title="From the user's browser or device (their access token)"
                code={`curl ${base()}/chat/completions \\\n  -H "Authorization: Bearer $DITTO_USER_ACCESS_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${endpoint().slug}","messages":[{"role":"user","content":"Hello"}],"max_tokens":256}'`}
              />
              <CodeBlock
                title="From your server (your key, on behalf of a user)"
                code={`curl ${base()}/chat/completions \\\n  -H "Authorization: Bearer $DITTO_APP_ENDPOINT_KEY" \\\n  -H "${header()}: <ditto user id from the id_token sub>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${endpoint().slug}","messages":[{"role":"user","content":"Hello"}]}'`}
              />
              <p class="tiny muted">
                Ditto verifies the user id against the user's own consent, never the caller's
                say-so: a "User pays" endpoint answers 402 until that user has approved{" "}
                <span class="mono">credits:spend</span> for this app, and every receipt names the
                app, the endpoint and who paid.
              </p>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

/** The consent screen as a user will see it, read from the public profile. */
export function ConsentPreview(props: { appId: string }) {
  const profile = createQuery(() => ({
    queryKey: queryKeys.consentProfile(props.appId),
    queryFn: () => appAPI.consentProfile(props.appId),
  }));
  const data = useAuthScopedQuery(profile, () => props.appId);
  const scopes = createMemo(() =>
    OAUTH_CONSENT_SCOPES.filter((scope) => scope !== "openid" && scope !== "offline_access"),
  );
  return (
    <div class="panel soft">
      <div class="panel-head">
        <h3>Consent preview</h3>
      </div>
      <div class="panel-body stack">
        <p class="tiny muted">
          What a user sees when your app asks to sign in with Ditto. Branding comes from your
          listing, the reasons from the copy above, the endpoints from App endpoints.
        </p>
        <Show when={data.data()} fallback={<QueryFallback error={data.error} rows={4} />}>
          {(p) => (
            <div class="consent-preview" data-testid="consent-preview">
              <div class="cluster">
                <Show
                  when={p().iconUrl}
                  fallback={
                    <div class="avatar" aria-hidden="true">
                      {(p().name || "?").slice(0, 1).toUpperCase()}
                    </div>
                  }
                >
                  <img
                    src={p().iconUrl}
                    alt=""
                    width={40}
                    height={40}
                    style={{ "border-radius": "10px" }}
                  />
                </Show>
                <div>
                  <strong>{p().name || "Your app"}</strong> wants to access your Ditto account
                  <div class="tiny muted">
                    <Show when={p().ownerName}>by {p().ownerName} · </Show>
                    <Show
                      when={p().enabled}
                      fallback={<span class="danger-text">app disabled</span>}
                    >
                      enabled
                    </Show>
                  </div>
                </div>
              </div>
              <Show when={p().description}>
                <p class="small muted">{p().description}</p>
              </Show>
              <ul class="consent-preview-scopes">
                <For each={scopes()}>
                  {(scope) => (
                    <li>
                      <div>{consentScopeLabel(scope)}</div>
                      <div class="tiny muted">
                        {p().rationale[scope] || <em>Default wording — add your reason above</em>}
                      </div>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={p().endpoints.length > 0}>
                <div class="tiny muted">
                  Endpoints this app may call for you:{" "}
                  <For each={p().endpoints}>
                    {(e) => (
                      <Chip tone={e.billing === "sponsor" ? "blue" : "green"}>
                        {e.name || e.slug} · {billingLabel(e.billing)}
                      </Chip>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

function QueryFallback(props: { error: () => unknown; rows?: number }) {
  return (
    <Show when={props.error()} fallback={<LoadingRows rows={props.rows} />}>
      <Notice tone="coral" title="Could not load this data">
        {errorMessage(props.error())}
      </Notice>
    </Show>
  );
}
