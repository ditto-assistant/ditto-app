import { Building2, Lock } from "lucide-solid"
import { createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCompanies, useUpgradeHandleToCompany } from "@/hooks/useCompanies"
import { useUser } from "@/hooks/useUser"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { getErrorMessage } from "@/types/errors"

const HERO_TIER = 3

// UpgradeHandleSection lets a user turn their personal handle (@minos) into a
// company (@minos the company). Hero-gated. Their handle is freed for the company
// and they pick a new personal handle; they choose whether the company adopts
// their existing main KG (keeps all current subscribers) or starts an empty graph.
export default function UpgradeHandleSection() {
  const user = useUser()
  const companies = useCompanies()
  const upgrade = useUpgradeHandleToCompany()

  const oldHandle = createMemo(() => {
    if (user.isLoading) return ""
    const u = user.data
    return (u?.handle?.trim() || u?.username?.trim() || "").replace(/^@/, "")
  })
  // Don't pitch "turn @x into a company" when @x is ALREADY a company you own
  // (e.g. a backfilled dev org whose slug equals your handle) — that's redundant.
  const handleAlreadyCompany = createMemo(() => {
    if (companies.isLoading) return false
    const h = oldHandle().toLowerCase()
    return (companies.data?.companies ?? []).some(
      (c) => c.slug.toLowerCase() === h
    )
  })
  // Only wait-then-decide once company data has resolved (avoids a flash of the
  // pitch before we know whether the user already owns a company).
  const companiesReady = createMemo(
    () => !companies.isLoading && !companies.isPending
  )
  // The pitch is for users with ZERO real companies — once you own one (a real
  // 'company', not the auto 'personal' dev-org shell) the "turn @x into a company"
  // CTA is noise. Mirrors CompaniesTabContent's hasCompany() create-gate.
  const hasCompany = createMemo(() =>
    companiesReady()
      ? (companies.data?.companies ?? []).some((c) => c.kind === "company")
      : false
  )
  const isHero = createMemo(
    () => !user.isLoading && effectivePlanTier(user.data) >= HERO_TIER
  )
  const suggestedHandle = createMemo(() => {
    const first = (user.data?.firstName || "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "")
    const base = oldHandle().replace(/-/g, "_")
    return first ? `${first}_${base}`.slice(0, 20) : `${base}_me`.slice(0, 20)
  })

  const [open, setOpen] = createSignal(false)
  const [newHandle, setNewHandle] = createSignal("")
  const [kgOption, setKgOption] = createSignal<"adopt" | "empty">("adopt")

  const begin = () => {
    setNewHandle(suggestedHandle())
    setKgOption("adopt")
    setOpen(true)
  }

  const convert = async () => {
    const nh = newHandle().trim().replace(/^@/, "")
    if (!nh) {
      toast.error("Pick your new personal handle")
      return
    }
    try {
      const res = await upgrade.mutateAsync({
        newHandle: nh,
        kgOption: kgOption(),
      })
      setOpen(false)
      toast.success(`@${res?.company.slug} is now a company — you're @${nh}`)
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
              Turn @{oldHandle()} into a company
            </p>
            <p class="text-xs text-muted-foreground">
              Your handle becomes the company handle; you pick a new personal
              handle and invite your team to co-own the graph.
            </p>

            <Show
              when={isHero()}
              fallback={
                <p class="flex items-center gap-1 pt-1 text-xs text-muted-foreground">
                  <Lock size={12} /> Available on the Hero plan.
                </p>
              }
            >
              <Show
                when={open()}
                fallback={
                  <Button size="sm" class="mt-2" onClick={begin}>
                    Convert to company
                  </Button>
                }
              >
                <div class="mt-2 space-y-3">
                  <div class="space-y-1">
                    <Label for="new-personal-handle">
                      Your new personal handle
                    </Label>
                    <div class="flex items-center gap-1">
                      <span class="text-sm text-muted-foreground">@</span>
                      <Input
                        id="new-personal-handle"
                        class="h-8 max-w-[18rem]"
                        value={newHandle()}
                        onInput={(e) => setNewHandle(e.currentTarget.value)}
                      />
                    </div>
                    <p class="text-xs text-muted-foreground">
                      3–20 letters, digits, or underscores. Editable.
                    </p>
                  </div>

                  <fieldset class="space-y-2">
                    <legend class="text-sm font-medium">Company graph</legend>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="kg-option"
                        class="mt-1"
                        checked={kgOption() === "adopt"}
                        onChange={() => setKgOption("adopt")}
                      />
                      <span>
                        <span class="font-medium">Adopt my current graph</span>
                        <span class="block text-xs text-muted-foreground">
                          @{oldHandle()}'s graph becomes the official company
                          graph — everyone already subscribed stays subscribed.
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
                          Start an empty company graph
                        </span>
                        <span class="block text-xs text-muted-foreground">
                          Keep your personal graph private; the company gets a
                          fresh graph.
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
                      {upgrade.isPending ? "Converting…" : "Convert"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setOpen(false)}
                    >
                      Cancel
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
