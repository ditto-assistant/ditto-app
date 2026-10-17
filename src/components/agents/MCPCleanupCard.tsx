import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal, For, Show, Suspense } from "solid-js"
import {
  decideMCPCleanup,
  MCPCleanupListSchema,
  type MCPCleanupProposal,
  mcpCleanupUrl,
  scanMCPCleanup,
} from "@/api/mcpCleanup"
import { Button } from "@/components/ui/button"
import {
  V2SettingsGroup,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function cleanupActionLabel(action: MCPCleanupProposal["action"]) {
  switch (action) {
    case "move":
      return msg("Move session to agent")
    case "merge":
      return msg("Consolidate MCP sessions")
    case "rename":
      return msg("Rename session")
    case "delete":
      return msg("Remove empty session")
    case "split":
      return msg("Organize selected memories")
  }
}

export default function MCPCleanupCard() {
  const enabled = useFeature("mcp_thread_cleanup")
  return (
    <Show when={enabled()}>
      <Suspense
        fallback={
          <p class="p-4 text-sm">
            <T>Loading MCP cleanup…</T>
          </p>
        }
      >
        <CleanupReview />
      </Suspense>
    </Show>
  )
}

function CleanupReview() {
  const t = useT()
  const { user } = useAuth()
  const kg = useActiveGraphKgID()
  const client = useQueryClient()
  const [cursor, setCursor] = createSignal("")
  const [scanned, setScanned] = createSignal(false)
  createEffect(() => {
    void user()?.uid
    void kg()
    setCursor("")
    setScanned(false)
  })
  const proposals = useDittoQuery({
    queryKey: () => ["mcpCleanup", kg() ?? ""],
    url: () => mcpCleanupUrl(kg()),
    schema: MCPCleanupListSchema,
    staleTime: 30_000,
  })
  const rows = () =>
    proposals.isSuccess ? (proposals.data?.proposals ?? []) : []
  const pending = () => rows().filter((p) => p.status === "pending")
  const applied = () => rows().filter((p) => p.status === "applied")
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["mcpCleanup"] }),
      client.invalidateQueries({ queryKey: ["chatAgents"] }),
      client.invalidateQueries({ queryKey: ["chatAgentThreads"] }),
      client.invalidateQueries({ queryKey: ["chatAgentSessions"] }),
      client.invalidateQueries({ queryKey: ["sessions"] }),
      client.invalidateQueries({ queryKey: ["memories"] }),
    ])
  }
  const scan = createMutation(() => ({
    mutationFn: (input: {
      kg: string | undefined
      uid: string | undefined
      after: string
    }) => scanMCPCleanup(input.kg, input.after),
    onSuccess: async (result, input) => {
      if (kg() !== input.kg || user()?.uid !== input.uid) return
      setCursor(result.nextCursor)
      setScanned(true)
      decide.reset()
      await refresh()
    },
    onError: (error: unknown, input) => {
      if (kg() !== input.kg || user()?.uid !== input.uid) return
      notifyError(error, t, {
        operation: msg("Couldn't scan MCP history"),
        where: "mcp-cleanup-scan",
      })
    },
  }))
  const decide = createMutation(() => ({
    mutationFn: (input: {
      id: string
      decision: "approve" | "dismiss" | "undo"
      kg: string | undefined
      uid: string | undefined
    }) => decideMCPCleanup(input.kg, input.id, input.decision),
    onSuccess: async (_result, input) => {
      if (kg() !== input.kg || user()?.uid !== input.uid) return
      await refresh()
    },
    onError: async (error: unknown, input) => {
      if (kg() !== input.kg || user()?.uid !== input.uid) return
      if (hasErrorStatus(error, 409)) {
        if (
          input.decision === "approve" &&
          getErrorCode(error) === "mcp_cleanup_stale"
        ) {
          setCursor("")
          setScanned(false)
        }
        await refresh()
        return
      }
      notifyError(error, t, {
        operation: msg("Couldn't change the MCP session"),
        where: "mcp-cleanup-decision",
      })
    },
  }))
  const busy = () => scan.isPending || decide.isPending
  const decideInScope = () =>
    decide.variables?.kg === kg() && decide.variables?.uid === user()?.uid
  return (
    <V2SettingsGroup
      title={<T>MCP thread cleanup</T>}
      bodyClass="space-y-4 p-4"
    >
      <p class="text-sm text-muted-foreground">
        <T>
          Review suggestions to organize saved memories, combine related
          sessions, and remove empty sessions. Changes wait for your approval
          and can be undone until the affected sessions change.
        </T>
      </p>
      <Button
        disabled={busy()}
        onClick={() =>
          scan.mutate({ kg: kg(), uid: user()?.uid, after: cursor() })
        }
      >
        <Show when={!scan.isPending} fallback={<T>Reviewing history…</T>}>
          <Show when={cursor()} fallback={<T>Review MCP history</T>}>
            <T>Continue reviewing history</T>
          </Show>
        </Show>
      </Button>
      <Show when={scanned() && !cursor()}>
        <p class="text-xs text-muted-foreground">
          <T>
            The current pass is complete. Review again after applying changes to
            continue organizing mixed history.
          </T>
        </p>
      </Show>
      <Show when={proposals.isError}>
        <p role="alert" class="text-sm">
          <T>Cleanup suggestions couldn't be loaded.</T>
        </p>
        <Button variant="outline" onClick={() => void proposals.refetch()}>
          <T>Retry</T>
        </Button>
      </Show>
      <Show
        when={proposals.isSuccess && pending().length === 0 && !scan.isPending}
      >
        <p class="text-sm text-muted-foreground">
          <T>No cleanup suggestions are waiting for approval.</T>
        </p>
      </Show>
      <Show
        when={
          decide.isError && decideInScope() && hasErrorStatus(decide.error, 409)
        }
      >
        <p role="alert" class="text-sm">
          <Show
            when={decide.variables?.decision === "undo"}
            fallback={
              <Show
                when={getErrorCode(decide.error) === "mcp_cleanup_stale"}
                fallback={
                  <T>
                    A session changed or is busy. Retry when it is idle, or
                    dismiss this suggestion and review MCP history again.
                  </T>
                }
              >
                <T>
                  This suggestion is out of date and was removed. Review MCP
                  history again to see current suggestions.
                </T>
              </Show>
            }
          >
            <T>
              Undo is available only while the affected sessions are idle and
              unchanged.
            </T>
          </Show>
        </p>
      </Show>
      <For each={pending()}>
        {(p) => (
          <div
            class="space-y-2 rounded-lg border p-3"
            data-testid="mcp-cleanup-proposal"
          >
            <p class="text-sm font-medium">{t(cleanupActionLabel(p.action))}</p>
            <p class="break-words text-sm">{p.sourceTitle}</p>
            <Show when={p.targetTitle}>
              <p class="break-words text-sm text-muted-foreground">
                <T>
                  Destination: <Var>{p.targetTitle}</Var>
                </T>
              </p>
            </Show>
            <Show when={p.title}>
              <p class="break-words text-sm text-muted-foreground">
                <T>
                  Session title: <Var>{p.title}</Var>
                </T>
              </p>
            </Show>
            <Show when={p.memoryCount > 0}>
              <p class="text-xs text-muted-foreground">
                <T>
                  <Var>{p.memoryCount}</Var> saved memories
                </T>
              </p>
            </Show>
            <Show when={p.memoryPreviews.length > 0}>
              <ul class="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                <For each={p.memoryPreviews}>
                  {(preview) => <li class="break-words">{preview}</li>}
                </For>
              </ul>
            </Show>
            <div class="flex flex-wrap gap-2">
              <Button
                disabled={busy()}
                onClick={() =>
                  decide.mutate({
                    id: p.id,
                    decision: "approve",
                    kg: kg(),
                    uid: user()?.uid,
                  })
                }
              >
                <T>Approve</T>
              </Button>
              <Button
                variant="outline"
                disabled={busy()}
                onClick={() =>
                  decide.mutate({
                    id: p.id,
                    decision: "dismiss",
                    kg: kg(),
                    uid: user()?.uid,
                  })
                }
              >
                <T>Dismiss</T>
              </Button>
            </div>
          </div>
        )}
      </For>
      <For each={applied()}>
        {(p) => (
          <V2SettingsRow
            title={p.sourceTitle}
            description={t(msg("Cleanup applied"))}
          >
            <Button
              variant="outline"
              disabled={busy()}
              onClick={() =>
                decide.mutate({
                  id: p.id,
                  decision: "undo",
                  kg: kg(),
                  uid: user()?.uid,
                })
              }
            >
              <T>Undo</T>
            </Button>
          </V2SettingsRow>
        )}
      </For>
    </V2SettingsGroup>
  )
}
