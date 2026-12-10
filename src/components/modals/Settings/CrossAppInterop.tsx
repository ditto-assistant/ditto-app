import { useQueryClient } from "@tanstack/solid-query"
import {
  Globe,
  Network,
  Plus,
  ShieldCheck,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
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
import { msg, T, useT } from "@/i18n"
import { useStoreApps } from "@/hooks/useAppStore"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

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
  const t = useT()
  const grantsQuery = useCrossAppGrants()
  const storeApps = useStoreApps()
  const grant = useGrantCrossApp()
  const revoke = useRevokeCrossApp()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()
  const client = useQueryClient()
  const [granteeAppID, setGranteeAppID] = createSignal("")
  const [granterAppID, setGranterAppID] = createSignal("")
  const [appsData, setAppsData] = createSignal<typeof storeApps.data>()
  const [grantsData, setGrantsData] = createSignal<typeof grantsQuery.data>()
  const [approvedRows, setApprovedRows] = createStore<
    NonNullable<typeof storeApps.data>["apps"]
  >([])
  const [activeRows, setActiveRows] = createStore<
    (CrossAppGrant & { key: string })[]
  >([])
  let uid = user()?.uid
  createEffect(
    () => {
      const nextUID = user()?.uid
      void storeApps.dataUpdatedAt
      void grantsQuery.dataUpdatedAt
      const apps = nextUID
        ? client.getQueryData<NonNullable<typeof storeApps.data>>([
            "storeApps",
            nextUID,
          ])
        : undefined
      const grants = nextUID
        ? client.getQueryData<NonNullable<typeof grantsQuery.data>>([
            "crossAppGrants",
            nextUID,
          ])
        : undefined
      const denied =
        hasErrorStatus(storeApps.error, 401) ||
        hasErrorStatus(storeApps.error, 403) ||
        hasErrorStatus(grantsQuery.error, 401) ||
        hasErrorStatus(grantsQuery.error, 403)
      return { nextUID, apps, grants, denied }
    },
    ({ nextUID, apps, grants, denied }) => {
      if (!nextUID || nextUID !== uid || denied) {
        setAppsData(undefined)
        setGrantsData(undefined)
        setApprovedRows(reconcile([], "appId"))
        setActiveRows(reconcile([], "key"))
        setGranteeAppID("")
        setGranterAppID("")
      }
      uid = nextUID
      if (!nextUID || denied) return
      if (apps) {
        setAppsData(() => apps)
        setApprovedRows(reconcile(apps.apps ?? [], "appId"))
      }
      if (grants) {
        setGrantsData(() => grants)
        setActiveRows(
          reconcile(
            (grants.grants ?? [])
              .filter((g) => g.status === "active")
              .map((g) => ({
                ...g,
                key: JSON.stringify([g.granteeAppID, g.granterAppID, g.scope]),
              })),
            "key"
          )
        )
      }
    }
  )

  // Approved, listed apps — the only apps eligible for cross-app interop on
  // either end. Used both as the picker options and to resolve display names.
  const approvedApps = () => approvedRows

  const appName = (appID: string): string =>
    approvedApps().find((a) => a.appId === appID)?.name || appID

  const activeGrants = () => activeRows

  // Granter options exclude the chosen grantee — an app can't be granted access
  // to its own graph (that's the own-app boundary, not interop).
  const granterOptions = createMemo(() =>
    approvedApps().filter((a) => a.appId && a.appId !== granteeAppID())
  )

  createEffect(
    () => ({
      ids: new Set(approvedApps().map((app) => app.appId)),
      grantee: granteeAppID(),
      granter: granterAppID(),
    }),
    ({ ids, grantee, granter }) => {
      if (!ids.has(grantee)) setGranteeAppID("")
      if (granter === grantee || (granter !== ALLOW_ALL && !ids.has(granter)))
        setGranterAppID("")
    }
  )
  const canGrant = createMemo(
    () => !!granteeAppID() && !!granterAppID() && !grant.isPending
  )

  const submitGrant = () => {
    const grantee = granteeAppID()
    const granterSel = granterAppID()
    if (!canGrant()) return
    const isAllowAll = granterSel === ALLOW_ALL

    const doGrant = () => {
      grant
        .mutate({
          granteeAppID: grantee,
          granterAppID: isAllowAll ? "" : granterSel,
        })
        .then(() => {
          setGranteeAppID("")
          setGranterAppID("")
        })
        .catch(() => {})
    }

    if (isAllowAll) {
      // Allow-all is broad and de-emphasized: confirm deliberately.
      showConfirmationDialog({
        title: t(msg("Allow access to ALL your app workspaces?")),
        content: () => (
          <span>
            <span class="font-medium">{appName(grantee)}</span>{" "}
            <T>
              will be able to read every one of your other apps' workspaces,
              including apps you connect in the future. Granting a specific app
              instead is safer. You can revoke this anytime.
            </T>
          </span>
        ),
        confirmLabel: t(msg("Allow all")),
        cancelLabel: t(msg("Cancel")),
        variant: "destructive",
        onConfirm: doGrant,
      })
      return
    }
    doGrant()
  }

  const confirmRevoke = (g: CrossAppGrant) => {
    showConfirmationDialog({
      title: t(msg("Revoke cross-app access?")),
      content: () => (
        <span>
          <span class="font-medium">{appName(g.granteeAppID)}</span>{" "}
          <T>will no longer be able to read</T>{" "}
          {g.allowAll ? (
            <T>your other apps' workspaces</T>
          ) : (
            <span class="font-medium">{appName(g.granterAppID)}</span>
          )}
          <T>. Data it already read is not recalled.</T>
        </span>
      ),
      confirmLabel: t(msg("Revoke")),
      cancelLabel: t(msg("Cancel")),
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
          <T>Apps that can read your other apps' workspaces</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            Let one approved app read another app's isolated memory it keeps for
            you, like granting one tool access to another's data. Access is
            read-only, and you can revoke it anytime. Apps already read still
            keep whatever they cached.
          </T>
        </p>
      </div>

      {/* Existing grants */}
      <div class="space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <T>Active access</T>
        </h4>
        <Switch>
          <Match when={grantsQuery.isError && activeGrants().length === 0}>
            <ErrorState
              title={t(msg("Couldn't load cross-app access"))}
              message={t(
                msg(
                  "Something went wrong fetching your grants. Check your connection and try again."
                )
              )}
              onRetry={() => grantsQuery.refetch()}
            />
          </Match>
          <Match when={grantsData() === undefined && grantsQuery.isPending}>
            <p class="text-sm text-muted-foreground">
              <T>Loading…</T>
            </p>
          </Match>
          <Match when={activeGrants().length === 0}>
            <p class="text-sm text-muted-foreground">
              <T>No apps can read your other apps' workspaces.</T>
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
                      <T>can read</T>{" "}
                      <Show
                        when={!g.allowAll}
                        fallback={
                          <Badge
                            variant="outline"
                            class="ml-0.5 gap-1 text-amber-500"
                          >
                            <Globe class="h-3 w-3" />
                            <T>all your apps</T>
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
                    aria-label={t(msg("Revoke {{name}} access"), {
                      name: appName(g.granteeAppID),
                    })}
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
          <T>Grant access</T>
        </h4>
        <Switch>
          <Match when={storeApps.isError && approvedApps().length === 0}>
            <ErrorState
              title={t(msg("Couldn't load your apps"))}
              message={t(
                msg(
                  "Something went wrong fetching your approved apps. Check your connection and try again."
                )
              )}
              onRetry={() => storeApps.refetch()}
            />
          </Match>
          <Match when={appsData() === undefined && storeApps.isPending}>
            <p class="text-sm text-muted-foreground">
              <T>Loading apps…</T>
            </p>
          </Match>
          <Match when={approvedApps().length < 2}>
            <p class="text-sm text-muted-foreground">
              <T>
                You need at least two approved apps before you can share
                workspaces between them.
              </T>
            </p>
          </Match>
          <Match when={true}>
            <div class="space-y-3">
              <label class="block space-y-1">
                <span class="text-sm font-medium">
                  <T>App to grant</T>
                </span>
                <select
                  value={granteeAppID()}
                  onChange={(e) => setGranteeAppID(e.currentTarget.value)}
                  class="w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm"
                  aria-label={t(msg("App to grant access to"))}
                >
                  <option value="">{t(msg("Select an app…"))}</option>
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
                <span class="text-sm font-medium">
                  <T>Workspace it can read</T>
                </span>
                <select
                  value={granterAppID()}
                  onChange={(e) => setGranterAppID(e.currentTarget.value)}
                  disabled={!granteeAppID()}
                  class="w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm disabled:opacity-50"
                  aria-label={t(msg("Workspace the app can read"))}
                >
                  <option value="">
                    {t(msg("Select an app's workspace…"))}
                  </option>
                  <For each={granterOptions()}>
                    {(a) => (
                      <option value={a.appId}>{a.name || a.appId}</option>
                    )}
                  </For>
                  {/* Allow-all is de-emphasized: listed last and labeled broad. */}
                  <option value={ALLOW_ALL}>
                    {t(msg("All my apps (broad)"))}
                  </option>
                </select>
              </label>

              <Button size="sm" disabled={!canGrant()} onClick={submitGrant}>
                <Plus class="mr-1.5 h-4 w-4" />
                <T>Grant access</T>
              </Button>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default CrossAppInterop
