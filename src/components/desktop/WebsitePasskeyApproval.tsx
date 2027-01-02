import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { T } from "@/i18n"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { useAuth } from "@/hooks/useAuth"
import {
  useSovereignMemoryEnabled,
  useSovereignStatus,
} from "@/hooks/useSovereignMemory"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import {
  unlockWebsiteRequest,
  type WebsiteRequest,
} from "@/lib/sovereign/websitePasskeys"

export default function WebsitePasskeyApproval(props: {
  request: WebsiteRequest & { requestId: string }
  current: () => boolean
  setVaultBusy: (busy: boolean) => void
}) {
  const auth = useAuth()
  const enabled = useSovereignMemoryEnabled()
  const status = useSovereignStatus(enabled)
  const req = props.request
  const { uid } = req.vault
  const [password, setPassword] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  const [session, setSession] =
    createSignal<Awaited<ReturnType<typeof unlockWebsiteRequest>>>()
  let generation = 0
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const available = () =>
    enabled() &&
    status.isSuccess &&
    status.data?.enrolled &&
    auth.user()?.uid === uid
  const current = () => !disposed && available() && props.current()
  function clear() {
    generation++
    clearTimeout(timer)
    setPassword("")
    session()?.close()
    setSession(undefined)
  }
  function cancelOnHide() {
    if (document.hidden) clear()
  }
  document.addEventListener("visibilitychange", cancelOnHide)
  onCleanup(() => {
    disposed = true
    props.setVaultBusy(false)
    document.removeEventListener("visibilitychange", cancelOnHide)
    clear()
  })

  async function unlock(event: SubmitEvent) {
    event.preventDefault()
    if (!event.isTrusted || busy() || !current() || !password()) return
    setError(false)
    setBusy(true)
    const attemptId = ++generation
    const attempt = unlockWebsiteRequest(
      {
        uid,
        store: createBrowserDeviceStore(),
        transport: sovereignHttpTransport,
        async deliver(response) {
          if (!current() || document.hidden || generation !== attemptId)
            return false
          const result =
            await window.dittoDesktop?.securityKeyBridge?.completeVault?.(
              req.requestId,
              uid,
              { ...response, clientDataJSON: req.vault.clientDataJSON }
            )
          return result?.ok === true
        },
        current: () =>
          attemptId === generation && current() && !document.hidden,
      },
      req,
      password()
    )
    setPassword("")
    try {
      const opened = await attempt
      if (attemptId !== generation || !current() || document.hidden) {
        opened.close()
        return
      }
      setSession(opened)
      timer = setTimeout(clear, 60000)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  async function approve(event: MouseEvent, id?: string) {
    const open = session()
    if (!event.isTrusted || document.hidden || !current() || busy() || !open)
      return
    clearTimeout(timer)
    props.setVaultBusy(true)
    setBusy(true)
    setError(false)
    try {
      await open.approve(id)
    } catch {
      if (!disposed) setError(true)
    } finally {
      if (!disposed) props.setVaultBusy(false)
      clear()
      setBusy(false)
    }
  }
  return (
    <Show when={available()}>
      <section class="mt-4 space-y-3 rounded-lg border border-primary/30 p-3">
        <h3 class="text-sm font-semibold">
          <T>Sovereign Vault</T>
        </h3>
        <Show
          when={session()}
          keyed
          fallback={
            <form class="space-y-2" onSubmit={unlock}>
              <label class="block text-sm">
                <T>Vault passphrase</T>
                <Input
                  type="password"
                  autocomplete="off"
                  value={password()}
                  onInput={(e) => setPassword(e.currentTarget.value)}
                  disabled={busy()}
                />
              </label>
              <Button type="submit" disabled={busy() || !password()}>
                <T>Unlock vault</T>
              </Button>
            </form>
          }
        >
          {(opened) => (
            <Show
              when={req.operation === "create"}
              fallback={
                <For
                  each={opened.accounts}
                  fallback={
                    <p class="text-sm">
                      <T>
                        No matching passkey. Use your security key or choose
                        another sign-in method on the website.
                      </T>
                    </p>
                  }
                >
                  {(account) => (
                    <Button
                      class="w-full"
                      disabled={busy()}
                      onClick={(event) => void approve(event, account.id)}
                    >
                      <T>Sign in as</T>{" "}
                      <bdi class="truncate">{account.account}</bdi>
                    </Button>
                  )}
                </For>
              }
            >
              <Button
                class="w-full"
                disabled={busy()}
                onClick={(event) => void approve(event)}
              >
                <T>Save passkey for</T>{" "}
                <bdi class="truncate">{req.userName}</bdi>
              </Button>
            </Show>
          )}
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-sm text-destructive">
            <T>
              Couldn’t complete this request. Check your Vault passphrase and
              the account on the website, then try again.
            </T>
          </p>
        </Show>
      </section>
    </Show>
  )
}
