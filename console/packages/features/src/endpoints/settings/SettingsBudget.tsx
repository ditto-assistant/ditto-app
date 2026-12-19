import { createMutation } from "@tanstack/solid-query";
import { KeyRound, Share2 } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  type BillingMode,
  companyInferenceAPI,
  personalKeysAPI,
  providerLabel,
  queryKeys,
  SPEND_PERIODS,
  type SpendPeriod,
  spendPeriodLabel,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import {
  Checkbox,
  Field,
  LoadingRows,
  Notice,
  Pill,
  Select,
  toast,
  UsdInput,
} from "@heyditto/console-ui";
import { useInvalidate } from "../../hooks";
import {
  AddProviderKeyDialog,
  SharePersonalKeyDialog,
  useProviderCatalog,
} from "../../orgs/ProviderKeysPanels";
import { SettingsPrivateRouting } from "./SettingsPrivateRouting";
import type { SettingsPanelContext } from "./EndpointSettings";

/** A provider key the endpoint could draw from, whichever vault it lives in. */
type PickableKey = { id: string; title: string; detail: string; usable: boolean };

/**
 * The keys this endpoint's owner holds: the organization's vault for an
 * organization's endpoint (routing never reaches a member's own keys), the
 * caller's personal keys otherwise.
 */
function useOwnerKeys(companyId: () => string, endpointId: () => string) {
  const auth = useAuth();
  const catalog = useProviderCatalog();
  const vault = createQuery(() => ({
    queryKey: queryKeys.companyProviderKeys(companyId()),
    queryFn: () => companyInferenceAPI.providerKeys(companyId()),
    enabled: companyId() !== "",
  }));
  const personal = createQuery(() => ({
    queryKey: queryKeys.personalProviderKeys,
    queryFn: personalKeysAPI.list,
    enabled: companyId() === "",
  }));
  // Personal keys are the viewer's own, so the viewer is part of the scope: an
  // account switch must not show the previous account's labels and hints.
  const scope = () => `${auth.user()?.userID ?? ""}:${endpointId()}:${companyId()}`;
  const retainedVault = createRetainedQuery({ query: vault, scope });
  const retainedPersonal = createRetainedQuery({ query: personal, scope });
  const ready = () => (companyId() ? retainedVault.isReady() : retainedPersonal.isReady());
  const failed = () => (companyId() ? vault.isError : personal.isError) && !ready();
  const keys = createMemo<PickableKey[]>(() => {
    const entries = catalog.data;
    const off = " · turned off in Provider keys";
    if (companyId()) {
      return [...(retainedVault.data()?.keys ?? [])]
        .sort((a, b) => a.priority - b.priority || a.provider.localeCompare(b.provider))
        .map((key) => ({
          id: key.id,
          title: providerLabel(key.catalogSlug || key.provider, entries),
          detail:
            `ends ${key.keyHint} · ` +
            (key.source === "shared" ? "shared from a member" : "added to the organization") +
            (key.enabled ? "" : off),
          usable: key.enabled,
        }));
    }
    return (retainedPersonal.data() ?? [])
      .filter((key) => key.configured && key.id !== "")
      .map((key) => ({
        id: key.id,
        title: providerLabel(key.provider, entries) + (key.label ? ` · ${key.label}` : ""),
        detail: `ends ${key.keyHint}` + (key.enabled ? "" : off),
        usable: key.enabled,
      }));
  });
  return {
    catalog,
    keys,
    ready,
    failed,
    retry: () => void (companyId() ? vault.refetch() : personal.refetch()),
    /** Whether the caller may add keys where this endpoint looks for them. */
    canAdd: () => (companyId() ? (retainedVault.data()?.canManage ?? false) : true),
    personalKeys: () => retainedPersonal.data() ?? [],
  };
}

/**
 * What pays for this endpoint's requests, and how much it may spend.
 *
 * Billing used to be a three-way select (Ditto balance / my own keys / both)
 * that said nothing about *which* keys. It is now the plain question: which
 * keys may this endpoint draw from, and may Ditto's balance cover the rest.
 * The two answers map onto the stored pair without loss —
 *
 *   balance on,  no keys      → `ditto`
 *   balance on,  some keys    → `both`  (keys first, balance for the rest)
 *   balance off, some keys    → `byok`  (keys only: full bring-your-own-key)
 *
 * and `providerKeyIds` names the keys, with [] meaning every enabled key so a
 * key added later joins an all-keys endpoint without another save. "Balance
 * off, no keys" would refuse every request, so the controls never produce it.
 *
 * The reset period is disabled while there is no limit — a coupling that was
 * invisible when the two controls sat in unrelated cells of a twenty-field
 * grid, and reads as a broken dropdown.
 */
export function SettingsBudget(props: { context: SettingsPanelContext }) {
  const e = () => props.context.endpoint();
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const invalidate = useInvalidate();
  const [billing, setBilling] = draft.bind("billing");
  const [keyIds, setKeyIds] = draft.bind("keyIds");
  const [limit, setLimit] = draft.bind("limit");
  const [period, setPeriod] = draft.bind("period");
  const [adding, setAdding] = createSignal(false);
  const [sharing, setSharing] = createSignal(false);
  const companyId = () => e().companyId;
  const companyName = () =>
    props.context.companies.find((c) => c.id === companyId())?.name ?? "this organization";
  const owner = useOwnerKeys(companyId, () => e().id);

  const usable = createMemo(() => owner.keys().filter((key) => key.usable));
  const balance = () => billing() !== "byok";
  /** The usable keys the draft selects; [] stored means all of them. */
  const selected = createMemo(() => {
    if (billing() === "ditto") return [] as string[];
    const ids = keyIds();
    return usable()
      .map((key) => key.id)
      .filter((id) => ids.length === 0 || ids.includes(id));
  });
  /**
   * "Every key" ([] stored) is only ever chosen with Select all. Ticking each
   * box stores exactly those keys: the hint promises that "all" takes in keys
   * added later, and ticking boxes one by one is not a request for that.
   */
  const allKeys = () => billing() !== "ditto" && keyIds().length === 0;

  /**
   * Selected keys that are turned off in Provider keys. They have no checkbox
   * to keep them, so a change to the others carries them along: turning one
   * back on should find it still selected.
   */
  const parked = () => {
    const ids = keyIds();
    // On `ditto` the stored ids are dormant but kept, and [] there means none.
    const every = billing() !== "ditto" && ids.length === 0;
    return owner
      .keys()
      .filter((key) => !key.usable && (every || ids.includes(key.id)))
      .map((key) => key.id);
  };

  /** Write a key selection and the billing mode it implies, in one step. */
  const choose = (ids: string[], options: { all?: boolean; withBalance?: boolean } = {}) => {
    if (ids.length === 0) {
      // No keys: Ditto's balance is the only payer left. The stored ids are
      // left alone; with billing on `ditto` they route nothing.
      setBilling("ditto" as BillingMode);
      return;
    }
    setKeyIds(options.all ? [] : [...new Set([...ids, ...parked()])].sort());
    setBilling(((options.withBalance ?? balance()) ? "both" : "byok") as BillingMode);
  };
  const toggleKey = (id: string, on: boolean) =>
    choose(on ? [...selected(), id] : selected().filter((x) => x !== id));
  const toggleAll = (on: boolean) => choose(on ? usable().map((key) => key.id) : [], { all: true });
  const toggleBalance = (on: boolean) => {
    if (selected().length === 0) {
      // Only reachable from a saved `byok` whose keys have all gone: turning
      // the balance back on is the repair.
      if (on) setBilling("ditto" as BillingMode);
      return;
    }
    setBilling((on ? "both" : "byok") as BillingMode);
  };
  /** Saved as keys-only, but none of those keys can pay any more. */
  const stranded = () => !balance() && selected().length === 0;
  /**
   * A freshly added key joins the selection, unless the endpoint is already on
   * every key. Its list refetch may not have landed, so the id is written
   * directly rather than looked up among the loaded keys.
   */
  const selectAdded = (id: string) => {
    if (!id || allKeys()) return;
    choose([...selected(), id]);
  };

  const summary = () => {
    const payer = companyId() ? `${companyName()}'s Ditto credits` : "your Ditto balance";
    const n = selected().length;
    // No count once all are on: "all" also covers keys added later.
    const all = companyId() ? `all of ${companyName()}'s keys` : "all your keys";
    const keysText = allKeys() ? all : n === 1 ? "the selected key" : `the ${n} selected keys`;
    if (stranded()) return "Nothing can pay: choose a key, or turn on Ditto balance.";
    if (n === 0) return `Every request is paid from ${payer}.`;
    if (balance())
      return `Requests use ${keysText} first; ${payer} ${companyId() ? "pay" : "pays"} for models ${n === 1 ? "it can't" : "they can't"} serve.`;
    return `Full BYOK: only ${keysText} ${n === 1 ? "pays" : "pay"}. A request for a model ${n === 1 ? "it doesn't" : "none of them"} serve${n === 1 ? "" : "s"} is refused.`;
  };

  const addKey = createMutation(() => ({
    mutationFn: async (input: {
      provider: string;
      key: string;
      keyType: string;
      templateParams: Record<string, string>;
      baseUrlOverride: string;
    }) => {
      if (companyId()) {
        const added = await companyInferenceAPI.addProviderKey(companyId(), input);
        return added.id;
      }
      // A second key for a provider gets a label, so pasting one never
      // replaces the key other endpoints already route on.
      // The label must be new too: the upsert matches on provider and label.
      const labels = new Set(
        owner
          .personalKeys()
          .filter((key) => key.configured && key.provider === input.provider)
          .map((key) => key.label ?? ""),
      );
      let label = "";
      if (labels.has("")) {
        const base = (e().name.trim() || e().slug).slice(0, 64) || "Endpoint key";
        label = base;
        for (let n = 2; labels.has(label); n++) {
          const ending = ` (${n})`;
          label = base.slice(0, 64 - ending.length) + ending;
        }
      }
      const res = await personalKeysAPI.upsert({
        ...input,
        keyType: input.keyType || undefined,
        label,
      });
      return (
        (res.keys ?? []).find(
          (key) => key.provider === input.provider && (key.label ?? "") === label,
        )?.id ?? ""
      );
    },
    onSuccess: (id) => {
      toast.success("Key added");
      void invalidate(
        companyId() ? queryKeys.companyProviderKeys(companyId()) : queryKeys.personalProviderKeys,
      );
      selectAdded(id);
    },
  }));

  return (
    <div class="grid-2">
      <fieldset class="span-2 key-sources" data-testid="endpoint-key-sources">
        <legend>What pays for requests</legend>
        <Checkbox
          label="Ditto balance"
          checked={balance()}
          // Until the keys load, the selection reads as empty and a click would
          // rewrite a saved keys-only endpoint to balance-only.
          disabled={disabled() || !owner.ready() || (selected().length === 0 && balance())}
          onChange={toggleBalance}
          hint={
            stranded()
              ? "Off, and no usable key is selected: every request is refused."
              : selected().length === 0
                ? "Pays for every request until you choose a key below."
                : balance()
                  ? "Covers models the selected keys can't serve. Turn off for full BYOK."
                  : "Off: only the selected keys pay."
          }
        />
        <div class="key-sources-head">
          <strong>{companyId() ? `${companyName()}'s provider keys` : "Your provider keys"}</strong>
          <Show when={!disabled() && owner.canAdd()}>
            <div class="cluster">
              <Show when={companyId()}>
                <Pill
                  tone="ghost"
                  onClick={() => setSharing(true)}
                  data-testid="share-key-to-endpoint"
                >
                  <Share2 size={14} /> Use one of my keys
                </Pill>
              </Show>
              <Pill
                tone="ghost"
                onClick={() => setAdding(true)}
                data-testid="paste-key-to-endpoint"
              >
                <KeyRound size={14} /> Paste a new key
              </Pill>
            </div>
          </Show>
        </div>
        <Show
          when={owner.ready()}
          fallback={
            <Show when={owner.failed()} fallback={<LoadingRows rows={2} />}>
              <Notice tone="coral" title="Couldn't load the keys">
                Billing still shows what is saved.{" "}
                <button type="button" class="text-link" onClick={owner.retry}>
                  Try again
                </button>
              </Notice>
            </Show>
          }
        >
          <Show
            when={owner.keys().length > 0}
            fallback={
              <p class="tiny muted" data-testid="no-provider-keys">
                {companyId()
                  ? `${companyName()} has no provider keys yet${owner.canAdd() ? ". Paste one, or share one of yours." : "; an owner or admin can add one."}`
                  : "You have no provider keys yet. Paste one to bill a provider directly."}
              </p>
            }
          >
            <div class="key-list">
              <Show when={usable().length > 1}>
                <Checkbox
                  label="Select all"
                  hint="Keys added later are included too."
                  checked={allKeys()}
                  disabled={disabled() || (allKeys() && !balance())}
                  onChange={toggleAll}
                />
              </Show>
              <For each={owner.keys()}>
                {(key) => {
                  const on = () => selected().includes(key.id);
                  // With the balance off, the last key is what keeps the
                  // endpoint working; removing it means turning the balance on.
                  const locked = () => on() && !balance() && selected().length === 1;
                  return (
                    <Checkbox
                      label={key.title}
                      hint={
                        locked()
                          ? `${key.detail} · the only payer — turn on Ditto balance to remove it`
                          : key.detail
                      }
                      checked={on()}
                      disabled={disabled() || !key.usable || locked()}
                      onChange={(next) => toggleKey(key.id, next)}
                    />
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>
        <p class="tiny" data-testid="billing-summary" aria-live="polite">
          {summary()}
        </p>
      </fieldset>
      <Show when={e().privateUpstreamRoutingAllowed === true}>
        <SettingsPrivateRouting context={props.context} keys={owner.keys()} ready={owner.ready()} />
      </Show>
      <Field
        label="Spend limit (USD)"
        hint={limit() > 0 || limit() < 0 ? undefined : "0 clears the limit."}
      >
        <UsdInput
          usd={limit()}
          onUsd={(usd) => setLimit(usd ?? 0)}
          disabled={disabled()}
          aria-label="Endpoint spend limit in USD"
          // Dollars in, dollars shown: the credits equivalent read like a different unit.
          hideEquivalent
          aria-invalid={limit() < 0}
        />
        {limit() < 0 ? (
          <span class="inline-error" role="alert" data-testid="limit-negative">
            A spend limit can't be negative. Enter an amount, or 0 for no limit.
          </span>
        ) : null}
      </Field>
      <Field
        label="Limit resets"
        hint={limit() > 0 ? undefined : "Set a spend limit to choose when it resets."}
      >
        <Select
          value={period()}
          disabled={disabled() || limit() <= 0}
          onChange={(event) => setPeriod(event.currentTarget.value as SpendPeriod)}
          options={SPEND_PERIODS.map((p) => ({ value: p, label: spendPeriodLabel(p) }))}
        />
      </Field>
      <AddProviderKeyDialog
        open={adding()}
        scope={`${companyId()}:${e().id}`}
        catalog={owner.catalog.data ?? []}
        title={companyId() ? `Add a key to ${companyName()}` : "Add a provider key"}
        onClose={() => setAdding(false)}
        onSubmit={(input) => addKey.mutateAsync(input)}
      />
      <Show when={companyId()}>
        <SharePersonalKeyDialog
          open={sharing()}
          companyId={companyId()}
          companyName={companyName()}
          catalog={owner.catalog.data ?? []}
          onClose={() => {
            setSharing(false);
            void invalidate(queryKeys.companyProviderKeys(companyId()));
          }}
        />
      </Show>
    </div>
  );
}
