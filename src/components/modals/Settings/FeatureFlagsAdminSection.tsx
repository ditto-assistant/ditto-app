import {
  createMutation,
  createQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  type AdminFeatureFlag,
  deleteFeatureFlagOverride,
  listAdminFeatureFlags,
  setFeatureFlagOverride,
  updateFeatureFlag,
} from "@/api/features"
import { getErrorMessage } from "@/types/errors"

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

  const flags = () =>
    flagsQuery.isLoading || flagsQuery.isPending
      ? []
      : (flagsQuery.data?.flags ?? [])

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
  // Override editor.
  const [subjectType, setSubjectType] = createSignal<"user" | "company">("user")
  const [subjectId, setSubjectId] = createSignal("")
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
    onSuccess: () => {
      toast.success(`Saved ${props.flag.key}`)
      props.onChange()
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  }))

  const addOverride = createMutation(() => ({
    mutationFn: async () => {
      const id = subjectId().trim()
      if (!id) throw new Error("Enter a uid or company id")
      const r = await setFeatureFlagOverride(props.flag.key, {
        subjectType: subjectType(),
        subjectId: id,
        state: overrideState(),
      })
      if (r.err) throw r.err
      return r.ok
    },
    onSuccess: () => {
      setSubjectId("")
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
                <span class="min-w-0 truncate font-mono">
                  {o.subjectType}:{o.subjectId} →{" "}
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
          onChange={(e) =>
            setSubjectType(e.currentTarget.value as "user" | "company")
          }
        >
          <option value="user">user (uid)</option>
          <option value="company">company (id)</option>
        </select>
        <Input
          class="h-8 max-w-[18rem] flex-1"
          placeholder="firebase uid or company id"
          value={subjectId()}
          onInput={(e) => setSubjectId(e.currentTarget.value)}
        />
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
