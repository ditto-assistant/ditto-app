import { useAuth } from "@/hooks/useAuth"
import TelegramCreate, { type TelegramDraft } from "./TelegramCreate"
import { createMemo, createSignal, For, Show, untrack } from "solid-js"
import type { SecretMetadata } from "@/api/secrets"
import { useSecretsKeyring, useSecretsList } from "@/hooks/useSecrets"
import { queryData } from "@/lib/queryData"
import { msg, T, useT } from "@/i18n"
import { Button } from "@/components/ui/button"
import SecretFormDialog from "./secrets/SecretFormDialog"
import TelegramBotSetup from "./secrets/TelegramBotSetup"
import VaultSetupCard from "./secrets/VaultSetupCard"

const key = (s: SecretMetadata) =>
  JSON.stringify([s.scope, s.name, s.providerAccount?.id, s.updatedAt])

type PanelProps = { agent?: string; kg?: string; draft?: TelegramDraft }
export default function TelegramPanel(props: PanelProps) {
  const { user } = useAuth()
  return (
    <Show
      keyed
      when={user()?.uid && JSON.stringify([user()?.uid, props.agent, props.kg])}
    >
      {(_identity) => <Panel {...props} />}
    </Show>
  )
}
function Panel(props: PanelProps) {
  const [adding, setAdding] = createSignal(
    untrack(() => !!props.agent && props.draft?.mode !== "manage")
  )
  const [generation, setGeneration] = createSignal(1)
  let focusNew: (() => void) | undefined
  const [saved, setSaved] = createSignal<SecretMetadata>()

  const t = useT()
  const ring = useSecretsKeyring()
  const list = useSecretsList()
  const [settingUp, setSettingUp] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [editing, setEditing] = createSignal<SecretMetadata>()
  const [choice, setChoice] = createSignal("")
  const vault = () => (ring.isSuccess ? queryData(ring) : undefined)
  const ready = () => !!vault()?.configured && list.isSuccess
  // Wait for the authoritative names before allocating a default. Keep only
  // the mounted controls on a transient error, never stale vault authority.
  const mounted = createMemo((previous: boolean | undefined) =>
    vault()?.configured === false ? false : previous || ready()
  )
  const [saving, setSaving] = createSignal(false)
  const [needsRefresh, setNeedsRefresh] = createSignal(false)
  const bots = () =>
    list.isSuccess
      ? (queryData(list)?.secrets.filter(
          (s) => s.provider === "telegram_bot"
        ) ?? [])
      : []
  const selected = () => bots().find((s) => key(s) === choice()) ?? saved()
  return (
    <section
      class="min-w-0 space-y-3 break-words text-sm"
      data-testid="telegram-setup"
    >
      <p>
        <T>
          Use the masked fields only. Never send credentials or pairing codes in
          chat.
        </T>
      </p>
      <details>
        <summary class="cursor-pointer">
          <T>Need a BotFather token?</T>
        </summary>
        <p>
          <T>
            Connect your own bot without signing in to personal Telegram. Each
            bot needs a separate secret and a paid chat plan.
          </T>
        </p>
        <p>
          <T>Open</T>{" "}
          <a
            class="underline"
            href="https://t.me/BotFather"
            target="_blank"
            rel="noreferrer"
          >
            @BotFather
          </a>{" "}
          <T>
            and send /newbot. Choose a name and a username ending in bot. Keep
            group privacy on.
          </T>
        </p>
      </details>
      <Show when={ring.isError || list.isError}>
        <Button
          onClick={() => {
            void ring.refetch()
            void list.refetch()
          }}
        >
          <T>Retry loading Secrets</T>
        </Button>
      </Show>
      <Show when={settingUp() || vault()?.configured === false}>
        <VaultSetupCard
          onSetupStarted={() => setSettingUp(true)}
          onSetupFailed={() => setSettingUp(false)}
          onCreated={() => {
            setSettingUp(false)
            void ring.refetch()
          }}
        />
      </Show>
      <Show when={!settingUp() && mounted()}>
        <Show keyed when={generation()}>
          {(_generation) => (
            <TelegramCreate
              agent={props.agent ?? "personal"}
              kg={props.kg ?? ""}
              draft={props.draft}
              visible={adding() && ready()}
              onBusy={setSaving}
              ready={ready()}
              vault={vault()}
              secrets={list.isSuccess ? (queryData(list)?.secrets ?? []) : []}
              close={() => setAdding(false)}
              expose={(fn) => {
                focusNew = fn
              }}
              saved={(s) => {
                setNeedsRefresh(!s.providerAccount?.id)
                setSaved(s.providerAccount?.id ? s : undefined)
                setChoice(s.providerAccount?.id ? key(s) : "")
                setAdding(false)
                setGeneration((v) => v + 1)
                void list.refetch()
              }}
            />
          )}
        </Show>
        <Show when={ready()}>
          <Show when={needsRefresh()}>
            <p role="status">
              <T>
                Saved. Select the verified bot below after its identity
                refreshes.
              </T>
            </p>
          </Show>
          <Show when={!adding()}>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setChoice("")
                setNeedsRefresh(false)
                setSaved(undefined)
                setAdding(true)
                focusNew?.()
              }}
            >
              <T>Add bot</T>
            </Button>
          </Show>
          <Show when={saved()}>
            <p role="status">
              <T>
                Bot verified and saved. Choose Connect bot, then pair privately.
              </T>
            </p>
          </Show>
          <Show when={bots().length > 0}>
            <label class="block">
              <T>Verified bot</T>
              <select
                class="mt-1 block w-full rounded-md border bg-background p-2"
                disabled={saving()}
                value={choice()}
                onChange={(e) => {
                  setNeedsRefresh(false)
                  setSaved(undefined)
                  setChoice(e.currentTarget.value)
                  if (e.currentTarget.value) setAdding(false)
                }}
              >
                <option value="">{t(msg("Choose a saved bot"))}</option>
                <For each={bots()}>
                  {(s) => (
                    <option value={key(s)}>
                      {s.providerAccount?.label} · {s.scope} {s.name}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <div class="flex flex-wrap gap-2">
              <Show when={selected()}>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditing(selected())
                    setOpen(true)
                  }}
                >
                  <T>Rotate token</T>
                </Button>
              </Show>
            </div>
          </Show>
          <Show keyed when={selected()}>
            {(s) => (
              <TelegramBotSetup
                secret={s}
                initialAgent={props.agent}
                initialKG={props.kg}
                inline
              />
            )}
          </Show>
        </Show>
        <SecretFormDialog
          open={open() && ready()}
          initialProvider="telegram_bot"
          secret={editing()}
          wallet={vault()?.wallet}
          hasPassphrase={vault()?.hasPassphrase}
          onClose={() => setOpen(false)}
          onSaved={(s) => {
            setChoice(key(s))
            void list.refetch()
          }}
        />
      </Show>
    </section>
  )
}
