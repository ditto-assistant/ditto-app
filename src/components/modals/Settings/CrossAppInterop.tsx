import {
  Globe,
  Network,
  Plus,
  ShieldCheck,
  Trash2,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { CrossAppGrant } from "@/api/crossAppGrants"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import {
  useCrossAppGrants,
  useGrantCrossApp,
  useRevokeCrossApp,
} from "@/hooks/useCrossAppGrants"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useStoreApps } from "@/hooks/useAppStore"

// Sentinel value for the granter <select> meaning "all of my third-party app
// graphs" (allow-all). Empty string is the API contract for allow-all, but a
// native <select> can't distinguish "" from "unchosen", so we use a sentinel and
// map it back to "" when calling the API.
const ALLOW_ALL = "__all__"

// "Apps that can read your other apps' graphs" (doc §2.6). A user can authorize
// one APPROVED app (the grantee) to read another of their apps' isolated graphs
// (the granter). Read-only first; select-some (a specific granter) is the
// default and allow-all is de-emphasized.
const CrossAppInterop: Component = () => {
  const grantsQuery = useCrossAppGrants()
  const storeApps = useStoreApps()
  const grant = useGrantCrossApp()
  const revoke = useRevokeCrossApp()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [granteeAppID, setGranteeAppID] = createSignal("")
  const [granterAppID, setGranterAppID] = createSignal("")

  // Approved, listed apps — the only apps eligible for cross-app interop on
  // either end. Used both as the picker options and to resolve display names.
  const approvedApps = createMemo(() =>
    storeApps.isLoading || storeApps.isPending
      ? []
      : (storeApps.data?.apps ?? [])
  )

  const appName = (appID: string): string =>
    approvedApps().find((a) => a.appId === appID)?.name || appID

  const activeGrants = createMemo(() =>
    grantsQuery.isLoading || grantsQuery.isPending
      ? []
      : (grantsQuery.data?.grants ?? []).filter((g) => g.status === "active")
  )

  // Granter options exclude the chosen grantee — an app can't be granted access
  // to its own graph (that's the own-app boundary, not interop).
  const granterOptions = createMemo(() =>
    approvedApps().filter((a) => a.appId && a.appId !== granteeAppID())
  )

  const canGrant = createMemo(
    () => !!granteeAppID() && !!granterAppID() && !grant.isPending
  )

  const submitGrant = () => {
    const grantee = granteeAppID()
    const granterSel = granterAppID()
    if (!grantee || !granterSel) return
    const isAllowAll = granterSel === ALLOW_ALL

    const doGrant = () => {
      grant.mutate(
        {
          granteeAppID: grantee,
          granterAppID: isAllowAll ? "" : granterSel,
        },
        {
          onSuccess: () => {
            setGranteeAppID("")
            setGranterAppID("")
          },
        }
      )
    }

    if (isAllowAll) {
      // Allow-all is broad and de-emphasized: confirm deliberately.
      showConfirmationDialog({
        title: "Allow access to ALL your app workspaces?",
        content: (
          <span>
            <span class="font-medium">{appName(grantee)}</span> will be able to
            read every one of your other apps' workspaces, including apps you
            connect in the future. Granting a specific app instead is safer. You
            can revoke this anytime.
          </span>
        ),
        confirmLabel: "Allow all",
        cancelLabel: "Cancel",
        variant: "destructive",
        onConfirm: doGrant,
      })
      return
    }
    doGrant()
  }

  const confirmRevoke = (g: CrossAppGrant) => {
    showConfirmationDialog({
      title: "Revoke cross-app access?",
      content: (
        <span>
          <span class="font-medium">{appName(g.granteeAppID)}</span> will no
          longer be able to read{" "}
          {g.allowAll ? (
            "your other apps' workspaces"
          ) : (
            <span class="font-medium">{appName(g.granterAppID)}</span>
          )}
          . Data it already read is not recalled.
        </span>
      ),
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () =>
        revoke.mutate({
          granteeAppID: g.granteeAppID,
          granterAppID: g.allowAll ? "" : g.granterAppID,
          scope: g.scope,
        }),
    })
  }

  return (
    <div class="space-y-4">
      <div>
        <h3 class="flex items-center gap-2 text-sm font-medium">
          <Network class="h-4 w-4" />
          Apps that can read your other apps' workspaces
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Let one approved app read another app's isolated memory it keeps for
          you, like granting one tool access to another's data. Access is
          read-only, and you can revoke it anytime. Apps already read still keep
          whatever they cached.
        </p>
      </div>

      {/* Existing grants */}
      <div class="space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Active access
        </h4>
        <Switch>
          <Match when={grantsQuery.isError && activeGrants().length === 0}>
            <ErrorState
              title="Couldn't load cross-app access"
              message="Something went wrong fetching your grants. Check your connection and try again."
              onRetry={() => grantsQuery.refetch()}
            />
          </Match>
          <Match when={grantsQuery.isLoading || grantsQuery.isPending}>
            <p class="text-sm text-muted-foreground">Loading…</p>
          </Match>
          <Match when={activeGrants().length === 0}>
            <p class="text-sm text-muted-foreground">
              No apps can read your other apps' workspaces.
            </p>
          </Match>
          <Match when={true}>
            <For each={activeGrants()}>
              {(g) => (
                <div class="flex items-center justify-between gap-2 rounded-lg border border-border/60 p-3">
                  <div class="flex min-w-0 items-center gap-2">
                    <ShieldCheck class="h-4 w-4 shrink-0 text-green-500" />
                    <span class="min-w-0 text-sm">
                      <span class="font-medium">{appName(g.granteeAppID)}</span>{" "}
                      can read{" "}
                      <Show
                        when={!g.allowAll}
                        fallback={
                          <Badge
                            variant="outline"
                            class="ml-0.5 gap-1 text-amber-500"
                          >
                            <Globe class="h-3 w-3" />
                            all your apps
                          </Badge>
                        }
                      >
                        <span class="font-medium">
                          {appName(g.granterAppID)}
                        </span>
                      </Show>
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-7 shrink-0 text-destructive"
                    disabled={revoke.isPending}
                    onClick={() => confirmRevoke(g)}
                    aria-label={`Revoke ${appName(g.granteeAppID)} access`}
                  >
                    <Trash2 class="h-4 w-4" />
                  </Button>
                </div>
              )}
            </For>
          </Match>
        </Switch>
      </div>

      {/* Grant new access */}
      <div class="space-y-3 rounded-lg border border-border/60 p-4">
        <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Grant access
        </h4>
        <Switch>
          <Match when={storeApps.isError && approvedApps().length === 0}>
            <ErrorState
              title="Couldn't load your apps"
              message="Something went wrong fetching your approved apps. Check your connection and try again."
              onRetry={() => storeApps.refetch()}
            />
          </Match>
          <Match when={storeApps.isLoading || storeApps.isPending}>
            <p class="text-sm text-muted-foreground">Loading apps…</p>
          </Match>
          <Match when={approvedApps().length < 2}>
            <p class="text-sm text-muted-foreground">
              You need at least two approved apps before you can share
              workspaces between them.
            </p>
          </Match>
          <Match when={true}>
            <div class="space-y-3">
              <label class="block space-y-1">
                <span class="text-sm font-medium">App to grant</span>
                <select
                  value={granteeAppID()}
                  onChange={(e) => setGranteeAppID(e.currentTarget.value)}
                  class="w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm"
                  aria-label="App to grant access to"
                >
                  <option value="">Select an app…</option>
                  <For each={approvedApps()}>
                    {(a) => (
                      <Show when={a.appId}>
                        <option value={a.appId}>{a.name || a.appId}</option>
                      </Show>
                    )}
                  </For>
                </select>
              </label>

              <label class="block space-y-1">
                <span class="text-sm font-medium">Workspace it can read</span>
                <select
                  value={granterAppID()}
                  onChange={(e) => setGranterAppID(e.currentTarget.value)}
                  disabled={!granteeAppID()}
                  class="w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm disabled:opacity-50"
                  aria-label="Workspace the app can read"
                >
                  <option value="">Select an app's workspace…</option>
                  <For each={granterOptions()}>
                    {(a) => (
                      <option value={a.appId}>{a.name || a.appId}</option>
                    )}
                  </For>
                  {/* Allow-all is de-emphasized: listed last and labeled broad. */}
                  <option value={ALLOW_ALL}>All my apps (broad)</option>
                </select>
              </label>

              <Button size="sm" disabled={!canGrant()} onClick={submitGrant}>
                <Plus class="mr-1.5 h-4 w-4" />
                Grant access
              </Button>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default CrossAppInterop
