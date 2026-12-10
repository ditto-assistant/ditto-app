import { createSignal, For, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { toast } from "@/lib/toast"
import type { DittoAccountSession } from "@/lib/firebase"
import type { MachineConnectorService } from "@/types/desktopChannels"
import { refreshChannel } from "./local-chat-state"
import type { LocalStatus } from "./local-chat-model"
import {
  accountMayUseMachineConnector,
  machineConnectorGrants,
  machineConnectorGrantsFresh,
  setMachineConnectorShared,
} from "./machineConnectors"

function accountLabel(account: DittoAccountSession): string {
  return (
    account.profile?.name ||
    account.displayName ||
    (account.profile?.handle ? `@${account.profile.handle}` : "") ||
    account.email ||
    "Ditto account"
  )
}

/**
 * Sharing controls for a machine-level chat connector
 * (`desktop_machine_chat_connectors`). The connector session belongs to this
 * computer; each Ditto account signed in here can be given or refused access.
 * Stopping sharing takes effect at once, including for that account's cloud
 * agents.
 */
export default function MachineConnectorAccess(props: {
  service: MachineConnectorService
  serviceName: string
  status: LocalStatus | undefined
}) {
  const { user, accountSessions } = useAuth()
  const [pending, setPending] = createSignal<string | null>(null)
  const enabled = () => machineConnectorGrants().enabled
  const activeUid = () => user()?.uid ?? null
  const accounts = () => {
    const seen = new Set<string>()
    const all = [...accountSessions()]
    const active = user()
    // The active account may not be in the session list yet.
    if (active?.uid && !all.some((account) => account.uid === active.uid))
      all.push({
        id: active.uid,
        uid: active.uid,
        email: active.email ?? null,
        displayName: active.displayName ?? null,
        photoURL: active.photoURL ?? null,
        lastActiveAt: 0,
      })
    return all.filter((account) => {
      if (!account.uid || seen.has(account.uid)) return false
      seen.add(account.uid)
      return true
    })
  }

  const toggle = async (uid: string, shared: boolean) => {
    setPending(uid)
    try {
      await setMachineConnectorShared(props.service, uid, shared)
      if (uid === activeUid()) await refreshChannel(props.service)
    } catch {
      // A revoke can apply now yet fail to save; the refreshed mirror tells
      // the two apart without reading the error text.
      const stillShared = accountMayUseMachineConnector(uid, props.service)
      toast.error(
        shared
          ? `Couldn't share ${props.serviceName} with that account.`
          : !machineConnectorGrantsFresh()
            ? `Couldn't confirm whether ${props.serviceName} is still shared. Check again in a moment.`
            : stillShared
              ? `Couldn't stop sharing ${props.serviceName}.`
              : `Stopped sharing ${props.serviceName}, but couldn't save it. Try again before restarting Ditto.`
      )
    } finally {
      setPending(null)
    }
  }

  return (
    <>
      {/* grantRequired only comes from an enforcing shell, so the callout
          does not wait for the grants mirror to load. */}
      <Show when={props.status?.grantRequired && activeUid()}>
        <div
          class="ditto-local-update-callout"
          role="status"
          data-testid="machine-connector-grant-required"
        >
          <strong>{props.serviceName} is signed in on this computer</strong>
          <p>
            It isn't shared with this Ditto account yet. Share it to read and
            send here and to let this account's agents use it.
          </p>
          <div class="ditto-local-setup-actions">
            <button
              type="button"
              class="ditto-local-primary-action"
              disabled={pending() !== null}
              onClick={() => void toggle(activeUid()!, true)}
            >
              {pending() === activeUid()
                ? "Sharing…"
                : "Share with this account"}
            </button>
          </div>
        </div>
      </Show>
      <Show
        when={
          enabled() &&
          props.status?.connected &&
          accountMayUseMachineConnector(activeUid(), props.service)
        }
      >
        <fieldset
          class="ditto-local-update-callout"
          data-testid="machine-connector-access"
        >
          <legend class="sr-only">
            Ditto accounts that can use {props.serviceName}
          </legend>
          <strong>Ditto accounts that can use {props.serviceName}</strong>
          <p>
            {props.serviceName} stays signed in on this computer when you switch
            accounts. Only the accounts checked here, and their agents, can use
            it.
          </p>
          <For each={accounts()}>
            {(account) => {
              const uid = () => account.uid
              const shared = () =>
                accountMayUseMachineConnector(uid(), props.service)
              return (
                <label class="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={shared()}
                    disabled={pending() !== null}
                    onChange={(event) => {
                      const input = event.currentTarget
                      // Re-sync with the real grant once the update settles,
                      // including when it failed.
                      void toggle(uid(), input.checked).finally(() => {
                        input.checked = shared()
                      })
                    }}
                  />
                  <span>
                    {accountLabel(account)}
                    <Show when={uid() === activeUid()}>
                      <span class="text-(--ditto-muted)"> (this account)</span>
                    </Show>
                  </span>
                </label>
              )
            }}
          </For>
        </fieldset>
      </Show>
    </>
  )
}
