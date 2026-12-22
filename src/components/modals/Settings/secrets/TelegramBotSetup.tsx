import { createEffect, createSignal, For, Show } from "solid-js"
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
import { copyTextToClipboard } from "@/lib/clipboard"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const statusSchema = z.object({
  state: z.string(),
  name: z.string(),
  agent: z.string(),
  kg: z.string(),
  groups: z.boolean(),
  paired: z.boolean(),
  payload: z.string().optional(),
  diagnostic: z.string().optional(),
  sender: z.string().optional(),
  username: z.string().optional(),
  groupId: z.string().optional(),
})

export default function TelegramBotSetup(props: {
  secret: SecretMetadata
  initialAgent?: string
  initialKG?: string
  inline?: boolean
}) {
  const t = useT()
  const [info, setInfo] = createSignal<z.infer<typeof statusSchema>>()
  const [state, setState] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [agent, setAgent] = createSignal(props.initialAgent ?? "")
  const [groupID, setGroupID] = createSignal("")
  const [users, setUsers] = createSignal("")
  const [brief, setBrief] = createSignal("")
  const [copyResult, setCopyResult] = createSignal("")
  const [link, setLink] = createSignal("")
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
  const selected = () =>
    choices().find(
      (a) =>
        a.id === agent() &&
        (!props.initialAgent ||
          agent() !== props.initialAgent ||
          props.initialKG === undefined ||
          (a.kgId ?? "") === props.initialKG)
    )
  const run = async (action: string) => {
    if (busy()) return
    setBusy(true)
    if (action !== "status") setLink("")
    try {
      const result = await fetchDittoAPIOrThrow(
        (uid) => `/api/v2/users/${uid}/telegram-bot`,
        statusSchema,
        {
          method: "POST",
          body: {
            action: action === "disableGroup" ? "group" : action,
            secret: props.secret.name,
            scope: props.secret.scope,
            ...(props.secret.providerAccount
              ? { botID: props.secret.providerAccount.id }
              : {}),
            ...(action === "approve" ? { sender: info()?.sender } : {}),
            ...(action === "group"
              ? {
                  group: {
                    id: Number(groupID()),
                    users: users().trim().split(/[ ,]+/).map(Number),
                    brief: brief(),
                  },
                }
              : {}),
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
        result.payload &&
        /^[a-z2-7]{26}$/i.test(result.payload) &&
        /^[a-zA-Z0-9_]{4,32}$/.test(result.name)
      )
        setLink("https://t.me/" + result.name + "?start=" + result.payload)
      if (result.paired || result.sender || result.state === "disconnected")
        setLink("")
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
  createEffect(
    () => props.inline,
    (enabled) => {
      if (enabled) void run("status")
    }
  )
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
            "Choose an agent in a Space you own or administer. Personal bots use the selected main thread. Organization bots require a public brief. Approve actions only in Ditto."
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
            "Pair privately, then refresh status here within five minutes. Never forward the link or approve another person."
          )
        )
      case "code":
        return t(msg("Check the code or send /start again after five minutes."))
      case "ready":
        return t(msg("Paired. Send a private question in Telegram."))
      case "probed":
        return t(
          msg(
            "Agent answered and Telegram accepted the reply. Check for 42 in your private chat."
          )
        )
      case "inference":
        if (info()?.diagnostic) return info()?.diagnostic
        return t(
          msg(
            "The agent could not answer. Refresh status, check your plan and retry the agent test."
          )
        )
      case "groupDenied":
        return t(
          msg(
            "Check the group ID, allowed Telegram IDs and brief. You must administer the group and the bot must be able to verify your role."
          )
        )
      case "sent":
        return t(msg("Delivery test sent. Run the agent test separately."))
      case "agent":
        return t(
          msg(
            "Select an active agent in a Space you own or administer. Disconnect first to change agents."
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
              value={selected()?.id ?? ""}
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
            <div class="flex flex-wrap items-center gap-2">
              <Show
                when={info()?.sender}
                fallback={
                  <Show
                    when={link()}
                    fallback={
                      <Button
                        disabled={busy()}
                        onClick={() => void run("pair")}
                      >
                        <T>Create private pairing link</T>
                      </Button>
                    }
                  >
                    <Button
                      onClick={() =>
                        window.open(link(), "_blank", "noopener,noreferrer")
                      }
                    >
                      <T>Pair in Telegram</T>
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy()}
                      onClick={() => void run("pair")}
                    >
                      <T>New link</T>
                    </Button>
                  </Show>
                }
              >
                <p>
                  <T>
                    Compare this ID with the private message from your bot.
                    Confirm only if it matches your account.
                  </T>
                </p>
                <p>
                  {info()?.username} · {info()?.sender}
                </p>
                <Button disabled={busy()} onClick={() => void run("approve")}>
                  <T>Confirm my Telegram ID</T>
                </Button>
                <Button
                  variant="outline"
                  disabled={busy()}
                  onClick={() => void run("pair")}
                >
                  <T>Reject and start again</T>
                </Button>
              </Show>
            </div>
            <details open={!props.inline}>
              <summary>
                <T>Pair manually</T>
              </summary>
              <p>
                <T>
                  Send /start privately to this bot. Enter the code here within
                  five minutes.
                </T>
              </p>
              <Button
                variant="outline"
                onClick={async () =>
                  setCopyResult(
                    (await copyTextToClipboard("/start"))
                      ? t(msg("Copied"))
                      : t(msg("Copy failed. Type /start in Telegram."))
                  )
                }
              >
                <T>Copy /start</T>
              </Button>
              <span aria-live="polite">{copyResult()}</span>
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
            </details>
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
              <Button
                size="sm"
                disabled={busy()}
                onClick={() => void run("probe")}
              >
                <T>Test agent reply</T>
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
          <Show when={info()?.paired}>
            <p>
              <T>
                Send test checks delivery only. Test agent reply runs a model
                request using your plan.
              </T>
            </p>
            <details>
              <summary>
                <T>Group Q&A</T> · {info()?.groupId || t(msg("Off"))}
              </summary>
              <div class="space-y-2 py-2">
                <p>
                  <T>
                    Only listed Telegram users can ask by starting a message
                    with the bot mention. Everyone in the group can see answers.
                    Use only public information. No private history or tools are
                    available.
                  </T>
                </p>
                <label>
                  <T>Telegram group ID (negative number)</T>
                  <Input
                    value={groupID()}
                    onInput={(e) => setGroupID(e.currentTarget.value)}
                  />
                </label>
                <label>
                  <T>Allowed numeric Telegram user IDs, separated by commas</T>
                  <Input
                    value={users()}
                    onInput={(e) => setUsers(e.currentTarget.value)}
                  />
                </label>
                <label>
                  <T>Public brief for this agent</T>
                  <textarea
                    class="block w-full rounded-md border bg-background p-2"
                    value={brief()}
                    onInput={(e) => setBrief(e.currentTarget.value)}
                  />
                </label>
                <Button
                  disabled={
                    busy() ||
                    !/^-[1-9][0-9]*$/.test(groupID()) ||
                    !Number.isSafeInteger(Number(groupID())) ||
                    !users()
                      .trim()
                      .split(/[ ,]+/)
                      .every(
                        (v) =>
                          /^[1-9][0-9]*$/.test(v) &&
                          Number.isSafeInteger(Number(v))
                      ) ||
                    !brief().trim()
                  }
                  onClick={() => void run("group")}
                >
                  <T>Enable for this group</T>
                </Button>
                <Show when={info()?.groupId}>
                  <Button
                    variant="outline"
                    disabled={busy()}
                    onClick={() => void run("disableGroup")}
                  >
                    <T>Disable group answers</T>
                  </Button>
                </Show>
              </div>
            </details>
          </Show>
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
