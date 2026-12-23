import { createSignal, For, Show } from "solid-js"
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

export default function TelegramPanel(props: { agent?: string; kg?: string }) {
  const t = useT()
  const ring = useSecretsKeyring()
  const list = useSecretsList()
  const [settingUp, setSettingUp] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [editing, setEditing] = createSignal<SecretMetadata>()
  const [choice, setChoice] = createSignal("")
  const vault = () => (ring.isSuccess ? queryData(ring) : undefined)
  const bots = () =>
    list.isSuccess
      ? (queryData(list)?.secrets.filter(
          (s) => s.provider === "telegram_bot"
        ) ?? [])
      : []
  const selected = () => bots().find((s) => key(s) === choice())
  return (
    <section
      class="min-w-0 space-y-3 break-words text-sm"
      data-testid="telegram-setup"
    >
      <p>
        <T>
          Connect your own bot without signing in to personal Telegram. Each bot
          needs a separate secret and a paid chat plan.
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
          group privacy on. Enter the token and vault passphrase only in the
          secure form. Never send them or a pairing code in chat.
        </T>
      </p>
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
      <Show when={!settingUp() && vault()?.configured}>
        <label class="block">
          <T>Verified bot</T>
          <select
            class="mt-1 block w-full rounded-md border bg-background p-2"
            value={choice()}
            onChange={(e) => setChoice(e.currentTarget.value)}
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
          <Button
            size="sm"
            onClick={() => {
              setEditing(undefined)
              setOpen(true)
            }}
          >
            <T>Add bot</T>
          </Button>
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
        <SecretFormDialog
          open={open()}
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
