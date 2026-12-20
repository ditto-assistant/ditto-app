import { createSignal, For, onCleanup, Show } from "solid-js"
import type { ProposedAction } from "@/api/automations"
import { SovereignFactsUnlock } from "@/components/memories/SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import { isDesktopApp } from "@/lib/platform"
import { desktopJob, owner } from "@/lib/sovereign/desktopOwner"
import { readScope, startDesktop } from "@/lib/sovereign/desktopRuns"

export function DesktopPermission(props: { action: ProposedAction }) {
  const { user } = useAuth()
  const [confirm, setConfirm] = createSignal(false)

  const key = () => {
    const a = props.action
    const scope = readScope(a)
    if (
      scope &&
      isDesktopApp() &&
      user()?.uid === a.userId &&
      owner()?.() === a.userId
    )
      return JSON.stringify([
        a.id,
        a.runId,
        a.userId,
        a.automationId,
        a.status,
        scope,
      ])
  }
  const job = () => desktopJob(props.action.automationId)
  return (
    <Show
      keyed
      when={key()}
      fallback={
        <T>
          This action needs a supported device. Cloud approval is unavailable.
        </T>
      }
    >
      {(expected) => {
        let mounted = true
        onCleanup(() => {
          mounted = false
        })
        const scope = readScope(props.action)!
        return (
          <div class="space-y-2 text-sm">
            <Show
              when={job()}
              fallback={
                <Show
                  when={confirm()}
                  fallback={
                    <Button onClick={() => setConfirm(true)}>
                      <T>Set up background runs</T>
                    </Button>
                  }
                >
                  <p>
                    <T>
                      Allow this exact read for future scheduled runs of this
                      workflow while Ditto Desktop stays open, even when
                      minimized. Only completion is shared. Local results expire
                      after one minute.
                    </T>
                  </p>
                  <Show when={props.action.status === "pending"}>
                    <T>This also runs the pending action now.</T>
                  </Show>
                  <For each={scope.queries}>
                    {(q) => <p class="break-all">{q}</p>}
                  </For>
                  <Show when={scope.discord}>
                    {(d) => (
                      <p>
                        <T>Discord account</T> {d().account_id} · <T>Channel</T>{" "}
                        {d().channel_id} · <T>Message limit</T> {d().limit}
                      </p>
                    )}
                  </Show>
                  <SovereignFactsUnlock
                    vault
                    unlock={(request) =>
                      startDesktop(
                        props.action,
                        request,
                        () => mounted && confirm() && key() === expected
                      )
                    }
                  />
                  <Button onClick={() => setConfirm(false)}>
                    <T>Cancel</T>
                  </Button>
                </Show>
              }
            >
              {(active) => (
                <>
                  <Show
                    when={!active().failed}
                    fallback={
                      <T>
                        Background runs stopped. Check the latest run before
                        trying again.
                      </T>
                    }
                  >
                    <T>
                      Background permission is active for this workflow on this
                      desktop.
                    </T>
                    <Show keyed when={active().result}>
                      {(lines) => {
                        const [show, setShow] = createSignal(false)
                        return (
                          <Show
                            when={show()}
                            fallback={
                              <Button onClick={() => setShow(true)}>
                                <T>View latest local results</T>
                              </Button>
                            }
                          >
                            <For each={lines} fallback={<T>No matches</T>}>
                              {(line) => <p class="break-all">{line}</p>}
                            </For>
                            <Button onClick={() => setShow(false)}>
                              <T>Hide</T>
                            </Button>
                          </Show>
                        )
                      }}
                    </Show>
                  </Show>
                  <Button
                    onClick={() => {
                      setConfirm(false)
                      active().stop()
                    }}
                  >
                    <T>Stop and clear</T>
                  </Button>
                </>
              )}
            </Show>
          </div>
        )
      }}
    </Show>
  )
}
