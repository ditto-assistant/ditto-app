import { createSignal, For, onCleanup, Show } from "solid-js"
import type { ProposedAction } from "@/api/automations"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { SovereignFactsUnlock } from "@/components/memories/SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import { localQueries, recallLocally } from "@/lib/sovereign/deviceRecall"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"

export function DeviceRecall(props: {
  action: ProposedAction
  done: () => void
}) {
  const { user } = useAuth()
  const [hits, setHits] = createSignal<string[]>()
  const [show, setShow] = createSignal(false)
  let generation = 0
  let mounted = true
  const [failed, setFailed] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    generation++
    clearTimeout(timer)
    setShow(false)
    if (hits()) {
      setHits(undefined)
      props.done()
    }
  }
  const hide = () => {
    if (document.hidden) clear()
  }
  document.addEventListener("visibilitychange", hide)
  onCleanup(() => {
    mounted = false
    generation++
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", hide)
  })
  return (
    <Show
      when={props.action.userId === user()?.uid && localQueries(props.action)}
      fallback={
        <T>
          This action needs a supported device. Cloud approval is unavailable.
        </T>
      }
    >
      <p>
        <T>
          Search personal facts and memories on this device. Only completion is
          shared. Results disappear after one minute.
        </T>
      </p>
      <For each={localQueries(props.action)}>
        {(q) => <p class="break-all">{q}</p>}
      </For>
      <Show
        when={hits()}
        fallback={
          <Show
            when={show()}
            fallback={
              <>
                <Show when={failed()}>
                  <p role="alert">
                    <T>
                      Couldn’t complete the local search. Check its status and
                      try again.
                    </T>
                  </p>
                </Show>
                <Button
                  onClick={() => {
                    setFailed(false)
                    setShow(true)
                  }}
                >
                  <T>Search on this device</T>
                </Button>
              </>
            }
          >
            <SovereignFactsUnlock
              vault
              unlock={async (request) => {
                const uid = props.action.userId
                const attempt = ++generation
                const current = () =>
                  generation === attempt &&
                  user()?.uid === uid &&
                  !document.hidden
                try {
                  const result = await recallLocally(
                    {
                      uid,
                      current,
                      store: createBrowserDeviceStore(),
                      transport: sovereignHttpTransport,
                      platform: "web",
                    },
                    props.action,
                    request
                  )
                  if (current()) {
                    setHits(result)
                    timer = setTimeout(clear, 60000)
                  } else if (mounted) props.done()
                } catch {
                  if (current()) {
                    setShow(false)
                    setFailed(true)
                  }
                  if (mounted) props.done()
                }
              }}
            />
          </Show>
        }
      >
        <For each={hits()} fallback={<T>No matching memories</T>}>
          {(v) => <p class="break-all">{v}</p>}
        </For>
        <Button onClick={clear}>
          <T>Close results</T>
        </Button>
      </Show>
    </Show>
  )
}
