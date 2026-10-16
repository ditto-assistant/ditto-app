import { Building2, Lock } from "@/components/v2/V2AppIcons"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCompanies, useUpgradeHandleToCompany } from "@/hooks/useCompanies"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, T, useT, Var } from "@/i18n"
import { useUser } from "@/hooks/useUser"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { COMPANY_TIER, useCompanyTierName } from "@/hooks/usePlanTierName"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import { FLAG_COMPANY_CREATION_WHITELIST } from "@/api/features"
import { useFeatures } from "@/hooks/useFeatures"
import { useAuth } from "@/hooks/useAuth"

// UpgradeHandleSection lets a user turn their personal handle (@minos) into a
// company (@minos the company). Normally Hero-gated, with a temporary per-user
// whitelist. Their handle is freed for the company and they pick a new personal
// handle; they choose whether the company adopts their existing main KG (keeps
// all current subscribers) or starts an empty graph.
export default function UpgradeHandleSection() {
  const t = useT()
  const user = useUser()
  const companies = useCompanies()
  const upgrade = useUpgradeHandleToCompany()
  const tierName = useCompanyTierName()
  const features = useFeatures()
  const { user: authUser } = useAuth()
  // Resource reads belong to an effect here, not a render memo: a background
  // reset must not suspend the surrounding Settings surface. Retain the last
  // resolved pitch inputs during that reset so an open conversion draft stays.
  function retained<D>(query: {
    isSuccess: boolean
    data?: D
    error?: unknown
  }) {
    const [value, setValue] = createSignal<D>()
    let uid = authUser()?.uid
    let lastData: D | undefined
    let dataUID = uid
    createEffect(() => {
      const nextUID = authUser()?.uid
      const error = query.error
      const data = query.isSuccess && nextUID ? query.data : undefined
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        setValue(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setValue(undefined)
        return
      }
      if (data === undefined || (data === lastData && nextUID !== dataUID))
        return
      lastData = data
      dataUID = nextUID
      setValue(() => data)
    })
    return value
  }
  const profile = retained(user)
  const companyData = retained(companies)
  // Feature access stays fail-closed during a reset; only its read is moved
  // outside render ownership. This does not retain an old grant.
  const [hasCompanyCreationWhitelist, setCompanyCreationWhitelist] =
    createSignal(false)
  createEffect(() => {
    setCompanyCreationWhitelist(
      !!authUser()?.uid &&
        features.isSuccess &&
        features.data?.features[FLAG_COMPANY_CREATION_WHITELIST] === true
    )
  })

  const oldHandle = createMemo(() => {
    const u = profile()
    return (u?.handle?.trim() || u?.username?.trim() || "").replace(/^@/, "")
  })
  // Don't pitch "turn @x into a company" when @x is ALREADY a company you own
  // (e.g. a backfilled dev org whose slug equals your handle) — that's redundant.
  const handleAlreadyCompany = createMemo(() => {
    const h = oldHandle().toLowerCase()
    return (companyData()?.companies ?? []).some(
      (c) => c.slug.toLowerCase() === h
    )
  })
  // Only wait-then-decide once company data has resolved (avoids a flash of the
  // pitch before we know whether the user already owns a company).
  const companiesReady = createMemo(() => companyData() !== undefined)
  // The pitch is only for users who DON'T already manage a company. Once you own
  // or admin one — including the auto 'personal' dev-org shell (e.g. @omniaura) —
  // the in-place "Upgrade to invite teammates" path on that company's panel is the
  // canonical way to a team, so this standalone "turn @x into a company" CTA is
  // redundant noise. (A backfilled personal company whose slug ≠ your handle would
  // otherwise slip past the old kind==='company'-only check.)
  const hasCompany = createMemo(() => {
    return (companyData()?.companies ?? []).some(
      (c) => c.role === "owner" || c.role === "admin"
    )
  })
  const hasCompanyCreationAccess = createMemo(
    () =>
      hasCompanyCreationWhitelist() ||
      effectivePlanTier(profile()) >= COMPANY_TIER
  )
  const suggestedHandle = createMemo(() => {
    const first = (profile()?.firstName || "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "")
    const base = oldHandle().replace(/-/g, "_")
    return first ? `${first}_${base}`.slice(0, 20) : `${base}_me`.slice(0, 20)
  })
  // Keep-mode suggestion for the COMPANY handle: firstname + "-co", slugified to
  // the lowercase [a-z0-9-] form the backend expects, and never equal to the
  // user's own handle (which the backend rejects in keep mode). Capped at 32 —
  // the backend 422s a slugified companyHandle longer than 32, so the prefill
  // must always be submittable as-is (mirrors strutils.SlugifyMax server-side).
  const suggestedCompanyHandle = createMemo(() => {
    const first = (profile()?.firstName || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
    const base = oldHandle().toLowerCase()
    const build = (suffix: string) => {
      const full = first ? `${first}-${base}${suffix}` : `${base}${suffix}`
      if (full.length <= 32) return full
      // Reserve room for the suffix, trim any dash the cut leaves behind.
      return full.slice(0, 32 - suffix.length).replace(/-+$/, "") + suffix
    }
    let candidate = build("-co")
    return candidate === base ? build("-company") : candidate
  })

  const [open, setOpen] = createSignal(false)
  // Handle mode: "keep" leaves the personal handle untouched and mints the
  // company under a chosen handle; "rename" is the legacy flow (personal handle
  // becomes the company handle, user picks a new personal handle).
  const [handleMode, setHandleMode] = createSignal<"keep" | "rename">("keep")
  const [companyHandle, setCompanyHandle] = createSignal("")
  const [newHandle, setNewHandle] = createSignal("")
  const [kgOption, setKgOption] = createSignal<"adopt" | "empty">("adopt")

  const begin = () => {
    setHandleMode("keep")
    setCompanyHandle(suggestedCompanyHandle())
    setNewHandle(suggestedHandle())
    setKgOption("adopt")
    setOpen(true)
  }

  const convert = async () => {
    const keep = handleMode() === "keep"
    const ch = companyHandle().trim().replace(/^@/, "")
    const nh = newHandle().trim().replace(/^@/, "")
    if (keep && !ch) {
      toast.error(t(msg("Pick your new company handle")))
      return
    }
    if (!keep && !nh) {
      toast.error(t(msg("Pick your new personal handle")))
      return
    }
    try {
      const res = await upgrade.mutateAsync(
        keep
          ? { companyHandle: ch, kgOption: kgOption() }
          : { newHandle: nh, kgOption: kgOption() }
      )
      setOpen(false)
      toast.success(
        t(msg(`@{{slug}} is now a company — you're @{{handle}}`), {
          slug: res?.company.slug ?? "",
          handle: keep ? oldHandle() : nh,
        })
      )
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  return (
    <Show
      when={
        companiesReady() &&
        oldHandle() !== "" &&
        !handleAlreadyCompany() &&
        !hasCompany()
      }
    >
      <div class="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
        <div class="flex items-start gap-2">
          <Building2 class="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div class="flex-1 space-y-1">
            <p class="text-sm font-medium">
              <T>
                Turn @<Var>{oldHandle()}</Var> into a company
              </T>
            </p>
            <p class="text-xs text-muted-foreground">
              <T>
                Choose a company handle (keeping yours for personal use) or turn
                your handle into the company handle, and invite your team to
                co-own the workspace.
              </T>
            </p>

            <Show
              when={hasCompanyCreationAccess()}
              fallback={
                <button
                  type="button"
                  onClick={() => {
                    setSettingsSurfaceTab("usage")
                    requestSettings()
                  }}
                  class="flex items-center gap-1 pt-1 text-xs text-amber-600 underline hover:decoration-2 dark:text-amber-500"
                >
                  <Lock size={12} />{" "}
                  <T>
                    Available on the <Var>{tierName()}</Var> plan — upgrade
                  </T>
                </button>
              }
            >
              <Show
                when={open()}
                fallback={
                  <Button size="sm" class="mt-2" onClick={begin}>
                    <T>Convert to company</T>
                  </Button>
                }
              >
                <div class="mt-2 space-y-3">
                  <fieldset class="space-y-2">
                    <legend class="text-sm font-medium">
                      <T>Handles</T>
                    </legend>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="handle-mode"
                        class="mt-1"
                        checked={handleMode() === "keep"}
                        onChange={() => setHandleMode("keep")}
                      />
                      <span>
                        <span class="font-medium">
                          <T>
                            Keep @<Var>{oldHandle()}</Var> for personal use
                          </T>
                          <span class="block text-xs text-muted-foreground">
                            <T>Choose a new handle for the company:</T>
                          </span>
                        </span>
                      </span>
                    </label>
                    <Show when={handleMode() === "keep"}>
                      <div class="flex items-center gap-1 pl-6">
                        <span class="text-sm text-muted-foreground">@</span>
                        <Input
                          id="company-handle"
                          class="h-8 max-w-[18rem]"
                          aria-label="New company handle"
                          value={companyHandle()}
                          onInput={(e) =>
                            setCompanyHandle(e.currentTarget.value)
                          }
                        />
                      </div>
                    </Show>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="handle-mode"
                        class="mt-1"
                        checked={handleMode() === "rename"}
                        onChange={() => setHandleMode("rename")}
                      />
                      <span>
                        <span class="font-medium">
                          <T>
                            Use @<Var>{oldHandle()}</Var> as the company handle
                          </T>
                        </span>
                      </span>
                    </label>
                    <Show when={handleMode() === "rename"}>
                      <div class="space-y-1 pl-6">
                        <div class="flex items-center gap-1">
                          <span class="text-sm text-muted-foreground">@</span>
                          <Input
                            id="new-personal-handle"
                            class="h-8 max-w-[18rem]"
                            aria-label="New personal handle"
                            value={newHandle()}
                            onInput={(e) => setNewHandle(e.currentTarget.value)}
                          />
                        </div>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Your new personal handle. 3–20 letters, digits, or
                            underscores. Editable.
                          </T>
                        </p>
                      </div>
                    </Show>
                  </fieldset>

                  <fieldset class="space-y-2">
                    <legend class="text-sm font-medium">
                      <T>Company workspace</T>
                    </legend>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="kg-option"
                        class="mt-1"
                        checked={kgOption() === "adopt"}
                        onChange={() => setKgOption("adopt")}
                      />
                      <span>
                        <span class="font-medium">
                          <T>Adopt my current workspace</T>
                        </span>
                        <span class="block text-xs text-muted-foreground">
                          <T>
                            @<Var>{oldHandle()}</Var>'s workspace becomes the
                            official company workspace. Everyone already
                            subscribed stays subscribed.
                          </T>
                        </span>
                      </span>
                    </label>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="kg-option"
                        class="mt-1"
                        checked={kgOption() === "empty"}
                        onChange={() => setKgOption("empty")}
                      />
                      <span>
                        <span class="font-medium">
                          <T>Start an empty company workspace</T>
                        </span>
                        <span class="block text-xs text-muted-foreground">
                          <T>
                            Keep your personal workspace private; the company
                            gets a fresh workspace.
                          </T>
                        </span>
                      </span>
                    </label>
                  </fieldset>

                  <div class="flex items-center gap-2">
                    <Button
                      size="sm"
                      disabled={upgrade.isPending}
                      onClick={convert}
                    >
                      {upgrade.isPending ? <T>Converting…</T> : <T>Convert</T>}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setOpen(false)}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                </div>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
