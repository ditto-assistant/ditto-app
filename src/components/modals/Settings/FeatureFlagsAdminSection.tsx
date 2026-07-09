import {
  createMutation,
  createQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { createEffect, createSignal, For, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { UsernameAutocomplete } from "@/components/UsernameAutocomplete"
import {
  type AdminFeatureFlag,
  deleteFeatureFlagOverride,
  type FeatureFlagOverride,
  listAdminFeatureFlags,
  setFeatureFlagOverride,
  updateFeatureFlag,
} from "@/api/features"
import { useCompanySearch } from "@/hooks/useAppStore"
import { getErrorMessage } from "@/types/errors"

// Human-friendly label for an override row: prefer the backend's display
// enrichment (@username/email for users, name/slug for companies) and fall
// back to the raw subjectId for old rows without it.
function overrideLabel(o: FeatureFlagOverride): string {
  if (o.subjectType === "user") {
    if (o.username) return `@${o.username}`
    return o.email || o.subjectId
  }
  if (o.subjectType === "domain") return `@${o.subjectId} (everyone)`
  if (o.name) return o.slug ? `${o.name} (${o.slug})` : o.name
  return o.slug || o.subjectId
}

// FeatureFlagsAdminSection is the OmniAura-staff control panel for the gradual
// rollout: per-flag global toggle + rollout % + min-tier, and per-user/company
// override pins. Rendered inside the omniaura-only Admin tab; the backend also
// gates these endpoints to staff admins.
export default function FeatureFlagsAdminSection() {
  const queryClient = useQueryClient()
  const flagsQuery = createQuery(() => ({
    queryKey: ["adminFeatureFlags"],
    queryFn: async () => {
      const r = await listAdminFeatureFlags()
      if (r.err) throw r.err
      return r.ok
    },
  }))
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["adminFeatureFlags"] })
  const [stableFlags, setStableFlags] = createStore<AdminFeatureFlag[]>([])

  createEffect(() => {
    if (flagsQuery.isLoading || flagsQuery.isPending) return
    setStableFlags(
      reconcile(flagsQuery.data?.flags ?? [], { key: "key", merge: true })
    )
  })

  const flags = () => stableFlags

  return (
    <div class="space-y-3">
      <div>
        <h4 class="text-sm font-medium">Feature flags</h4>
        <p class="text-xs text-muted-foreground">
          Gradual rollout controls. Verified @omniaura.ai staff always see every
          feature; these settings govern everyone else. Changes take effect
          within a minute.
        </p>
      </div>
      <Show
        when={!flagsQuery.isLoading && !flagsQuery.isPending}
        fallback={<p class="text-xs text-muted-foreground">Loading…</p>}
      >
        <Show when={flagsQuery.isError}>
          <p class="text-xs text-destructive">
            Failed to load feature flags:{" "}
            {getErrorMessage(flagsQuery.error) || "unknown error"}
          </p>
        </Show>
        <For each={flags()}>
          {(flag) => <FlagRow flag={flag} onChange={invalidate} />}
        </For>
      </Show>
    </div>
  )
}

function FlagRow(props: { flag: AdminFeatureFlag; onChange: () => void }) {
  const [enabled, setEnabled] = createSignal(props.flag.enabled)
  const [rollout, setRollout] = createSignal(props.flag.rolloutPct)
  const [minTier, setMinTier] = createSignal(props.flag.minPlanTier)
  let lastSynced = {
    enabled: props.flag.enabled,
    rolloutPct: props.flag.rolloutPct,
    minPlanTier: props.flag.minPlanTier,
  }

  createEffect(() => {
    const next = {
      enabled: props.flag.enabled,
      rolloutPct: props.flag.rolloutPct,
      minPlanTier: props.flag.minPlanTier,
    }
    const dirty =
      enabled() !== lastSynced.enabled ||
      rollout() !== lastSynced.rolloutPct ||
      minTier() !== lastSynced.minPlanTier

    if (dirty) return

    lastSynced = next
    setEnabled(next.enabled)
    setRollout(next.rolloutPct)
    setMinTier(next.minPlanTier)
  })
  // Override editor. subjectInput holds whatever the admin typed/picked — a
  // @handle, email, uid, or company slug/uuid — sent as the `subject` field
  // for the backend to resolve.
  const [subjectType, setSubjectType] = createSignal<
    "user" | "company" | "domain"
  >("user")
  const [subjectInput, setSubjectInput] = createSignal("")
  const [overrideState, setOverrideState] = createSignal(true)

  const save = createMutation(() => ({
    mutationFn: async () => {
      const r = await updateFeatureFlag(props.flag.key, {
        enabled: enabled(),
        rolloutPct: rollout(),
        minPlanTier: minTier(),
      })
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: (updated) => {
      setEnabled(updated.enabled)
      setRollout(updated.rolloutPct)
      setMinTier(updated.minPlanTier)
      toast.success(`Saved ${props.flag.key}`)
      props.onChange()
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  }))

  const addOverride = createMutation(() => ({
    mutationFn: async () => {
      const subject = subjectInput().trim()
      if (!subject)
        throw new Error(
          subjectType() === "user"
            ? "Enter a @handle, email, or uid"
            : subjectType() === "company"
              ? "Enter a company @handle or id"
              : "Enter an email domain like theminos.ai"
        )
      const r = await setFeatureFlagOverride(props.flag.key, {
        subjectType: subjectType(),
        subject,
        state: overrideState(),
      })
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      setSubjectInput("")
      toast.success("Override saved")
      props.onChange()
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  }))

  const removeOverride = createMutation(() => ({
    mutationFn: async (o: { subjectType: string; subjectId: string }) => {
      const r = await deleteFeatureFlagOverride(
        props.flag.key,
        o.subjectType,
        o.subjectId
      )
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      toast.success("Override removed")
      props.onChange()
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  }))

  return (
    <div class="space-y-2 rounded-lg border border-border/60 p-3">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="font-mono text-sm">{props.flag.key}</p>
          <p class="text-xs text-muted-foreground">{props.flag.description}</p>
        </div>
        <label class="flex shrink-0 items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={enabled()}
            onChange={(e) => setEnabled(e.currentTarget.checked)}
          />
          Enabled (global)
        </label>
      </div>
      <div class="flex flex-wrap items-end gap-3">
        <div class="space-y-1">
          <Label class="text-xs">Rollout %</Label>
          <Input
            type="number"
            min="0"
            max="100"
            class="h-8 w-20"
            value={rollout()}
            onInput={(e) => setRollout(Number(e.currentTarget.value))}
          />
        </div>
        <div class="space-y-1">
          <Label class="text-xs">Min plan tier (-1 = none)</Label>
          <Input
            type="number"
            min="-1"
            class="h-8 w-24"
            value={minTier()}
            onInput={(e) => setMinTier(Number(e.currentTarget.value))}
          />
        </div>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>

      {/* Overrides */}
      <Show when={props.flag.overrides.length > 0}>
        <div class="space-y-1 pt-1">
          <For each={props.flag.overrides}>
            {(o) => (
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="min-w-0 truncate font-mono" title={o.subjectId}>
                  {o.subjectType}:{overrideLabel(o)} →{" "}
                  <span class={o.state ? "text-green-500" : "text-red-500"}>
                    {o.state ? "on" : "off"}
                  </span>
                </span>
                <button
                  type="button"
                  class="text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    removeOverride.mutate({
                      subjectType: o.subjectType,
                      subjectId: o.subjectId,
                    })
                  }
                >
                  remove
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <div class="flex flex-wrap items-end gap-2 pt-1">
        <select
          class="h-8 rounded-md border border-input bg-background px-2 text-xs"
          value={subjectType()}
          onChange={(e) => {
            setSubjectType(
              e.currentTarget.value as "user" | "company" | "domain"
            )
            setSubjectInput("")
          }}
        >
          <option value="user">user</option>
          <option value="company">company</option>
          <option value="domain">domain</option>
        </select>
        {/* The autocomplete's suggestion source is fixed for its lifetime, so
            user vs company are two separate instances. Both accept free text
            (email, uid, slug, uuid) — the backend resolves it. */}
        <Show
          when={subjectType() === "company"}
          fallback={
            <Show
              when={subjectType() === "domain"}
              fallback={
                <UsernameAutocomplete
                  placeholder="@username, email, or uid"
                  value={subjectInput()}
                  onInput={setSubjectInput}
                  onSelect={(u) => setSubjectInput(`@${u}`)}
                  onEnter={() => addOverride.mutate()}
                  class="max-w-[18rem]"
                />
              }
            >
              {/* A domain pins every VERIFIED email at that domain — plain
                  input, nothing to autocomplete against. */}
              <Input
                placeholder="theminos.ai"
                value={subjectInput()}
                onInput={(e) => setSubjectInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addOverride.mutate()
                }}
                class="h-8 max-w-[18rem] text-xs"
                aria-label="Email domain"
              />
            </Show>
          }
        >
          <UsernameAutocomplete
            placeholder="@company-handle or id"
            value={subjectInput()}
            onInput={setSubjectInput}
            onSelect={(slug) => setSubjectInput(slug)}
            onEnter={() => addOverride.mutate()}
            useSuggestions={useCompanySearch}
            class="max-w-[18rem]"
          />
        </Show>
        <select
          class="h-8 rounded-md border border-input bg-background px-2 text-xs"
          value={overrideState() ? "on" : "off"}
          onChange={(e) => setOverrideState(e.currentTarget.value === "on")}
        >
          <option value="on">on</option>
          <option value="off">off</option>
        </select>
        <Button
          size="sm"
          variant="outline"
          disabled={addOverride.isPending}
          onClick={() => addOverride.mutate()}
        >
          Add override
        </Button>
      </div>
    </div>
  )
}
