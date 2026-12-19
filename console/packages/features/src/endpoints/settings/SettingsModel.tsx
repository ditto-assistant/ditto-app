import { Trash2 } from "lucide-solid";
import { createMemo, createSignal, For, Index, Show } from "solid-js";
import {
  INFERENCE_MAX_ALIASES,
  providerCatalogAPI,
  queryKeys,
  type ModelMode,
  REASONING_CEILINGS,
  type ReasoningCeiling,
  reasoningCeilingLabel,
  ROUTING_MODES,
  type RoutingMode,
  routingModeLabel,
  splitProviderOptions,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery } from "@heyditto/console-core";
import { Field, IconButton, Input, Select, Switch, Textarea, TextLink } from "@heyditto/console-ui";
import { ModelPicker } from "../../models/ModelPicker";
import type { SettingsPanelContext } from "./EndpointSettings";

/** Which model actually runs, and how a requested id resolves to one. */
export function SettingsModel(props: { context: SettingsPanelContext; optionsError: string }) {
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const [model, setModel] = draft.bind("model");
  const [modelMode, setModelMode] = draft.bind("modelMode");
  const [routing, setRouting] = draft.bind("routing");
  const [failover, setFailover] = draft.bind("failover");
  const [reasoningCeiling, setReasoningCeiling] = draft.bind("reasoningCeiling");
  const [aliases, setAliases] = draft.bind("aliases");
  const [routes, setRoutes] = draft.bind("routes");
  const [providerOptions, setProviderOptions] = draft.bind("providerOptions");
  const [advancedOpen, setAdvancedOpen] = createSignal(false);
  const catalog = createQuery(() => ({
    queryKey: queryKeys.providerCatalog,
    queryFn: providerCatalogAPI.list,
  }));
  const retainedCatalog = createRetainedQuery({
    query: catalog,
    scope: () => props.context.endpoint().id,
  });
  const catalogData = retainedCatalog.data;
  const exclusionKey = "ditto_excluded_providers";
  const optionsObject = createMemo(() => {
    try {
      const value = JSON.parse(providerOptions().trim() || "{}");
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const excluded = value[exclusionKey];
      if (
        excluded !== undefined &&
        (!Array.isArray(excluded) || excluded.some((id: unknown) => typeof id !== "string"))
      )
        return null;
      return value as Record<string, unknown>;
    } catch {
      return null;
    }
  });
  const excluded = () => (optionsObject()?.[exclusionKey] as string[] | undefined) ?? [];
  const setExcluded = (values: string[]) => {
    const options = optionsObject();
    if (!options) return;
    setProviderOptions(JSON.stringify({ ...options, [exclusionKey]: values }, null, 2));
  };
  const providerLabel = (id: string) =>
    catalogData()?.find((p) => p.slug === id)?.displayName ?? id;

  /**
   * The prompt editors keep each harness's policy in providerOptions too. The
   * box above shows only the operator's keys — a harness system prompt in a
   * JSON textarea is a multi-thousand-character string nobody wants to scroll
   * past, and saving a copy of the bag that predates the prompt editor's last
   * write would revert it. They are named here so their absence is not a
   * mystery.
   */
  const harnessKeys = createMemo(
    () =>
      Object.keys(splitProviderOptions(props.context.endpoint().providerOptions).harness).length,
  );

  return (
    <div class="stack">
      <div class="grid-2">
        <Field
          label="Default model"
          hint="Used when a request names no model, the slug, or an unknown id."
        >
          <ModelPicker
            label="Default model"
            value={model()}
            disabled={disabled()}
            onChange={setModel}
            data-testid="endpoint-default-model"
          />
        </Field>
        <Field label="Unknown model ids">
          <Select
            value={modelMode()}
            disabled={disabled()}
            onChange={(event) => setModelMode(event.currentTarget.value as ModelMode)}
            options={[
              { value: "default", label: "Use the default model" },
              { value: "passthrough", label: "Pass through (claude-… → anthropic/…)" },
            ]}
          />
        </Field>
        <Field
          label="Routing"
          class="span-2"
          hint="How Ditto picks the provider for a model, using what it has measured across every call: time to first token, throughput, error rate and price."
        >
          <Select
            value={routing()}
            disabled={disabled()}
            onChange={(event) => setRouting(event.currentTarget.value as RoutingMode)}
            options={ROUTING_MODES.map((mode) => ({ value: mode, label: routingModeLabel(mode) }))}
          />
        </Field>
        <Field
          label="Reasoning ceiling"
          class="span-2"
          hint="The most reasoning any request on this endpoint can use, on every model. A request asking for more runs at the highest level the model supports below the ceiling and gets a normal response. On an organization endpoint, only owners and admins can change it."
        >
          <Select
            value={reasoningCeiling()}
            disabled={disabled()}
            data-testid="endpoint-reasoning-ceiling"
            onChange={(event) =>
              setReasoningCeiling(event.currentTarget.value as ReasoningCeiling | "")
            }
            options={[
              { value: "", label: reasoningCeilingLabel("") },
              ...REASONING_CEILINGS.map((ceiling) => ({
                value: ceiling,
                label: reasoningCeilingLabel(ceiling),
              })),
            ]}
          />
        </Field>
      </div>
      <div class="stack-sm" data-testid="endpoint-failover-settings">
        <Switch
          checked={failover().enabled}
          disabled={disabled()}
          label="Allow failover"
          hint="Off by default. Stay on the original provider when it stalls. Switching can charge you to refill the prompt cache."
          onChange={(enabled) => {
            const current = failover();
            // A blank/invalid in-progress limit must not erase the saved cap
            // or prevent the operator from turning failover off.
            const restoreCap =
              !enabled &&
              (!Number.isFinite(current.maxCostUsd) ||
                current.maxCostUsd < 0.000001 ||
                current.maxCostUsd > 1_000_000);
            setFailover({
              ...current,
              enabled,
              maxCostUsd: restoreCap
                ? (props.context.endpoint().failover?.maxCostUsd ?? 0)
                : current.maxCostUsd,
            });
          }}
        />
        <Show when={failover().enabled}>
          <div class="grid-2">
            <Field
              label="Fallback model"
              hint="Leave empty to keep the same model. A cheaper model can reduce the cache refill cost."
            >
              <ModelPicker
                label="Fallback model"
                value={failover().model}
                disabled={disabled()}
                onChange={(model) => setFailover({ ...failover(), model })}
              />
              <Show when={failover().model}>
                <TextLink
                  disabled={disabled()}
                  onClick={() => setFailover({ ...failover(), model: "" })}
                >
                  Use the same model
                </TextLink>
              </Show>
            </Field>
            <Field
              label="Fallback request limit (USD)"
              hint="Required. Bounds the cold-cache quote, including output, across fallback attempts in each request. Unknown or higher costs stop the request."
            >
              <Input
                type="number"
                min="0.000001"
                max="1000000"
                step="0.01"
                aria-label="Fallback request limit (USD)"
                value={Number.isFinite(failover().maxCostUsd) ? failover().maxCostUsd : ""}
                disabled={disabled()}
                onInput={(event) =>
                  setFailover({
                    ...failover(),
                    maxCostUsd:
                      event.currentTarget.value.trim() === ""
                        ? Number.NaN
                        : Number(event.currentTarget.value),
                  })
                }
              />
            </Field>
          </div>
          <p class="tiny muted">
            After switching, this session stays on the fallback provider and model, including
            compaction requests, to reuse its cache.
          </p>
          <Show
            when={
              !Number.isFinite(failover().maxCostUsd) ||
              failover().maxCostUsd < 0.000001 ||
              failover().maxCostUsd > 1_000_000
            }
          >
            <p class="inline-error" role="alert">
              Set a request limit from 0.000001 to 1,000,000 before enabling failover. Zero never
              means unlimited.
            </p>
          </Show>
        </Show>
      </div>
      <div class="stack-sm">
        <Field
          label="Excluded providers"
          hint="These providers will never receive requests from this endpoint, including fallbacks and requests using your own keys. If no allowed provider can serve a model, the request fails."
        >
          <Select
            value=""
            aria-label="Exclude a provider"
            disabled={disabled() || !optionsObject() || !catalogData()}
            options={[
              { value: "", label: "Choose a provider to exclude" },
              ...(catalogData() ?? [])
                .filter((p) => p.category === "llm" && p.registry && !excluded().includes(p.slug))
                .map((p) => ({ value: p.slug, label: p.displayName })),
            ]}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value && !excluded().includes(value)) setExcluded([...excluded(), value]);
              event.currentTarget.value = "";
            }}
          />
        </Field>
        <For each={excluded()}>
          {(id) => (
            <div class="between">
              <span>{providerLabel(id)}</span>
              <TextLink
                disabled={disabled() || !optionsObject()}
                aria-label={`Allow ${providerLabel(id)} again`}
                onClick={() => setExcluded(excluded().filter((value) => value !== id))}
              >
                Remove exclusion
              </TextLink>
            </div>
          )}
        </For>
        <Show when={catalog.isError}>
          <p class="inline-error">Provider list could not be loaded.</p>
          <TextLink onClick={() => void catalog.refetch()}>Retry provider list</TextLink>
        </Show>
        <Show when={!optionsObject()}>
          <p class="inline-error">Fix the provider options JSON before changing exclusions.</p>
        </Show>
      </div>
      <PairEditor
        label="Aliases"
        noun="alias"
        hint={`Extra model names this endpoint answers to (max ${INFERENCE_MAX_ALIASES}). Each maps to a provider model id.`}
        pairs={aliases}
        set={setAliases}
        keyPlaceholder="fast"
        valuePlaceholder="Choose the model it runs"
        max={INFERENCE_MAX_ALIASES}
        disabled={disabled()}
      />
      <PairEditor
        label="Model routes"
        noun="model route"
        hint="Requested model id exactly as a harness sends it → the provider model to run. Checked before aliases."
        pairs={routes}
        set={setRoutes}
        keyPlaceholder="claude-opus-4-1"
        valuePlaceholder="Choose the model it runs"
        disabled={disabled()}
      />
      <div class="stack-sm">
        <div class="between">
          <span class="field-label">Provider options (JSON)</span>
          <TextLink onClick={() => setAdvancedOpen(!advancedOpen())}>
            {advancedOpen() ? "Hide" : "Show"}
          </TextLink>
        </div>
        <Show when={advancedOpen()}>
          <p class="tiny muted">
            Provider defaults and endpoint routing options, e.g. {'{"temperature": 0.2}'}.
          </p>
          <Textarea
            mono
            rows={4}
            value={providerOptions()}
            disabled={disabled()}
            aria-label="Provider options (JSON)"
            aria-invalid={Boolean(props.optionsError)}
            onInput={(event) => setProviderOptions(event.currentTarget.value)}
          />
          <Show when={harnessKeys() > 0}>
            <p class="tiny muted">
              {harnessKeys()} key{harnessKeys() === 1 ? "" : "s"} set by Behavior › Prompt are not
              shown here and are preserved when this saves.
            </p>
          </Show>
          <Show when={props.optionsError}>
            <p class="inline-error">{props.optionsError}</p>
          </Show>
        </Show>
      </div>
    </div>
  );
}

function PairEditor(props: {
  label: string;
  /** Singular, for the add button. */
  noun: string;
  hint: string;
  pairs: () => Array<[string, string]>;
  set: (value: Array<[string, string]>) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  max?: number;
  disabled: boolean;
}) {
  return (
    <div class="stack-sm">
      <span class="field-label">{props.label}</span>
      <p class="tiny muted">{props.hint}</p>
      {/*
        Index, not For: every keystroke replaces the edited pair with a new
        tuple, and For keys rows by identity, so it remounted the row and the
        name input lost focus after each character.
      */}
      <Index each={props.pairs()}>
        {(pair, index) => (
          <div class="inline-form" style={{ "flex-wrap": "nowrap" }}>
            <Input
              mono
              style={{ flex: "1 1 0", "min-width": "0" }}
              value={pair()[0]}
              disabled={props.disabled}
              placeholder={props.keyPlaceholder}
              aria-label={`${props.label} name`}
              onInput={(event) =>
                props.set(
                  props
                    .pairs()
                    .map((p, i) => (i === index ? [event.currentTarget.value, p[1]] : p)),
                )
              }
            />
            <span class="muted">→</span>
            <div style={{ flex: "1.6 1 0", "min-width": "0" }}>
              <ModelPicker
                compact
                label={`${props.label} target`}
                placeholder={props.valuePlaceholder}
                value={pair()[1]}
                disabled={props.disabled}
                onChange={(next) =>
                  props.set(props.pairs().map((p, i) => (i === index ? [p[0], next] : p)))
                }
              />
            </div>
            <IconButton
              label={`Remove ${pair()[0] || "entry"}`}
              disabled={props.disabled}
              onClick={() => props.set(props.pairs().filter((_, i) => i !== index))}
            >
              <Trash2 aria-hidden="true" />
            </IconButton>
          </div>
        )}
      </Index>
      <TextLink
        disabled={props.disabled || (props.max !== undefined && props.pairs().length >= props.max)}
        onClick={() => props.set([...props.pairs(), ["", ""]])}
      >
        + Add {props.noun}
      </TextLink>
    </div>
  );
}
