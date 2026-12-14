import { createSignal, For, Show } from "solid-js"
import {
  AuthRequiredError,
  getErrorStatus,
  ResponseValidationError,
} from "@/types/errors"
import { z } from "zod"
import type { SecretMetadata } from "@/api/secrets"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useChatAgents } from "@/hooks/useChatAgents"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const statusSchema = z.object({
  state: z.string(),
  name: z.string(),
  agent: z.string(),
  kg: z.string(),
  groups: z.boolean(),
  paired: z.boolean(),
})

export default function TelegramBotSetup(props: { secret: SecretMetadata }) {
  const t = useT()
  const [info, setInfo] = createSignal<z.infer<typeof statusSchema>>()
  const [state, setState] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [agent, setAgent] = createSignal("")
  const [groups, setGroups] = createSignal(false)
  const [code, setCode] = createSignal("")
  const agents = useChatAgents({
    dittoAgentsOnly: true,
    enabled: () => !!state(),
  })
  const choices = () =>
    (agents.data?.agents ?? []).filter(
      (a) =>
        a.status === "active" &&
        a.mainThreadId &&
        (a.kind === "main" || a.kind === "chat")
    )
  const selected = () => choices().find((a) => a.id === agent())
  const run = async (action: string) => {
    if (busy()) return
    setBusy(true)
    try {
      const result = await fetchDittoAPIOrThrow(
        (uid) => `/api/v2/users/${uid}/telegram-bot`,
        statusSchema,
        {
          method: "POST",
          body: {
            action,
            secret: props.secret.name,
            scope: props.secret.scope,
            ...(action === "connect"
              ? {
                  agent: selected()?.id,
                  kg: selected()?.kgId,
                  groups: groups(),
                }
              : {}),
            ...(action === "confirm" ? { code: code().trim() } : {}),
          },
        }
      )
      if (
        result.name ||
        result.state === "disconnected" ||
        result.state === "cleanup"
      )
        setInfo(result)
      setState(result.state)
    } catch (error) {
      // Never render a raw response for a request containing a pairing code.
      if (error instanceof ResponseValidationError) setState("version")
      else if (error instanceof AuthRequiredError) setState("http401")
      else {
        const status = getErrorStatus(error)
        setState(
          status && status >= 500 ? "retry" : "http" + (status ?? "offline")
        )
      }
    } finally {
      setCode("")
      setBusy(false)
    }
  }
  const message = () => {
    switch (state()) {
      case "http401":
        return t(msg("Sign in again to manage this bot."))
      case "http402":
        return t(msg("Connecting a bot requires a paid chat plan."))
      case "http403":
        return t(msg("Check account permissions and consent in Ditto."))
      case "http429":
        return t(msg("Too many requests. Wait a minute and try again."))
      case "version":
      case "http404":
        return t(msg("Update Ditto and refresh to manage Telegram bots."))
      case "httpoffline":
        return t(msg("Check your internet connection and try again."))
      case "retry":
        return t(msg("Telegram is unavailable. Refresh status shortly."))
      case "disconnected":
        return t(
          msg(
            "Choose an agent in the current Space you own. Only its main thread can supply private answers. Actions require approval in Ditto."
          )
        )
      case "foreign":
      case "conflict":
        return t(
          msg(
            "This bot is connected elsewhere. Disconnect it there first, or create another bot."
          )
        )
      case "waiting":
        return t(
          msg(
            "Send /start privately to your bot. Enter the code it sends within five minutes. Never use a code from someone else."
          )
        )
      case "code":
        return t(msg("Check the code or send /start again after five minutes."))
      case "ready":
        return t(msg("Paired. Send a private question in Telegram."))
      case "sent":
        return t(msg("Test sent. Check your private chat."))
      case "agent":
        return t(
          msg(
            "Select an active agent in a Space you own. Disconnect first to change an existing selection."
          )
        )
      case "credential":
        return t(
          msg("Check the token with BotFather. Rotate it here, then reconnect.")
        )
      case "drift":
        return t(
          msg(
            "The webhook changed. Check the other service before reconnecting."
          )
        )
      case "cleanup":
        return t(
          msg(
            "Ditto stopped processing messages. Revoke the old token in BotFather to secure the bot."
          )
        )
      case "delivery":
        return t(
          msg("Check that the bot is unblocked and the token is current.")
        )
      default:
        return t(
          msg("Check your plan and connection, then refresh the status.")
        )
    }
  }
  return (
    <div class="space-y-3 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={busy()}
        onClick={() => void run("status")}
      >
        <Show when={state()} fallback={<T>Manage bot</T>}>
          <T>Refresh status</T>
        </Show>
      </Button>
      <Show when={state()}>
        <p role="status">{message()}</p>
        <Show when={info()?.state === "disconnected"}>
          <label class="block">
            <T>Agent</T>
            <select
              class="mt-1 block w-full rounded-md border bg-background p-2"
              value={agent()}
              onChange={(e) => setAgent(e.currentTarget.value)}
            >
              <option value="">{t(msg("Choose an agent"))}</option>
              <For each={choices()}>
                {(a) => <option value={a.id}>{a.name || a.id}</option>}
              </For>
            </select>
          </label>
          <label class="flex items-start gap-2">
            <input
              type="checkbox"
              checked={groups()}
              onChange={(e) => setGroups(e.currentTarget.checked)}
            />
            <T>Reply to group mentions and /help@bot with public help only</T>
          </label>
          <p>
            <T>
              Connecting enables webhook delivery. Stop any polling service
              first. Ditto leaves other webhooks alone.
            </T>
          </p>
          <Button
            disabled={busy() || !selected()}
            onClick={() => void run("connect")}
          >
            <T>Connect bot</T>
          </Button>
        </Show>
        <Show when={info()?.name}>
          <p class="break-words">
            @{info()?.name} ·{" "}
            {choices().find(
              (a) => a.id === info()?.agent && a.kgId === info()?.kg
            )?.name || info()?.agent}{" "}
            ·{" "}
            {info()?.groups ? t(msg("Group help on")) : t(msg("Private only"))}
          </p>
          <Show when={!info()?.paired}>
            <label>
              <T>Private pairing code</T>
              <Input
                type="password"
                autocomplete="off"
                value={code()}
                onInput={(e) => setCode(e.currentTarget.value)}
              />
            </label>
            <Button
              disabled={busy() || !code().trim()}
              onClick={() => void run("confirm")}
            >
              <T>Confirm pairing</T>
            </Button>
          </Show>
          <div class="flex flex-wrap gap-2">
            <Show when={info()?.paired}>
              <Button
                size="sm"
                disabled={busy()}
                onClick={() => void run("test")}
              >
                <T>Send test</T>
              </Button>
            </Show>
            <Button
              size="sm"
              variant="outline"
              disabled={busy()}
              onClick={() => void run("repair")}
            >
              <T>Reconnect and reset pairing</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy()}
              onClick={() => void run("disconnect")}
            >
              <T>Disconnect</T>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <T>
              Disconnect before deleting this secret. To rotate, replace the
              token in BotFather, use Rotate token here and pair again.
            </T>
          </p>
        </Show>
      </Show>
    </div>
  )
}
