import { Building2, Loader2, Share2, X } from "lucide-solid"
import { Component, createMemo, createSignal, flush, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import { useCompanies } from "@/hooks/useCompanies"
import {
  useShareUserKey,
  useUnshareUserKey,
  useUserKeyShares,
} from "@/hooks/useOrgInference"
import { msg, T, useT, Var } from "@/i18n"

/**
 * "Share with organization" for one configured personal provider key
 * (backend#2440). The org receives a copy of the encrypted key with
 * provenance; withdrawing removes it. Only companies where the caller is an
 * owner or admin are offered. Rendered nowhere when the user has no such
 * company, so it costs nothing for solo users.
 */
const KeyShareControl: Component<{ provider: string; configured: boolean }> = (
  props
) => {
  const t = useT()
  const companies = useCompanies()
  const manageable = createMemo(() =>
    companies.isSuccess
      ? (companies.data?.companies ?? []).filter(
          (c) =>
            c.kind !== "personal" && (c.role === "owner" || c.role === "admin")
        )
      : []
  )
  const shares = useUserKeyShares(
    () => props.provider,
    () => props.configured && manageable().length > 0
  )
  const shareList = createMemo(() =>
    shares.isSuccess ? (shares.data?.shares ?? []) : []
  )
  const share = useShareUserKey()
  const unshare = useUnshareUserKey()
  const [pendingCompany, setPendingCompany] = createSignal("")
  const sharedIds = createMemo(
    () => new Set(shareList().map((s) => s.companyId))
  )
  const unshared = createMemo(() =>
    manageable().filter((c) => !sharedIds().has(c.id))
  )
  const busy = () => share.isPending || unshare.isPending

  const doShare = async (companyId: string, name: string) => {
    setPendingCompany(companyId)
    flush()
    try {
      await share.mutate({ provider: props.provider, companyId })
      toast.success(t(msg("Key shared with {{name}}"), { name }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(msg("Share failed")))
    } finally {
      setPendingCompany("")
    }
  }
  const doUnshare = async (companyId: string, name: string) => {
    setPendingCompany(companyId)
    flush()
    try {
      await unshare.mutate({ provider: props.provider, companyId })
      toast.success(t(msg("Share with {{name}} withdrawn"), { name }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(msg("Unshare failed")))
    } finally {
      setPendingCompany("")
    }
  }

  return (
    <Show when={props.configured && manageable().length > 0}>
      <div
        class="rounded-md border bg-background/60 p-3"
        data-testid="key-share-control"
      >
        <div class="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Building2 class="h-3.5 w-3.5" />
          <T>Organizations</T>
        </div>
        <p class="mt-1 text-xs text-muted-foreground">
          <T>
            Sharing gives an organization's endpoints a copy of this key. You
            can withdraw it at any time; the org never sees the key itself.
          </T>
        </p>
        <Show when={shareList().length > 0}>
          <ul class="mt-2 space-y-1">
            <For each={shareList()}>
              {(s) => {
                const company = () =>
                  manageable().find((c) => c.id === s.companyId)
                const name = () =>
                  s.companyName || company()?.name || s.companyId
                return (
                  <li class="flex items-center justify-between gap-2 text-sm">
                    <span>
                      <T>
                        Shared with <Var>{name()}</Var>
                      </T>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy()}
                      onClick={() => doUnshare(s.companyId, name())}
                      aria-label={t(msg("Withdraw share with {{name}}"), {
                        name: name(),
                      })}
                    >
                      <Show
                        when={pendingCompany() !== s.companyId}
                        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                      >
                        <X class="h-4 w-4" />
                      </Show>
                      <T>Withdraw</T>
                    </Button>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>
        <Show when={unshared().length > 0}>
          <div class="mt-2 flex flex-wrap gap-2">
            <For each={unshared()}>
              {(c) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy()}
                  onClick={() => doShare(c.id, c.name)}
                >
                  <Show
                    when={pendingCompany() !== c.id}
                    fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                  >
                    <Share2 class="h-4 w-4" />
                  </Show>
                  <T>
                    Share with <Var>{c.name}</Var>
                  </T>
                </Button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

export default KeyShareControl
