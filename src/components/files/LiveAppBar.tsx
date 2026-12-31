import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
import { toast } from "@/lib/toast"
import {
  type DeployedAppAccess,
  getDeployedAppAccess,
  setDeployedAppAccess,
} from "@/api/deployedApps"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import {
  deployedAppServiceName,
  forgetDeployedApp,
  openDeployedAppInNewTab,
} from "@/lib/deployedAppUrl"
import { notifyError } from "@/lib/errors"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { DittoHTTPError, getErrorCode, hasErrorStatus } from "@/types/errors"

type Access = DeployedAppAccess["access"]
type State =
  | { kind: "loading" }
  | { kind: "error" }
  // Nothing to show or manage: the app was published before apps were
  // registered, the viewer only subscribes to its space, or this backend has
  // no access settings yet.
  | { kind: "unmanaged" }
  | { kind: "ready"; app: DeployedAppAccess }

/** The backend answered no before saving anything (every 4xx it sends). */
const refused = (error: unknown) =>
  error instanceof DittoHTTPError && error.status >= 400 && error.status < 500

/**
 * The bar above a deployed Ditto Code project's files: open the live app, and
 * (for people who may change the space's apps) choose who may open it: anyone
 * with the link, or only this space's members. Access is read and written
 * through /api/v5/deployed-apps/{service} (DITTO-818).
 */
export default function LiveAppBar(props: { serviceUrl: string }) {
  const t = useT()
  const { user } = useAuth()
  const service = () => deployedAppServiceName(props.serviceUrl)
  const [state, setState] = createSignal<State>({ kind: "loading" })
  const [saving, setSaving] = createSignal(false)

  // Effects never suspend, so loading the mode here cannot blank the preview.
  // Read again for another account: what one may see and change is theirs.
  createEffect(
    () => ({ name: service(), uid: user()?.uid }),
    ({ name, uid }) => {
      if (!name || !uid) {
        setState({ kind: "unmanaged" })
        return
      }
      setState({ kind: "loading" })
      let current = true
      getDeployedAppAccess(name)
        .then((app) => {
          if (current) setState({ kind: "ready", app })
        })
        .catch((error: unknown) => {
          if (!current) return
          if (
            hasErrorStatus(error, 404) ||
            getErrorCode(error) === "deployed_apps_unavailable"
          ) {
            setState({ kind: "unmanaged" })
            return
          }
          console.warn("[deployed-app] could not read access", error)
          setState({ kind: "error" })
        })
      return () => {
        current = false
      }
    }
  )

  // Whether an answer for this app and account still belongs on screen.
  const showing = (name: string, uid: string | undefined) =>
    service() === name && user()?.uid === uid

  // Counts changes, so a slow re-read started by a failed one cannot replace
  // what a later change saved.
  let changes = 0

  const change = async (name: string, next: Access) => {
    const uid = user()?.uid
    const turn = ++changes
    let mayHaveSaved = true
    setSaving(true)
    try {
      const app = await setDeployedAppAccess(name, next)
      if (!showing(name, uid)) return
      setState({ kind: "ready", app })
      toast.success(
        app.access === "space"
          ? t(msg("Only members of this space can open the app now"))
          : t(msg("Anyone with the link can open the app now"))
      )
    } catch (error) {
      mayHaveSaved = !refused(error)
      if (!showing(name, uid)) return
      // The backend records the mode before it applies the app's own URL
      // policy, so after a failure show what is actually saved.
      void reload(name, uid, turn)
      if (getErrorCode(error) === "deployed_app_access_pending") {
        toast.info(
          t(
            msg(
              "Saved. Opening it from Ditto already follows the new setting; the app's own link catches up when you publish it again."
            )
          )
        )
        return
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't change who can open this app")),
        where: "live-app-access",
      })
    } finally {
      // The cached address may now be wrong. Forgetting it reloads an open
      // private preview, so not for a change that never happened.
      if (mayHaveSaved) forgetDeployedApp(name)
      setSaving(false)
    }
  }

  const reload = async (
    name: string,
    uid: string | undefined,
    turn: number
  ) => {
    const latest = () => turn === changes && showing(name, uid)
    try {
      const app = await getDeployedAppAccess(name)
      if (latest()) setState({ kind: "ready", app })
    } catch (error) {
      console.warn("[deployed-app] could not re-read access", error)
      // The mode shown may no longer be the saved one; don't present it as
      // current.
      if (latest()) setState({ kind: "error" })
    }
  }

  const ready = () => {
    const current = state()
    return current.kind === "ready" ? current.app : undefined
  }

  return (
    <div class="live-app-bar" role="group" aria-label={t(msg("Live app"))}>
      <span class="live-app-label">
        <T>Live app</T>
      </span>
      <Switch>
        <Match when={ready()}>
          {(app) => (
            <span class="live-app-access" data-access={app().access}>
              {app().access === "space" ? (
                <T>Space members only</T>
              ) : (
                <T>Anyone with the link</T>
              )}
            </span>
          )}
        </Match>
        <Match when={state().kind === "error"}>
          <span class="live-app-access" data-access="unknown">
            <T>Couldn't load who can open this app</T>
          </span>
        </Match>
      </Switch>
      <div class="live-app-actions">
        <Show when={ready()?.canManage ? ready() : undefined}>
          {(app) => (
            <button
              type="button"
              {...busyControlAttrs(saving())}
              onClick={() => {
                if (saving()) return
                void change(
                  app().serviceName,
                  app().access === "space" ? "public" : "space"
                )
              }}
            >
              {app().access === "space" ? (
                <T>Make public</T>
              ) : (
                <T>Make private to space</T>
              )}
            </button>
          )}
        </Show>
        <button
          type="button"
          class="is-primary"
          onClick={() => void openDeployedAppInNewTab(props.serviceUrl, t)}
        >
          <T>Open app</T>
        </button>
      </div>
    </div>
  )
}
