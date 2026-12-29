import { type Component, createMemo, Show } from "solid-js"
import {
  findKnowledgeGraphByAlias,
  useAccessibleKnowledgeGraphs,
  useCachedAccessibleKnowledgeGraphs,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useGraphShares } from "@/hooks/useAppStore"
import { useAuth } from "@/hooks/useAuth"
import {
  useKnowledgeGraphFriendShares,
  useKnowledgeGraphSharingSettings,
} from "@/hooks/useKnowledgeGraphs"
import { msg, T, useT } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

// Who can get answers from a connected app. A connection belongs to the person,
// not to a Space, so these say what a shared Space changes and nothing in a
// personal Space that nobody else can open.

/** Renders its child with the open Space's name when other people can open it. */
const InSharedSpace: Component<{
  children: (space: () => string) => JSX.Element
}> = (props) => {
  const graph = useActiveGraphState()
  const graphs = useCachedAccessibleKnowledgeGraphs()
  const resolved = () => graph().status === "resolved"
  // The person's own Space is shared only once somebody else was let in.
  const ownAppId = createMemo(() =>
    resolved() && graph().mode === "personal"
      ? (findKnowledgeGraphByAlias(graphs(), graph().alias)?.appID ?? "")
      : ""
  )
  const name = () => graph().label
  return (
    <>
      <Show when={resolved() && graph().mode && graph().mode !== "personal"}>
        {props.children(name)}
      </Show>
      <Show when={ownAppId()} keyed>
        {(appId) => (
          <OwnSpaceShared appId={appId}>{props.children(name)}</OwnSpaceShared>
        )}
      </Show>
    </>
  )
}

const OwnSpaceShared: Component<{ appId: string; children: JSX.Element }> = (
  props
) => {
  const { user } = useAuth()
  const shares = useGraphShares(() => props.appId)
  const settings = useKnowledgeGraphSharingSettings(() => props.appId)
  const shared = () => {
    const uid = user()?.uid
    return (
      (!!uid &&
        (latestQueryData(shares)?.shares ?? []).some(
          (share) => share.subjectId !== uid
        )) ||
      !!latestQueryData(settings)?.publicSubscriptionsEnabled
    )
  }
  return <Show when={shared()}>{props.children}</Show>
}

/**
 * Accounts Ditto uses live, such as app catalog connections and GitHub. An MCP
 * connection can be handed on, so others may use it when they ask.
 */
export const AccountReach: Component<{ class?: string; mcp?: boolean }> = (
  props
) => {
  const t = useT()
  return (
    <InSharedSpace>
      {(space) => (
        <p
          class={cn("text-sm text-muted-foreground", props.class)}
          data-testid={props.mcp ? "mcp-reach" : "account-reach"}
        >
          {t(
            props.mcp
              ? msg(
                  "Ditto uses an MCP connection when you ask and for what you set up. Others can use it through your account too, if you share it with them or with a Space, or share an agent that has it. In a shared chat in {{space}}, everyone who can open the chat can read the answer."
                )
              : msg(
                  "Ditto uses an account you connect when you ask, for what you set up, and for your own Home page. In a shared chat in {{space}}, everyone who can open the chat can read the answer."
                ),
            { space: space() }
          )}
        </p>
      )}
    </InSharedSpace>
  )
}

/** Chat apps whose history is saved. It always goes to the person's own Main. */
export const HistoryReach: Component<{ app: string; class?: string }> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  // Keeps the list loaded. It is read from the cache, which never holds up a
  // Space switch (see useActiveGraphState).
  useAccessibleKnowledgeGraphs()
  const graphs = useCachedAccessibleKnowledgeGraphs()
  const text = () => cn("text-sm text-muted-foreground", props.class)
  // A Main that a company took over is no longer the person's personal Space.
  const companyMain = () => {
    const uid = user()?.uid
    return graphs().find(
      (graph) =>
        graph.isCompanyMain &&
        (graph.isMain || (!!uid && graph.kgID === `user_memories_${uid}`))
    )
  }
  // The list is empty until loaded: everybody has at least their own Space.
  const loaded = () => graphs().length > 0 && !!user()?.uid
  return (
    <Show when={loaded()}>
      <Show
        when={companyMain()}
        fallback={
          <>
            <InSharedSpace>
              {(space) => (
                <p class={text()} data-testid="history-reach">
                  {t(
                    msg(
                      "Your {{app}} history is saved in your personal Space, not in {{space}}."
                    ),
                    { app: props.app, space: space() }
                  )}
                </p>
              )}
            </InSharedSpace>
            <PersonalSpaceShared class={text()} />
          </>
        }
      >
        {(company) => (
          <p class={text()} data-testid="history-company">
            {t(
              msg(
                "{{space}} uses your personal Space as its own now. Your {{app}} history is still saved, but {{space}} doesn't show it."
              ),
              {
                app: props.app,
                space:
                  company().companyName?.trim() ||
                  company().name.trim() ||
                  company().alias,
              }
            )}
          </p>
        )}
      </Show>
    </Show>
  )
}

const PersonalSpaceShared: Component<{ class: string }> = (props) => {
  const main = () => ""
  const friends = useKnowledgeGraphFriendShares(main)
  const settings = useKnowledgeGraphSharingSettings(main)
  const shared = () =>
    (latestQueryData(friends)?.length ?? 0) > 0 ||
    !!latestQueryData(settings)?.publicSubscriptionsEnabled
  return (
    <Show when={shared()}>
      <p class={props.class} data-testid="personal-space-shared">
        <T>
          People you share your personal Space with may get answers from this
          history.
        </T>
      </p>
    </Show>
  )
}
