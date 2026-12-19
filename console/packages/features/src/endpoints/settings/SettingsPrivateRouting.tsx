import { createMutation } from "@tanstack/solid-query";
import { createMemo, Show } from "solid-js";
import {
  companyInferenceAPI,
  inferenceAPI,
  personalKeysAPI,
  type InferenceEndpoint,
} from "@heyditto/api-client";
import {
  Checkbox,
  errorMessage,
  Field,
  Input,
  KeyedFor,
  Pill,
  Select,
  toast,
} from "@heyditto/console-ui";
import { ModelPicker } from "../../models/ModelPicker";
import type { SettingsPanelContext } from "./EndpointSettings";
import {
  privateRoutingError,
  routeIdentity,
  routeShare,
  type PrivateUpstreamRoute,
} from "./privateRouting";

type RoutingKey = { id: string; title: string; detail?: string; usable: boolean };

export function SettingsPrivateRouting(props: {
  context: SettingsPanelContext;
  keys: RoutingKey[];
  ready: boolean;
}) {
  const endpoint = props.context.endpoint;
  const draft = props.context.draft;
  const [policy, setPolicy] = draft.bind("privateRouting");
  const sourcesFor = (current: InferenceEndpoint, keys: RoutingKey[]) => {
    const selected = current.providerKeyIds ?? [];
    const entries = keys
      .filter((key) => key.usable && (selected.length === 0 || selected.includes(key.id)))
      .map((key) => ({
        id: `key:${key.id}`,
        title: `${key.title}${key.detail ? ` · ${key.detail.split(" · ")[0]}` : ""}`,
        route: { keyId: key.id },
      }));
    return [
      ...entries,
      ...(current.privateImpalaReviewAllowed === true
        ? [
            {
              id: "source:impala-review",
              title: "Impala · private Review source",
              route: { sourceId: "impala-review" as const },
            },
          ]
        : []),
    ];
  };
  const sources = createMemo(() => sourcesFor(endpoint(), props.keys));
  const allowed = () => new Set(sources().map((source) => source.id));
  const validation = () => privateRoutingError(policy(), allowed());
  const dirty = () => draft.dirtyKeys().includes("privateRouting");
  const savedBYOK = () => endpoint().billingMode === "byok";
  const change = (
    id: string,
    patch: Partial<
      Pick<PrivateUpstreamRoute, "weight" | "model" | "requestsPerMinute" | "fallbackOnly">
    >,
  ) =>
    setPolicy({
      ...policy(),
      routes: policy().routes.map((route) =>
        routeIdentity(route) === id ? { ...route, ...patch } : route,
      ),
    });
  const remove = (id: string) =>
    setPolicy({
      ...policy(),
      routes: policy().routes.filter((route) => routeIdentity(route) !== id),
    });
  const save = createMutation(() => ({
    mutationFn: async () => {
      if (endpoint().privateUpstreamRoutingAllowed !== true)
        throw new Error("Private routing is unavailable for this account.");
      const requestedEndpoint = endpoint();
      const submitted = structuredClone(policy());
      const problem = privateRoutingError(submitted, allowed());
      if (problem) throw new Error(problem);
      const fresh = await inferenceAPI.list(requestedEndpoint.companyId || undefined);
      const current = fresh.endpoints.find((row) => row.id === requestedEndpoint.id);
      if (!current || current.privateUpstreamRoutingAllowed !== true)
        throw new Error("Private routing is no longer available. Reload before saving.");
      if (submitted.enabled && current.billingMode !== "byok")
        throw new Error("Save full BYOK in Budget & billing before enabling this pool.");
      // Disabling must remain possible when a vault is unavailable or a key
      // has been removed. An enabled pool requires current scoped metadata.
      if (submitted.enabled) {
        const freshKeys: RoutingKey[] = current.companyId
          ? (await companyInferenceAPI.providerKeys(current.companyId)).keys.map((key) => ({
              id: key.id,
              title: key.catalogSlug || key.provider,
              usable: key.enabled,
            }))
          : (await personalKeysAPI.list()).map((key) => ({
              id: key.id,
              title: key.label || key.provider,
              usable: key.configured && key.enabled,
            }));
        const freshProblem = privateRoutingError(
          submitted,
          new Set(sourcesFor(current, freshKeys).map((source) => source.id)),
        );
        if (freshProblem) throw new Error(freshProblem);
      }
      return inferenceAPI.update(
        current.id,
        {
          privateUpstreamRouting: submitted,
        },
        { surface: "console" },
      );
    },
    onSuccess: () => {
      toast.success("Private upstream pool saved");
      props.context.onSaved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const disabled = () => props.context.disabled() || save.isPending;
  const choices = () =>
    sources().filter(
      (source) => !policy().routes.some((route) => routeIdentity(route) === source.id),
    );

  return (
    <fieldset class="span-2 key-sources" data-testid="private-upstream-routing">
      <legend>Private upstream pool</legend>
      <Checkbox
        label="Use weighted upstreams"
        checked={policy().enabled}
        disabled={disabled() || (!savedBYOK() && !policy().enabled)}
        onChange={(enabled) => setPolicy({ ...policy(), enabled })}
        hint="Available only to your pilot account. Your BYOK billing stays as saved."
      />
      <Show when={!savedBYOK()}>
        <p class="tiny muted">Save full BYOK above before enabling this pool.</p>
      </Show>
      <p class="tiny muted">
        Weights divide new sessions. Sessions keep their upstream until idle for 24 hours. A failed
        or capped upstream only moves when your failover policy allows it.
      </p>
      <Show when={endpoint().privateImpalaReviewAllowed === true}>
        <p class="tiny muted">
          The private Impala source serves Review calls only, with a shared ceiling of 200 requests
          per minute.
        </p>
      </Show>
      <KeyedFor each={policy().routes} by={routeIdentity}>
        {(row) => {
          const id = () => routeIdentity(row());
          return (
            <div class="stack-sm" data-testid="private-upstream-row" data-source={id()}>
              <div class="cluster">
                <strong>
                  {sources().find((source) => source.id === id())?.title ?? "Unavailable upstream"}
                </strong>
                <span class="tiny mono" data-testid="private-upstream-share">
                  {routeShare(row(), policy().routes)}
                  {row().fallbackOnly ? "" : " of new sessions"}
                </span>
                <Pill
                  tone="ghost"
                  disabled={disabled()}
                  onClick={() => remove(id())}
                  aria-label={`Remove ${sources().find((source) => source.id === id())?.title ?? "upstream"}`}
                >
                  Remove
                </Pill>
              </div>
              <Checkbox
                label="Fallback only"
                checked={row().fallbackOnly === true}
                disabled={disabled()}
                onChange={(checked) => change(id(), { fallbackOnly: checked || undefined })}
                hint="Use only when failover is enabled and the primary route cannot serve the request."
              />
              <div class="grid-2">
                <Field label="Weight" hint="Whole number from 1 to 100.">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    value={Number.isFinite(row().weight) ? row().weight : ""}
                    disabled={disabled()}
                    aria-label={`Weight for ${id()}`}
                    onInput={(event) =>
                      change(id(), {
                        weight:
                          event.currentTarget.value.trim() === ""
                            ? Number.NaN
                            : Number(event.currentTarget.value),
                      })
                    }
                  />
                </Field>
                <Field
                  label="Requests per minute"
                  hint={
                    row().sourceId
                      ? "Blank keeps the shared 200 RPM ceiling."
                      : "Optional shared limit for private pools using this key. Other traffic is not counted."
                  }
                >
                  <Input
                    type="number"
                    min={1}
                    max={row().sourceId ? 200 : 6000}
                    step={1}
                    value={row().requestsPerMinute ?? ""}
                    disabled={disabled()}
                    aria-label={`Requests per minute for ${id()}`}
                    onInput={(event) =>
                      change(id(), {
                        requestsPerMinute:
                          event.currentTarget.value === ""
                            ? undefined
                            : Number(event.currentTarget.value),
                      })
                    }
                  />
                </Field>
                <Show when={!row().sourceId}>
                  <Field
                    label="Upstream model"
                    hint="Optional alias for the model this connection expects. Applies to this upstream only."
                  >
                    <ModelPicker
                      value={row().model ?? ""}
                      label={`Upstream model for ${id()}`}
                      disabled={disabled()}
                      placeholder="Use the requested model"
                      onChange={(model) => change(id(), { model: model.trim() || undefined })}
                    />
                    <Show when={row().model}>
                      <button
                        type="button"
                        class="text-link"
                        disabled={disabled()}
                        onClick={() => change(id(), { model: undefined })}
                      >
                        Clear model override
                      </button>
                    </Show>
                  </Field>
                </Show>
              </div>
            </div>
          );
        }}
      </KeyedFor>
      <Field
        label="Add an upstream"
        hint="Choose a key from the saved selection above, or add a custom OpenAI-compatible connection in Provider keys."
      >
        <Select
          value=""
          disabled={
            disabled() || !props.ready || choices().length === 0 || policy().routes.length >= 16
          }
          aria-label="Add a private upstream"
          options={[
            {
              value: "",
              label: choices().length ? "Choose an upstream" : "No other upstreams available",
            },
            ...choices().map((source) => ({ value: source.id, label: source.title })),
          ]}
          onChange={(event) => {
            const source = sources().find((item) => item.id === event.currentTarget.value);
            if (source)
              setPolicy({
                ...policy(),
                routes: [...policy().routes, { ...source.route, weight: 1 }],
              });
          }}
        />
      </Field>
      <Show when={dirty() && validation()}>
        <p class="inline-error" role="alert">
          {validation()}
        </p>
      </Show>
      <div class="cluster">
        <Pill
          tone={dirty() ? "coral" : "ghost"}
          busy={save.isPending}
          disabled={
            disabled() ||
            (!props.ready && policy().enabled) ||
            !dirty() ||
            Boolean(validation()) ||
            (policy().enabled && !savedBYOK())
          }
          data-testid="save-private-upstream-routing"
          onClick={() => save.mutate()}
        >
          Save private pool
        </Pill>
        <span class="tiny muted">{dirty() ? "Unsaved pool changes" : "Pool saved"}</span>
      </div>
    </fieldset>
  );
}
