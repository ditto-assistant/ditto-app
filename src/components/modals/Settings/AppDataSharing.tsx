import { deep } from "solid-js"
import {
  AlertTriangle,
  Check,
  ExternalLink,
  ShieldCheck,
  Trash2,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import type { AppGrant } from "@/api/appGrants"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import {
  scopeLabel,
  useAppGrants,
  useApproveAppGrants,
  useDeclineAppGrants,
  useRevokeAppGrants,
} from "@/hooks/useAppGrants"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

function groupByApp(grants: AppGrant[]): Map<string, AppGrant[]> {
  const m = new Map<string, AppGrant[]>()
  for (const g of grants) {
    const arr = m.get(g.appID) ?? []
    arr.push(g)
    m.set(g.appID, arr)
  }
  return m
}

// One pending request card: per-scope checkboxes. MAIN scopes are NEVER
// pre-checked (deny-by-default for the user's main knowledge graph).
const PendingRequestCard: Component<{ appID: string; scopes: AppGrant[] }> = (
  props
) => {
  const t = useT()
  const approve = useApproveAppGrants()
  const decline = useDeclineAppGrants()
  const { showConfirmationDialog } = useConfirmationDialog()
  // Pre-select only non-main scopes; main requires a deliberate opt-in.
  const [selected, setSelected] = createSignal<Set<string>>(
    untrack(
      () => new Set(props.scopes.filter((g) => !g.isMain).map((g) => g.scope))
    )
  )
  createEffect(
    () => new Set(props.scopes.map((grant) => grant.scope)),
    (available) => {
      setSelected((current) => {
        const next = new Set(
          [...current].filter((scope) => available.has(scope))
        )
        return next.size === current.size ? current : next
      })
    }
  )

  const toggle = (scope: string) => {
    const next = new Set(selected())
    if (next.has(scope)) next.delete(scope)
    else next.add(scope)
    setSelected(next)
  }

  const approveSelected = () => {
    const scopes = Array.from(selected())
    if (scopes.length === 0) return
    // Granting any MAIN-KG scope exposes the user's personal memories (not just
    // the app's own data), so require a deliberate confirmation — matching the
    // weight of the revoke flow in this same surface.
    const grantsMain = props.scopes.some(
      (g) => g.isMain && selected().has(g.scope)
    )
    if (grantsMain) {
      showConfirmationDialog({
        title: t(msg("Grant access to your main workspace?")),
        content: t(
          msg(
            "{{name}} will be able to read your MAIN workspace (your personal memories), not just its own app data. You can revoke this anytime in this panel."
          ),
          { name: appName() }
        ),
        confirmLabel: t(msg("Grant main access")),
        cancelLabel: t(msg("Cancel")),
        variant: "destructive",
        onConfirm: () => approve.mutate({ appID: props.appID, scopes }),
      })
      return
    }
    approve.mutate({ appID: props.appID, scopes })
  }

  // The requesting app's display name + admin account email ride along on the
  // pending grant rows so the user can audit exactly who is asking.
  const appName = () =>
    props.scopes.find((g) => g.appName)?.appName || props.appID
  const adminEmail = () =>
    props.scopes.find((g) => g.adminEmail)?.adminEmail || ""

  return (
    <div class="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
      <div class="flex items-center justify-between gap-2">
        <span class="font-medium">
          <span class="font-mono">{appName()}</span> <T>wants access</T>
        </span>
        <Badge variant="secondary">
          <T>request</T>
        </Badge>
      </div>
      <Show when={adminEmail()}>
        <p class="-mt-1 text-xs text-muted-foreground">
          <T>Requested by</T> <span class="font-medium">{adminEmail()}</span>
          <span class="ml-1 font-mono opacity-70">({props.appID})</span>
        </p>
      </Show>
      <div class="space-y-2">
        <For each={props.scopes}>
          {(g) => (
            <button
              type="button"
              onClick={() => toggle(g.scope)}
              aria-pressed={selected().has(g.scope) ? "true" : "false"}
              class={cn(
                "flex w-full items-start gap-3 rounded-md border p-2.5 text-left transition-colors",
                selected().has(g.scope)
                  ? "border-primary bg-primary/10"
                  : "border-border hover:bg-muted/50"
              )}
            >
              <span
                class={cn(
                  "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border",
                  selected().has(g.scope)
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40"
                )}
              >
                <Show when={selected().has(g.scope)}>
                  <Check class="h-3.5 w-3.5" />
                </Show>
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-medium">
                  {scopeLabel(g.scope)}
                </span>
                <Show when={g.isMain}>
                  <span class="mt-0.5 flex items-center gap-1 text-xs text-amber-500">
                    <AlertTriangle class="h-3.5 w-3.5" />
                    <T>
                      High trust — your personal Space. Only approve if you
                      trust this app.
                    </T>
                  </span>
                </Show>
              </span>
            </button>
          )}
        </For>
      </div>
      <div class="flex gap-2">
        <Button
          size="sm"
          disabled={selected().size === 0 || approve.isPending}
          onClick={approveSelected}
        >
          <Check class="mr-1.5 h-4 w-4" />
          <T>Approve selected</T>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={decline.isPending}
          onClick={() =>
            decline.mutate({
              appID: props.appID,
              scopes: props.scopes.map((g) => g.scope),
            })
          }
        >
          <X class="mr-1.5 h-4 w-4" />
          <T>Decline</T>
        </Button>
      </div>
    </div>
  )
}

// One connected-app card: active grants with per-scope + whole-app revoke, plus
// a one-click "Open" that launches the app pre-signed-in (the app then runs Sign
// in with Ditto against the now-open Ditto session).
const ConnectedAppCard: Component<{
  appID: string
  scopes: AppGrant[]
  name?: string
  launchURL?: string
}> = (props) => {
  const t = useT()
  const revoke = useRevokeAppGrants()
  const { showConfirmationDialog } = useConfirmationDialog()
  const displayName = () => props.name || props.appID

  const confirmRevokeAll = () => {
    showConfirmationDialog({
      title: t(msg("Disconnect {{name}}?"), { name: displayName() }),
      content: () => (
        <span>
          <T>This revokes all of</T>{" "}
          <span class="font-mono">{displayName()}</span>
          <T>'s access to your memories immediately.</T>
        </span>
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => revoke.mutate({ appID: props.appID, scopes: [] }),
    })
  }

  return (
    <div class="space-y-3 rounded-lg border border-border/60 p-4">
      <div class="flex items-center justify-between gap-2">
        <span class="flex min-w-0 items-center gap-2 font-medium">
          <ShieldCheck class="h-4 w-4 shrink-0 text-green-500" />
          <span class="truncate">{displayName()}</span>
        </span>
        <div class="flex shrink-0 items-center gap-1">
          <Show when={props.launchURL}>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                window.open(props.launchURL, "_blank", "noopener,noreferrer")
              }
              title={t(msg("Open {{name}} — signs you in with Ditto"), {
                name: displayName(),
              })}
            >
              <ExternalLink class="mr-1.5 h-4 w-4" />
              <T>Open</T>
            </Button>
          </Show>
          <Button
            size="sm"
            variant="ghost"
            class="text-destructive"
            disabled={revoke.isPending}
            onClick={confirmRevokeAll}
          >
            <T>Disconnect</T>
          </Button>
        </div>
      </div>
      <div class="space-y-1.5">
        <For each={props.scopes}>
          {(g) => (
            <div class="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
              <span class="flex items-center gap-1.5 text-sm">
                {scopeLabel(g.scope)}
                <Show when={g.isMain}>
                  <Badge variant="outline" class="text-amber-500">
                    <T>main</T>
                  </Badge>
                </Show>
              </span>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 text-destructive"
                disabled={revoke.isPending}
                onClick={() =>
                  revoke.mutate({ appID: props.appID, scopes: [g.scope] })
                }
                aria-label={t(msg("Revoke {{scope}}"), {
                  scope: scopeLabel(g.scope),
                })}
              >
                <Trash2 class="h-4 w-4" />
              </Button>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

const AppDataSharing: Component = () => {
  const t = useT()
  const grantsQuery = useAppGrants()
  const { user } = useAuth()
  const [data, setData] = createSignal<typeof grantsQuery.data>()
  const [pendingRows, setPendingRows] = createStore<
    { appID: string; scopes: AppGrant[] }[]
  >([])
  const [activeRows, setActiveRows] = createStore<
    { appID: string; scopes: AppGrant[] }[]
  >([])
  let uid = user()?.uid
  createEffect(
    () => ({
      nextUID: user()?.uid,
      settled:
        grantsQuery.isSuccess && user()?.uid
          ? deep(grantsQuery.data)
          : undefined,
      error: grantsQuery.error,
    }),
    ({ nextUID, settled, error }) => {
      if (
        !nextUID ||
        nextUID !== uid ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        setData(undefined)
        setPendingRows(reconcile([], (item) => item.appID))
        setActiveRows(reconcile([], (item) => item.appID))
      }
      uid = nextUID
      if (!nextUID || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        return
      if (settled === undefined) return
      if (!settled) return
      setData(() => settled)
      setPendingRows(
        reconcile(
          Array.from(groupByApp(settled.pending ?? []).entries()).map(
            ([appID, scopes]) => ({ appID, scopes })
          ),
          (item) => item.appID
        )
      )
      setActiveRows(
        reconcile(
          Array.from(
            groupByApp(
              (settled.grants ?? []).filter((g) => g.status === "active")
            ).entries()
          ).map(([appID, scopes]) => ({ appID, scopes })),
          (item) => item.appID
        )
      )
    }
  )

  const pendingByApp = () => pendingRows
  const activeByApp = () => activeRows
  // app_id -> { name, launchURL } for labeling + the "Open" affordance.
  const appMeta = (appID: string) => data()?.apps.find((a) => a.appID === appID)

  return (
    <div class="space-y-4">
      <div>
        <h3 class="text-sm font-medium">
          <T>App data sharing</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            External apps can ask to read or write your Ditto memories. Apps get
            nothing until you approve, and you can revoke access anytime.
          </T>
        </p>
      </div>

      <Switch>
        {/* Error — gated on nothing-to-show so a failed background refetch
            never clears an already-rendered list. isError is false while
            pending, so the .data read here cannot suspend. */}
        <Match when={grantsQuery.isError && !data()}>
          <ErrorState
            title={t(msg("Couldn't load app access"))}
            message={t(
              msg(
                "Your connected apps and pending requests couldn't be loaded."
              )
            )}
            onRetry={() => void grantsQuery.refetch()}
            class="p-4"
          />
        </Match>
        <Match when={data() === undefined && grantsQuery.isPending}>
          <p class="text-sm text-muted-foreground">
            <T>Loading…</T>
          </p>
        </Match>
        <Match when={true}>
          {/* Pending requests */}
          <Show when={pendingByApp().length > 0}>
            <div class="space-y-3">
              <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <T>Requests</T>
              </h4>
              <For each={pendingByApp()}>
                {(row) => (
                  <PendingRequestCard appID={row.appID} scopes={row.scopes} />
                )}
              </For>
            </div>
          </Show>

          {/* Connected apps */}
          <div class="space-y-3">
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <T>Connected apps</T>
            </h4>
            <Show
              when={activeByApp().length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  <T>No apps have access to your memories.</T>
                </p>
              }
            >
              <For each={activeByApp()}>
                {(row) => (
                  <ConnectedAppCard
                    appID={row.appID}
                    scopes={row.scopes}
                    name={appMeta(row.appID)?.name}
                    launchURL={appMeta(row.appID)?.launchURL}
                  />
                )}
              </For>
            </Show>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

export default AppDataSharing
