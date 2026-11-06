import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import {
  connectDiscordBYOB,
  type DiscordBYOBGuilds,
  getDiscordBYOBGuilds,
} from "@/api/discord"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useSecretsList } from "@/hooks/useSecrets"
import { getAPIBaseURL } from "@/firebaseConfig"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

export function DiscordBYOBPanel(props: { disabled?: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const secrets = useSecretsList()
  const queryClient = useQueryClient()
  const botSelectId = createUniqueId()
  const serverSelectId = createUniqueId()
  const endpointId = createUniqueId()
  const [selectedKey, setSelectedKey] = createSignal("")
  const [listing, setListing] = createSignal(false)
  const [binding, setBinding] = createSignal(false)
  const [checked, setChecked] = createSignal<{
    uid: string
    key: string
    data: DiscordBYOBGuilds
  }>()
  const [guildId, setGuildId] = createSignal("")
  const [connected, setConnected] = createSignal(false)
  const [connectedApplicationId, setConnectedApplicationId] = createSignal("")
  const resetConnected = () => {
    setConnected(false)
    setConnectedApplicationId("")
  }
  const bots = createMemo(() =>
    (queryData(secrets)?.secrets ?? []).filter(
      (secret) => secret.provider === "discord"
    )
  )
  const key = (secret: { scope: string; name: string }) =>
    JSON.stringify([secret.scope, secret.name])
  const selected = createMemo(() =>
    bots().find((secret) => key(secret) === selectedKey())
  )
  const result = createMemo(() => {
    const value = checked()
    return value?.uid === user()?.uid &&
      value?.key === selectedKey() &&
      selected()
      ? value.data
      : undefined
  })
  const invite = createMemo(() => {
    try {
      const url = new URL(result()?.inviteUrl ?? "")
      return url.origin === "https://discord.com" &&
        url.pathname === "/oauth2/authorize"
        ? url
        : undefined
    } catch {
      return undefined
    }
  })
  const endpoint = createMemo(() => {
    if (!result()) return ""
    const appId =
      connectedApplicationId() || invite()?.searchParams.get("client_id")
    return appId && /^\d+$/.test(appId)
      ? `${getAPIBaseURL()}/v1/discord/interactions/${appId}`
      : ""
  })
  const busy = () => props.disabled || listing() || binding()

  const checkBot = async () => {
    const owner = user()
    const secret = selected()
    if (!owner || !secret || busy()) return
    const requestedKey = selectedKey()
    setListing(true)
    setChecked(undefined)
    resetConnected()
    setGuildId("")
    try {
      const response = await getDiscordBYOBGuilds(
        owner,
        secret.name,
        secret.scope
      )
      if (user()?.uid !== owner.uid || selectedKey() !== requestedKey) return
      if (response.err) throw response.err
      setChecked({ uid: owner.uid, key: requestedKey, data: response.ok })
    } catch (error) {
      if (user()?.uid === owner.uid && selectedKey() === requestedKey)
        notifyError(error, t, {
          operation: t(msg("Couldn't check your Discord bot")),
          where: "Discord › own bot",
        })
    } finally {
      setListing(false)
    }
  }

  const connect = async () => {
    const owner = user()
    const secret = selected()
    if (
      !owner ||
      !secret ||
      !result()?.guilds.some((guild) => guild.id === guildId()) ||
      busy()
    )
      return
    const requestedKey = selectedKey()
    setBinding(true)
    try {
      const response = await connectDiscordBYOB(
        owner,
        secret.name,
        secret.scope,
        guildId()
      )
      if (user()?.uid !== owner.uid || selectedKey() !== requestedKey) return
      if (response.err) throw response.err
      await queryClient.invalidateQueries({
        queryKey: ["discord-status", owner.uid],
      })
      if (user()?.uid !== owner.uid || selectedKey() !== requestedKey) return
      setConnectedApplicationId(response.ok.botApplicationId ?? "")
      setConnected(true)
      toast.success(t(msg("Your bot is linked to the server")))
    } catch (error) {
      if (user()?.uid === owner.uid && selectedKey() === requestedKey)
        notifyError(error, t, {
          operation: t(msg("Couldn't connect your Discord bot")),
          where: "Discord › own bot",
        })
    } finally {
      setBinding(false)
    }
  }

  const selectClass =
    "min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
  return (
    <section aria-label={t(msg("Use your own Discord bot"))} class="space-y-3">
      <p class="text-sm text-muted-foreground">
        <T>
          Save your bot token as a Discord bot in Secrets, then choose the bot
          and server here.
        </T>
      </p>
      <a
        href="/settings/secrets"
        class="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
      >
        <T>Open Secrets</T>
      </a>
      <Show
        when={!secrets.isPending}
        fallback={
          <p role="status">
            <T>Loading saved bots...</T>
          </p>
        }
      >
        <Show
          when={!secrets.isError}
          fallback={
            <Button variant="outline" onClick={() => void secrets.refetch()}>
              <T>Retry loading saved bots</T>
            </Button>
          }
        >
          <Show
            when={bots().length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">
                <T>No saved Discord bots yet.</T>
              </p>
            }
          >
            <label for={botSelectId} class="block text-sm font-medium">
              <T>Saved bot</T>
            </label>
            <select
              id={botSelectId}
              class={selectClass}
              value={selectedKey()}
              disabled={busy()}
              onChange={(event) => {
                setSelectedKey(event.currentTarget.value)
                setChecked(undefined)
                resetConnected()
                setGuildId("")
              }}
            >
              <option value="">{t(msg("Choose a bot"))}</option>
              <For each={bots()}>
                {(secret) => (
                  <option value={key(secret)}>
                    {secret.providerAccount?.label || secret.name} ·{" "}
                    {secret.scope ? `${secret.scope} / ` : ""}
                    {secret.name}
                  </option>
                )}
              </For>
            </select>
            <Button
              variant="outline"
              disabled={busy() || !selected()}
              onClick={() => void checkBot()}
            >
              {listing() ? (
                <T>Checking bot...</T>
              ) : (
                <T>Check bot and servers</T>
              )}
            </Button>
          </Show>
        </Show>
      </Show>
      <Show when={result()}>
        {(data) => (
          <>
            <Show
              when={invite()}
              fallback={
                <p role="alert" class="text-sm text-destructive">
                  <T>
                    Couldn't build an invite link for this bot. Check the bot
                    configuration and try again.
                  </T>
                </p>
              }
            >
              {(url) => (
                <a
                  class="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                  href={url().href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <T>Invite this bot to a server</T>
                </a>
              )}
            </Show>
            <Show
              when={data().guilds.length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  <T>
                    This bot isn't in any servers yet. Invite it, then check
                    again.
                  </T>
                </p>
              }
            >
              <label for={serverSelectId} class="block text-sm font-medium">
                <T>Server</T>
              </label>
              <select
                id={serverSelectId}
                class={selectClass}
                value={guildId()}
                disabled={busy()}
                onChange={(event) => {
                  setGuildId(event.currentTarget.value)
                  resetConnected()
                }}
              >
                <option value="">{t(msg("Choose a server"))}</option>
                <For each={data().guilds}>
                  {(guild) => <option value={guild.id}>{guild.name}</option>}
                </For>
              </select>
              <p class="text-sm text-muted-foreground">
                <T>
                  Connect this bot independently. Other bots in the server stay
                  connected.
                </T>
              </p>
              <Button
                disabled={busy() || !guildId() || connected()}
                onClick={() => void connect()}
              >
                {binding() ? (
                  <T>Connecting...</T>
                ) : connected() ? (
                  <T>Server linked</T>
                ) : (
                  <T>Connect this bot</T>
                )}
              </Button>
            </Show>
            <Show when={connected() && endpoint()}>
              <p role="status" class="text-sm">
                <T>
                  Finish setup in your bot's Discord Developer Portal: set its
                  Interactions Endpoint URL to the address below. Then run its
                  /ditto command in the server.
                </T>
              </p>
              <label for={endpointId} class="block text-sm font-medium">
                <T>Interactions Endpoint URL</T>
              </label>
              <Input
                id={endpointId}
                readonly
                value={endpoint()}
                onFocus={(event) => event.currentTarget.select()}
              />
            </Show>
          </>
        )}
      </Show>
    </section>
  )
}
