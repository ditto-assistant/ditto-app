import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, onSettled, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { TELEPORT_CAPSULES_QUERY_KEY } from "@/hooks/useTeleport"
import { msg, T, useT } from "@/i18n"
import {
  desktopIdentity,
  DesktopIdentityError,
  unwrapIdentity,
} from "@/lib/desktopIdentity"

interface TeleportPlan {
  root?: string
  repos?: unknown[]
}

/** Teleports the project chosen in Ditto Code on this computer. */
export default function DesktopTeleport() {
  const t = useT()
  const queryClient = useQueryClient()
  const api = desktopIdentity()
  const [plan, setPlan] = createSignal<TeleportPlan>()
  const [progress, setProgress] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [done, setDone] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()
  onSettled(() =>
    api?.onEvent((event) => {
      if (event.type === "teleport-progress")
        setProgress(event.progress.trim().split("\n").at(-1) ?? "")
    })
  )

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(undefined)
    try {
      await work()
    } catch (error) {
      setProblem(
        error instanceof DesktopIdentityError &&
          error.code === "refused" &&
          error.userMessage
          ? error.userMessage
          : t(
              msg("Teleport could not finish. Check the project and try again.")
            )
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={api}>
      <SettingsGroup
        title={t(msg("Teleport from this computer"))}
        description={t(
          msg(
            "Uses the project chosen in Ditto Code. Preview what would be sent before uploading anything."
          )
        )}
      >
        <div class="space-y-3">
          <div class="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy()}
              onClick={() =>
                void run(async () => {
                  setPlan(
                    (await unwrapIdentity(api!.teleportPlan())) as TeleportPlan
                  )
                })
              }
            >
              <T>Preview</T>
            </Button>
            <Button
              disabled={busy() || !plan()}
              onClick={() =>
                void run(async () => {
                  setDone(false)
                  await unwrapIdentity(api!.teleportPush(false))
                  void queryClient.invalidateQueries({
                    queryKey: [TELEPORT_CAPSULES_QUERY_KEY],
                  })
                  setDone(true)
                })
              }
            >
              <T>Teleport project</T>
            </Button>
          </div>
          <Show when={plan()}>
            {(current) => (
              <p class="break-all text-sm text-muted-foreground">
                {current().root} · {current().repos?.length ?? 0}{" "}
                <T>repositories</T>
              </p>
            )}
          </Show>
          <Show when={busy() && progress()}>
            <p class="text-sm text-muted-foreground" role="status">
              {progress()}
            </p>
          </Show>
          <Show when={done()}>
            <p class="text-sm" role="status">
              <T>Teleported. It appears in your capsules below.</T>
            </p>
          </Show>
          <Show when={problem()}>
            <p role="alert" class="text-sm text-muted-foreground">
              {problem()}
            </p>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
