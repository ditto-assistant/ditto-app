import { createEffect, createSignal, Match, on, Show, Switch } from "solid-js"
import { toast } from "sonner-solid"
import {
  type DeployedAppAccess,
  getDeployedAppAccess,
  setDeployedAppAccess,
} from "@/api/deployedApps"
import { msg, T, useT } from "@/i18n"
import {
  deployedAppServiceName,
  forgetDeployedApp,
  openDeployedAppInNewTab,
} from "@/lib/deployedAppUrl"
import { notifyError } from "@/lib/errors"
import { getErrorCode, hasErrorStatus } from "@/types/errors"

type Access = DeployedAppAccess["access"]
type State =
  | { kind: "loading" }
  | { kind: "error" }
  // Published before apps were registered, or a space the viewer only
  // subscribes to: nothing to show or manage until it is published again.
  | { kind: "unmanaged" }
  | { kind: "ready"; app: DeployedAppAccess }

/**
 * The bar above a deployed Ditto Code project's files: open the live app, and
 * (for people who may change the space's apps) choose who may open it: anyone
 * with the link, or only this space's members. Access is read and written
 * through /api/v5/deployed-apps/{service} (DITTO-818).
 */
export default function V2LiveAppBar(props: { serviceUrl: string }) {
  const t = useT()
  const service = () => deployedAppServiceName(props.serviceUrl)
  const [state, setState] = createSignal<State>({ kind: "loading" })
  const [saving, setSaving] = createSignal(false)

  // Effects never suspend, so loading the mode here cannot blank the preview.
  createEffect(
    on(service, (name) => {
      setState({ kind: "loading" })
      if (!name) return
      getDeployedAppAccess(name)
        .then((app) => {
          if (service() === name) setState({ kind: "ready", app })
        })
        .catch((error: unknown) => {
          if (service() !== name) return
          if (hasErrorStatus(error, 404)) {
            setState({ kind: "unmanaged" })
            return
          }
          console.warn("[deployed-app] could not read access", error)
          setState({ kind: "error" })
        })
    })
  )

  const change = async (name: string, next: Access) => {
    setSaving(true)
    try {
      const app = await setDeployedAppAccess(name, next)
      if (service() !== name) return
      setState({ kind: "ready", app })
      toast.success(
        app.access === "space"
          ? t(msg("Only members of this space can open the app now"))
          : t(msg("Anyone with the link can open the app now"))
      )
    } catch (error) {
      if (service() !== name) return
      // The backend records the mode before it applies the app's own URL
      // policy, so after a failure show what is actually saved.
      void reload(name)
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
      // Any cached address for this app may now be wrong.
      forgetDeployedApp(name)
      setSaving(false)
    }
  }

  const reload = async (name: string) => {
    try {
      const app = await getDeployedAppAccess(name)
      if (service() === name) setState({ kind: "ready", app })
    } catch (error) {
      console.warn("[deployed-app] could not re-read access", error)
      // The mode shown may no longer be the saved one; don't present it as
      // current.
      if (service() === name) setState({ kind: "error" })
    }
  }

  const ready = () => {
    const current = state()
    return current.kind === "ready" ? current.app : undefined
  }

  return (
    <div class="v2-live-app-bar" role="group" aria-label={t(msg("Live app"))}>
      <span class="v2-live-app-label">
        <T>Live app</T>
      </span>
      <Switch>
        <Match when={ready()}>
          {(app) => (
            <span class="v2-live-app-access" data-access={app().access}>
              {app().access === "space" ? (
                <T>Space members only</T>
              ) : (
                <T>Anyone with the link</T>
              )}
            </span>
          )}
        </Match>
        <Match when={state().kind === "error"}>
          <span class="v2-live-app-access" data-access="unknown">
            <T>Couldn't load who can open this app</T>
          </span>
        </Match>
      </Switch>
      <div class="v2-live-app-actions">
        <Show when={ready()?.canManage ? ready() : undefined}>
          {(app) => (
            <button
              type="button"
              disabled={saving()}
              onClick={() =>
                void change(
                  app().serviceName,
                  app().access === "space" ? "public" : "space"
                )
              }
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
