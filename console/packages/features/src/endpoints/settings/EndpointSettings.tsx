import { createMutation } from "@tanstack/solid-query";
import { createSignal, For, Show } from "solid-js";
import {
  type Company,
  endpointUpdatePatch,
  type InferenceEndpoint,
  type InferenceEndpointInput,
  inferenceAPI,
  splitProviderOptions,
} from "@heyditto/api-client";
import { errorMessage, Notice, Pill, toast } from "@heyditto/console-ui";
import { createEndpointDraft } from "../createEndpointDraft";
import {
  endpointSettingsFields,
  SETTINGS_FIELD_INPUT,
  type SettingsFieldKey,
} from "./endpointSettingsFields";
import { EndpointManagers } from "../EndpointManagers";
import { EndpointSubagents } from "../EndpointSubagents";
import { EndpointTraffic } from "../EndpointTraffic";
import { PRIVATE_ROUTING_OPTION } from "./privateRouting";
import { SettingsPrivateRoutingProbe } from "./SettingsPrivateRoutingProbe";
import { SettingsBudget } from "./SettingsBudget";
import { SettingsAttribution, SettingsIdentity } from "./SettingsIdentity";
import { SettingsModel } from "./SettingsModel";
import { SettingsPrivacy } from "./SettingsPrivacy";
import { SettingsRecall, SettingsRuntime } from "./SettingsRuntime";

export type EndpointSettingsDraft = ReturnType<typeof createEndpointSettingsDraft>;

export type EndpointSettingsPanel = {
  id: string;
  title: string;
  description: string;
  keys: SettingsFieldKey[];
};

/**
 * The settings panels. Each tab section of the endpoint page renders the ones
 * that answer its question (`panels` on `EndpointSettings`), so a panel's id
 * is also its `#endpoint-settings-<id>` anchor — the Settings tab that used to
 * hold them all is gone, and links to its anchors are resolved to the section
 * that holds the panel now (`resolveEndpointPlace`).
 *
 * Grouped by the question being answered rather than by data type, which is
 * why the spend limit and the period it resets on are together (one disables
 * the other, and that coupling is invisible when they sit in unrelated cells
 * of a two-column grid) and why per-request routing sits beside the model it
 * overrides.
 */
export const ENDPOINT_SETTINGS_PANELS: EndpointSettingsPanel[] = [
  {
    id: "model",
    title: "Model & routing",
    description: "Which model actually runs, and how a requested id resolves to one.",
    keys: [
      "model",
      "modelMode",
      "routing",
      "reasoningCeiling",
      "failover",
      "aliases",
      "routes",
      "providerOptions",
    ],
  },
  {
    id: "requests",
    title: "Background requests",
    description:
      "Send background requests — thread titles, classifiers, compactions — to a cheaper model than the main chat.",
    // Routes save as they are picked, like the privacy switches.
    keys: [],
  },
  {
    id: "subagents",
    title: "Sub-agent routes",
    description:
      "Run a coding harness's sub-agents on a different model than the session that started them.",
    keys: [],
  },
  {
    id: "recall",
    title: "Recall",
    description: "Whether memories are injected into each request, and how many.",
    keys: ["depth"],
  },
  {
    id: "runtime",
    title: "Advanced runtime",
    description: "Tool rounds, code mode, context compaction and tool-call streaming.",
    keys: ["rounds", "compaction", "speculative", "granularity"],
  },
  {
    id: "budget",
    title: "Budget & billing",
    description:
      "Which keys and balance pay, and how much this endpoint may spend before it stops.",
    keys: ["billing", "keyIds", "limit", "period"],
  },
  {
    id: "attribution",
    title: "Usage attribution",
    description: "Which service account this endpoint's usage is reported under.",
    keys: ["serviceAccountId"],
  },
  {
    id: "privacy",
    title: "Data & recording",
    description: "What this endpoint keeps a copy of. Every switch applies immediately.",
    // No batched fields: switches write themselves, so this panel has no Save.
    keys: [],
  },
  {
    id: "identity",
    title: "Name & organization",
    description: "What this endpoint is called, and which organization owns it.",
    keys: ["name", "companyId"],
  },
];

export type EndpointSettingsPanelId =
  | "model"
  | "requests"
  | "subagents"
  | "recall"
  | "runtime"
  | "budget"
  | "attribution"
  | "privacy"
  | "identity";

/**
 * The settings edit state, created by the detail shell rather than by the
 * panels.
 *
 * Switching to Keys and back used to dispose the panels and every draft in
 * them. The first fix for that was a confirm-before-leaving dialog, which
 * fires on one typed character and is a worse answer than simply not losing
 * the edit: the draft outlives the tab, so coming back finds the work where it
 * was left.
 */
export function createEndpointSettingsDraft(endpoint: () => InferenceEndpoint) {
  return createEndpointDraft(
    () => endpointSettingsFields(endpoint()),
    () => endpoint().id,
  );
}

export type SettingsPanelContext = {
  endpoint: () => InferenceEndpoint;
  companies: Company[];
  draft: EndpointSettingsDraft;
  disabled: () => boolean;
  onSaved: () => void;
};

/**
 * The endpoint's settings, as self-saving sections.
 *
 * This was one form of 21 controls behind a single Save button, which had two
 * costs. A person editing one field submitted a write built from every other
 * field's current draft — the shape of ditto-assistant/backend#2629 — and on a
 * phone the button sat up to twenty fields below whatever was being edited.
 * Each panel now sends a patch that can only contain its own fields, and
 * carries its own Save.
 *
 * Panels rather than nested tabs: a tab hides fields behind a second click and
 * breaks the browser's own find-in-page, which is how people locate a setting
 * they half remember. `PromptStudio` does nest tabs, but for switching between
 * views of one thing, which is a different job.
 */
export function EndpointSettings(props: {
  endpoint: InferenceEndpoint;
  companies: Company[];
  canManage: boolean;
  onSaved: () => void;
  /** Owned by the detail shell so edits survive a trip to another tab. */
  draft: EndpointSettingsDraft;
  /** Which panels this section shows, in this order; every panel by default. */
  panels?: readonly EndpointSettingsPanelId[];
  /** Inside a dialog that already names the panel: no repeated heading. */
  bare?: boolean;
}) {
  const draft = props.draft;
  const [savingPanels, setSavingPanels] = createSignal<string[]>([]);
  const [optionsError, setOptionsError] = createSignal("");

  /**
   * Everything the named fields say, reduced to what actually differs from the
   * loaded row. A field restated in a PATCH is a real write even when it is
   * unchanged, so the diff is not an optimisation.
   */
  const patchFor = (keys: SettingsFieldKey[], endpoint: InferenceEndpoint) => {
    const input: InferenceEndpointInput = {};
    for (const key of keys) {
      if (key === "providerOptions") continue;
      Object.assign(
        input,
        (SETTINGS_FIELD_INPUT[key] as (v: unknown, e: InferenceEndpoint) => InferenceEndpointInput)(
          draft.value(key),
          endpoint,
        ),
      );
    }
    return endpointUpdatePatch(endpoint, input);
  };

  /**
   * providerOptions is the one field that cannot be built from the draft
   * alone.
   *
   * Behavior › Prompt keeps each harness's prompt policy in the same bag,
   * and a PATCH replaces the bag wholesale. Sending the text box's parsed
   * object would drop whichever prompt keys the box was seeded before. So the
   * row is re-read at save time and the prompt keys are taken from that read,
   * with the operator's keys taken from the box — which is also how the prompt
   * editor writes, in the other direction.
   */
  const providerOptionsPatch = async (endpoint: InferenceEndpoint) => {
    const original = JSON.parse(draft.original("providerOptions") || "{}") as Record<
      string,
      unknown
    >;
    let own: Record<string, unknown>;
    try {
      const text = draft.value("providerOptions").trim();
      own = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      if (own === null || typeof own !== "object" || Array.isArray(own)) throw new Error("shape");
      setOptionsError("");
    } catch {
      setOptionsError("Provider options must be a JSON object.");
      throw new Error("Provider options must be a JSON object.");
    }
    const fresh = await inferenceAPI.list(endpoint.companyId || undefined);
    const current = fresh.endpoints.find((e) => e.id === endpoint.id);
    // Falling back to the cached row would write a bag read minutes ago, which
    // is the lost update this re-read exists to prevent. An endpoint that has
    // vanished from its own scope is a reason to stop, not to guess.
    if (!current)
      throw new Error(
        "This endpoint is no longer visible in its workspace, so its current settings could not be read. Reload before saving.",
      );
    const { harness } = splitProviderOptions(current.providerOptions);
    // The server preserves an omitted private policy under its row lock.
    // Echoing even a fresh snapshot here could revert a simultaneous pool edit.
    delete own[PRIVATE_ROUTING_OPTION];
    // The reasoning ceiling is a typed field the box never shows, and the
    // server keeps it when the bag omits it. A copy pasted into the box is
    // dropped, so the select stays its only source, and the stored bag is
    // compared without it, or every save of this panel on an endpoint with a
    // ceiling would rewrite the bag.
    delete own.ditto_reasoning_ceiling;
    delete own.ditto_failover;
    // Preserve options introduced while the editor was open. A key the
    // operator saw and removed from the JSON must still be deleted.
    const concurrent = Object.fromEntries(
      Object.entries(current.providerOptions ?? {}).filter(
        ([key]) =>
          !Object.hasOwn(original, key) &&
          ![PRIVATE_ROUTING_OPTION, "ditto_failover", "ditto_reasoning_ceiling"].includes(key),
      ),
    );
    const { ditto_reasoning_ceiling: _ceiling, ...storedOptions } = current.providerOptions ?? {};
    return endpointUpdatePatch(
      { ...current, providerOptions: storedOptions },
      {
        providerOptions: {
          ...concurrent,
          ...own,
          ...harness,
        },
      },
    );
  };

  const save = createMutation(() => ({
    mutationFn: async (panel: EndpointSettingsPanel) => {
      const endpoint = props.endpoint;
      const patch = patchFor(panel.keys, endpoint);
      if (panel.keys.includes("providerOptions") && draft.dirtyKeys().includes("providerOptions")) {
        Object.assign(patch, await providerOptionsPatch(endpoint));
      }
      // A non-positive limit means "unlimited" on the server, so a negative
      // entry would silently remove the cap; the field shows why it is refused.
      if (typeof patch.spendLimitTokens === "number" && patch.spendLimitTokens < 0)
        throw new Error("A spend limit can't be negative. Enter an amount, or 0 for no limit.");
      if (patch.failover) {
        const { enabled, maxCostUsd } = patch.failover;
        if (!Number.isFinite(maxCostUsd) || maxCostUsd < 0 || maxCostUsd > 1_000_000)
          throw new Error("Fallback request limit must be a number between 0 and 1,000,000.");
        if (enabled && maxCostUsd < 0.000001)
          throw new Error("Set a positive fallback request limit before enabling failover.");
      }
      if (Object.keys(patch).length === 0) return null;
      // Without the surface header the audit log records a person editing in
      // the console as `source: "api"`, which is the distinction it exists to
      // draw. The prompt editor already sends it.
      return inferenceAPI.update(endpoint.id, patch, { surface: "console" });
    },
    onSuccess: (result, panel) => {
      toast.success(result ? `${panel.title} saved` : "No changes to save");
      if (result) props.onSaved();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  const context: SettingsPanelContext = {
    endpoint: () => props.endpoint,
    companies: props.companies,
    draft,
    disabled: () => !props.canManage,
    onSaved: props.onSaved,
  };

  const shown = () =>
    props.panels
      ? props.panels.flatMap((id) => ENDPOINT_SETTINGS_PANELS.filter((panel) => panel.id === id))
      : ENDPOINT_SETTINGS_PANELS;

  const panelDirty = (panel: EndpointSettingsPanel) =>
    draft.dirtyKeys().some((key) => panel.keys.includes(key));

  return (
    <div class="endpoint-settings">
      <div class="stack endpoint-settings-panels">
        <Show when={!props.canManage}>
          <Notice tone="paper" title="Read-only access">
            You can see this endpoint's settings, but only an owner, an admin, or someone with
            manage access on the endpoint can change them. Ask one of them to change a limit or the
            model. <EndpointManagers endpoint={props.endpoint} />
          </Notice>
        </Show>
        <For each={shown()}>
          {(panel) => (
            <section class="panel" id={`endpoint-settings-${panel.id}`}>
              <Show when={!props.bare}>
                <header class="panel-head">
                  <div class="stack-sm">
                    <h3>{panel.title}</h3>
                    <p class="tiny muted">{panel.description}</p>
                  </div>
                </header>
              </Show>
              <div class="panel-body">
                <Show when={panel.id === "identity"}>
                  <SettingsIdentity context={context} />
                </Show>
                <Show when={panel.id === "model"}>
                  <SettingsModel context={context} optionsError={optionsError()} />
                </Show>
                <Show when={panel.id === "budget"}>
                  <SettingsBudget context={context} />
                  <SettingsPrivateRoutingProbe
                    endpoint={props.endpoint}
                    canManage={props.endpoint.access?.manage ?? props.canManage}
                  />
                </Show>
                <Show when={panel.id === "recall"}>
                  <SettingsRecall context={context} />
                </Show>
                <Show when={panel.id === "runtime"}>
                  <SettingsRuntime context={context} />
                </Show>
                <Show when={panel.id === "attribution"}>
                  <SettingsAttribution context={context} />
                </Show>
                <Show when={panel.id === "subagents"}>
                  <EndpointSubagents
                    endpoint={props.endpoint}
                    canManage={props.endpoint.access?.manage ?? props.canManage}
                  />
                </Show>
                <Show when={panel.id === "privacy"}>
                  <SettingsPrivacy context={context} />
                </Show>
                <Show when={panel.id === "requests"}>
                  <EndpointTraffic
                    endpoint={props.endpoint}
                    canManage={props.endpoint.access?.manage ?? props.canManage}
                    variant="settings"
                  />
                </Show>
              </div>
              <Show when={props.canManage && panel.keys.length > 0}>
                <footer class="panel-foot">
                  <span class="tiny muted">{panelDirty(panel) ? "Unsaved changes" : "Saved"}</span>
                  {/* Primary only while there is something to save. */}
                  <Pill
                    tone={panelDirty(panel) ? "coral" : "ghost"}
                    busy={savingPanels().includes(panel.id)}
                    onClick={() => {
                      if (savingPanels().includes(panel.id)) return;
                      setSavingPanels((ids) => [...ids, panel.id]);
                      const release = () =>
                        setSavingPanels((ids) => ids.filter((id) => id !== panel.id));
                      void save.mutateAsync(panel).then(release, release);
                    }}
                  >
                    Save {panel.title.toLowerCase()}
                  </Pill>
                </footer>
              </Show>
            </section>
          )}
        </For>
      </div>
    </div>
  );
}
