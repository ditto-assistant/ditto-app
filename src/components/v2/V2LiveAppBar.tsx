import { createEffect, createSignal, on, Show } from "solid-js"
import { toast } from "sonner-solid"
import { getDeployedAppAccess, setDeployedAppAccess } from "@/api/deployedApps"
import { msg, T, useT } from "@/i18n"
import { openDeployedAppInNewTab } from "@/lib/deployedAppUrl"
import { notifyError } from "@/lib/errors"

type Access = "public" | "space"

/**
 * The bar above a deployed Ditto Code project's files: open the live app, and
 * choose who may open it (anyone with the link, or only this space's members).
 * Access is read and written through /api/v5/deployed-apps (DITTO-818).
 */
export default function V2LiveAppBar(props: {
  serviceUrl: string
  kgId: string
  projectDir: string
}) {
  const t = useT()
  const [access, setAccess] = createSignal<Access | undefined>()
  const [saving, setSaving] = createSignal(false)

  // Effects never suspend, so loading the mode here cannot blank the preview.
  createEffect(
    on(
      () => [props.kgId, props.projectDir] as const,
      ([kg, dir]) => {
        setAccess(undefined)
        getDeployedAppAccess(kg, dir)
          .then((app) => {
            if (props.kgId === kg && props.projectDir === dir) {
              setAccess(app.access)
            }
          })
          .catch((error: unknown) => {
            console.warn("[deployed-app] could not read access", error)
          })
      }
    )
  )

  const change = async (next: Access) => {
    setSaving(true)
    try {
      const app = await setDeployedAppAccess(props.kgId, props.projectDir, next)
      setAccess(app.access)
      toast.success(
        app.access === "space"
          ? t(msg("Only members of this space can open the app now"))
          : t(msg("Anyone with the link can open the app now"))
      )
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't change who can open this app")),
        where: "live-app-access",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div class="v2-live-app-bar" role="group" aria-label={t(msg("Live app"))}>
      <span class="v2-live-app-label">
        <T>Live app</T>
      </span>
      <Show when={access()}>
        {(mode) => (
          <span class="v2-live-app-access" data-access={mode()}>
            {mode() === "space" ? (
              <T>Space members only</T>
            ) : (
              <T>Anyone with the link</T>
            )}
          </span>
        )}
      </Show>
      <div class="v2-live-app-actions">
        <Show when={access()}>
          {(mode) => (
            <button
              type="button"
              disabled={saving()}
              onClick={() =>
                void change(mode() === "space" ? "public" : "space")
              }
            >
              {mode() === "space" ? (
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
          onClick={() => void openDeployedAppInNewTab(props.serviceUrl)}
        >
          <T>Open app</T>
        </button>
      </div>
    </div>
  )
}
