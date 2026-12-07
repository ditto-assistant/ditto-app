import { useQueryClient } from "@tanstack/solid-query"
import { type Component, createSignal, Show } from "solid-js"
import {
  allowlistHasChatTools,
  allowlistWithChatTools,
  CHAT_SELECTION_CHANGED,
  type ChatAppChoice,
  CHATS_READ_SCOPE,
  picksFor,
  putMCPKeyChatApps,
  stillPicked,
} from "@/api/mcpChatApps"
import type { MCPAPIKeyListItem } from "@/api/mcpKeys"
import { type OAuthGrant, updateOAuthGrant } from "@/api/oauth"
import { updateGraphKeyTools } from "@/api/appStore"
import { ChatAppPicker } from "@/components/chatApps/ChatAppPicker"
import { Button } from "@/components/ui/button"
import { useMCPTools } from "@/hooks/useAppStore"
import { OAUTH_GRANTS_QUERY_KEY } from "@/hooks/useChatAgents"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { getErrorCode, getErrorMessage } from "@/types/errors"

/** Whether an OAuth connection can be given chat apps without reconnecting. */
export function grantCanReadChats(grant: OAuthGrant): boolean {
  return grant.scope.split(/\s+/).includes(CHATS_READ_SCOPE)
}

/**
 * Edits which connected chat apps one MCP connection may read (DITTO-2804):
 * an OAuth connection's picks, or a key's picks plus whether its tool
 * allowlist includes the chat tools. Picks are submitted with the binding
 * shown, so an app reconnected as another account meanwhile is refused and
 * the list reloads.
 */
export const ConnectionChatApps: Component<{
  idPrefix: string
  choices: readonly ChatAppChoice[]
  grant?: OAuthGrant
  mcpKey?: MCPAPIKeyListItem
  onReloadChoices: () => void
  onDone: () => void
}> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  const tools = useMCPTools()
  const stored = () =>
    props.grant?.chatConnections ?? props.mcpKey?.chatConnections ?? []
  const [picked, setPicked] = createSignal<string[]>(
    stillPicked(props.choices, stored())
  )
  const keyTools = () => props.mcpKey?.tools ?? []
  const [keyReadsChats, setKeyReadsChats] = createSignal(
    allowlistHasChatTools(keyTools())
  )
  const [saving, setSaving] = createSignal(false)
  const [changed, setChanged] = createSignal(false)

  const save = async () => {
    if (saving()) return
    setSaving(true)
    setChanged(false)
    try {
      const picks = picksFor(props.choices, picked())
      if (props.grant) {
        const result = await updateOAuthGrant(props.grant.id, {
          chatConnections: picks,
        })
        if (result.err) throw result.err
        await queryClient.invalidateQueries({
          queryKey: [OAUTH_GRANTS_QUERY_KEY],
        })
      } else if (props.mcpKey) {
        const key = props.mcpKey
        const nextTools = allowlistWithChatTools(
          keyTools(),
          (queryData(tools)?.tools ?? []).map((tool) => tool.name),
          keyReadsChats()
        )
        // Picks first when turning chats off, so the key never holds
        // chat tools with apps it was meant to lose; tools first when on.
        const putPicks = async () => {
          const result = await putMCPKeyChatApps(
            key.id,
            keyReadsChats() ? picks : []
          )
          if (result.err) throw result.err
        }
        if (!keyReadsChats()) await putPicks()
        if (nextTools) {
          const result = await updateGraphKeyTools(key.id, nextTools)
          if (result.err) throw result.err
        }
        if (keyReadsChats()) await putPicks()
        await queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      }
      toast.success(t(msg("Chat apps updated")))
      props.onDone()
    } catch (error) {
      if (getErrorCode(error) === CHAT_SELECTION_CHANGED) {
        setPicked([])
        setChanged(true)
        props.onReloadChoices()
      } else {
        toast.error(
          getErrorMessage(error) || t(msg("Couldn't update chat apps"))
        )
      }
    } finally {
      setSaving(false)
    }
  }

  const keyNeedsCatalog = () =>
    !!props.mcpKey &&
    keyReadsChats() &&
    keyTools().length === 0 &&
    (queryData(tools)?.tools ?? []).length === 0

  return (
    <div
      class="mt-3 space-y-2 rounded-lg border border-border p-3"
      data-testid={`${props.idPrefix}-chat-apps-editor`}
    >
      <p class="text-sm font-medium">
        <T>Chat apps</T>
      </p>
      <Show when={props.mcpKey}>
        <label class="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            class="mt-1 h-4 w-4 accent-primary"
            checked={keyReadsChats()}
            disabled={saving()}
            onChange={(event) => setKeyReadsChats(event.currentTarget.checked)}
          />
          <span class="text-sm">
            <T>Let this key read messages in the chat apps chosen below</T>
            <Show when={keyReadsChats() && keyTools().length === 0}>
              <span class="block text-xs text-muted-foreground">
                <T>
                  This key can use every tool today. To add the chat tools it
                  will list today's tools by name, so tools Ditto adds later are
                  not added to it.
                </T>
              </span>
            </Show>
          </span>
        </label>
      </Show>
      <Show when={!props.mcpKey || keyReadsChats()}>
        <p class="text-xs text-muted-foreground">
          <T>
            Only the apps you tick are readable through this connection. It
            can't send messages. Apps you connect later are not added.
          </T>
        </p>
        <Show when={changed()}>
          <p role="alert" class="text-xs text-destructive">
            <T>Your chat apps changed. Choose them again.</T>
          </p>
        </Show>
        <ChatAppPicker
          idPrefix={props.idPrefix}
          choices={props.choices}
          selected={picked()}
          onChange={(ids) => {
            setChanged(false)
            setPicked(ids)
          }}
          disabled={saving()}
        />
      </Show>
      <div class="flex gap-2">
        <Button
          size="sm"
          onClick={() => void save()}
          disabled={saving() || keyNeedsCatalog()}
        >
          <T>Save</T>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.onDone()}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  )
}
