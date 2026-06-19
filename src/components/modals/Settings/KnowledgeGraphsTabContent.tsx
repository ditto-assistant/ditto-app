import {
  Check,
  Loader2,
  Network,
  RadioTower,
  UserRoundMinus,
  UserRoundPlus,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Switch as MatchSwitch,
  Show,
} from "solid-js"
import {
  friendShareDisplayName,
  knowledgeGraphDisplayName,
  type KnowledgeGraphFriendShare,
  type KnowledgeGraphSubscriber,
  type KnowledgeGraphSubscription,
  subscriberDisplayName,
} from "@/api/knowledgeGraphs"
import { UsernameAutocomplete } from "@/components/UsernameAutocomplete"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useKnowledgeGraphFriendShares,
  useKnowledgeGraphSharingSettings,
  useKnowledgeGraphSubscribers,
  useKnowledgeGraphSubscriptions,
  useRevokeKnowledgeGraphFriendShare,
  useShareKnowledgeGraphWithFriend,
  useSubscribeKnowledgeGraph,
  useUnsubscribeKnowledgeGraph,
  useUpdateKnowledgeGraphSharingSettings,
} from "@/hooks/useKnowledgeGraphs"

function GraphIdentity(props: { graph: KnowledgeGraphSubscription }) {
  return (
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <p class="truncate text-sm font-medium">
          {knowledgeGraphDisplayName(props.graph)}
        </p>
        <Show when={!props.graph.graphEnabled}>
          <Badge variant="outline">Paused</Badge>
        </Show>
      </div>
      <p class="truncate text-xs text-muted-foreground">
        @{props.graph.graphUsername}
      </p>
      <Show when={props.graph.graphDescription}>
        <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
          {props.graph.graphDescription}
        </p>
      </Show>
    </div>
  )
}

function SubscriberIdentity(props: { subscriber: KnowledgeGraphSubscriber }) {
  return (
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {subscriberDisplayName(props.subscriber)}
      </p>
      <p class="truncate text-xs text-muted-foreground">
        @{props.subscriber.subscriberUsername}
      </p>
    </div>
  )
}

function SharingSettingsPanel() {
  const settingsQuery = useKnowledgeGraphSharingSettings()
  const updateSettings = useUpdateKnowledgeGraphSharingSettings()
  const [enabled, setEnabled] = createSignal(false)
  const [title, setTitle] = createSignal("")
  const [description, setDescription] = createSignal("")

  createEffect(() => {
    const settings = settingsQuery.data
    if (!settings) return
    setEnabled(settings.publicSubscriptionsEnabled)
    setTitle(settings.title)
    setDescription(settings.description)
  })

  const save = () => {
    updateSettings.mutate({
      publicSubscriptionsEnabled: enabled(),
      title: title().trim(),
      description: description().trim(),
    })
  }

  return (
    <section aria-labelledby="kg-sharing-heading" class="space-y-4">
      <div>
        <h3 id="kg-sharing-heading" class="text-sm font-semibold">
          Your graph
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Let other Ditto accounts subscribe to your graph as read-only context.
        </p>
      </div>

      <div class="rounded-lg border bg-card p-4">
        <div class="flex items-center gap-3">
          <RadioTower class="h-5 w-5 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">Public subscriptions</p>
            <p class="text-xs text-muted-foreground">
              Subscribers can search and fetch this graph, but cannot edit it.
            </p>
          </div>
          <Switch
            checked={enabled()}
            disabled={updateSettings.isPending}
            aria-label="Enable public knowledge graph subscriptions"
            onChange={setEnabled}
          />
        </div>

        <div class="mt-4 grid gap-3">
          <div>
            <label
              for="kg-title-input"
              class="mb-1.5 block text-sm font-medium"
            >
              Title
            </label>
            <Input
              id="kg-title-input"
              value={title()}
              placeholder="Minos Miner Mentor"
              onInput={(event) => setTitle(event.currentTarget.value)}
            />
          </div>
          <div>
            <label
              for="kg-description-input"
              class="mb-1.5 block text-sm font-medium"
            >
              Description
            </label>
            <Textarea
              id="kg-description-input"
              value={description()}
              placeholder="Onboarding guides, operating notes, and mining playbooks."
              rows={3}
              onInput={(event) => setDescription(event.currentTarget.value)}
            />
          </div>
        </div>

        <div class="mt-4 flex justify-end">
          <Button disabled={updateSettings.isPending} onClick={save}>
            <Show
              when={updateSettings.isPending}
              fallback={<Check class="h-4 w-4" />}
            >
              <Loader2 class="h-4 w-4 animate-spin" />
            </Show>
            Save
          </Button>
        </div>
      </div>
    </section>
  )
}

function SubscribePanel() {
  const subscribe = useSubscribeKnowledgeGraph()
  const [username, setUsername] = createSignal("")
  const normalized = () => username().trim().replace(/^@/, "")

  const submit = () => {
    if (!normalized() || subscribe.isPending) return
    subscribe.mutate(normalized(), {
      onSuccess: () => setUsername(""),
    })
  }

  return (
    <section aria-labelledby="kg-subscribe-heading" class="space-y-3">
      <div>
        <h3 id="kg-subscribe-heading" class="text-sm font-semibold">
          Subscribe to a graph
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Subscribed graphs are included in memory search and fetch.
        </p>
      </div>
      <div class="flex max-w-md gap-2">
        <UsernameAutocomplete
          value={username()}
          placeholder="@minos"
          onInput={setUsername}
          onSelect={setUsername}
          onEnter={submit}
        />
        <Button
          disabled={!normalized() || subscribe.isPending}
          onClick={submit}
        >
          <Show
            when={subscribe.isPending}
            fallback={<Network class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Subscribe
        </Button>
      </div>
    </section>
  )
}

function SubscriptionsList() {
  const subscriptionsQuery = useKnowledgeGraphSubscriptions()
  const unsubscribe = useUnsubscribeKnowledgeGraph()
  const subscriptions = createMemo<KnowledgeGraphSubscription[]>(() =>
    subscriptionsQuery.isLoading || subscriptionsQuery.isPending
      ? []
      : (subscriptionsQuery.data ?? [])
  )

  return (
    <section aria-labelledby="kg-subscriptions-heading" class="space-y-3">
      <h3 id="kg-subscriptions-heading" class="text-sm font-semibold">
        Subscribed graphs
      </h3>
      <MatchSwitch>
        <Match
          when={subscriptionsQuery.isError && subscriptions().length === 0}
        >
          <p class="text-sm text-destructive">
            Could not load graph subscriptions.
          </p>
        </Match>
        <Match
          when={subscriptionsQuery.isLoading || subscriptionsQuery.isPending}
        >
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading graphs...
          </div>
        </Match>
        <Match when={subscriptions().length === 0}>
          <div class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <Network class="h-6 w-6 text-muted-foreground" />
            <p class="text-sm text-muted-foreground">
              No graph subscriptions yet.
            </p>
          </div>
        </Match>
        <Match when={subscriptions().length > 0}>
          <ul class="space-y-2" aria-label="Subscribed knowledge graphs">
            <For each={subscriptions()}>
              {(graph) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <GraphIdentity graph={graph} />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={unsubscribe.isPending}
                    onClick={() => unsubscribe.mutate(graph.graphUsername)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    Remove
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </section>
  )
}

function SubscribersList() {
  const subscribersQuery = useKnowledgeGraphSubscribers()
  const subscribers = createMemo<KnowledgeGraphSubscriber[]>(() =>
    subscribersQuery.isLoading || subscribersQuery.isPending
      ? []
      : (subscribersQuery.data ?? [])
  )

  return (
    <section aria-labelledby="kg-subscribers-heading" class="space-y-3">
      <h3 id="kg-subscribers-heading" class="text-sm font-semibold">
        Subscribers
      </h3>
      <MatchSwitch>
        <Match when={subscribersQuery.isLoading || subscribersQuery.isPending}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading subscribers...
          </div>
        </Match>
        <Match when={subscribers().length === 0}>
          <p class="text-sm text-muted-foreground">
            No one is subscribed to your graph.
          </p>
        </Match>
        <Match when={subscribers().length > 0}>
          <ul class="space-y-2" aria-label="Knowledge graph subscribers">
            <For each={subscribers()}>
              {(subscriber) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <SubscriberIdentity subscriber={subscriber} />
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </section>
  )
}

function ShareWithFriendsPanel() {
  const sharesQuery = useKnowledgeGraphFriendShares()
  const share = useShareKnowledgeGraphWithFriend()
  const revoke = useRevokeKnowledgeGraphFriendShare()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [username, setUsername] = createSignal("")
  const normalized = () => username().trim().replace(/^@/, "")
  const shares = createMemo<KnowledgeGraphFriendShare[]>(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data ?? [])
  )

  const submit = () => {
    if (!normalized() || share.isPending) return
    share.mutate(normalized(), { onSuccess: () => setUsername("") })
  }

  const confirmRevoke = (s: KnowledgeGraphFriendShare) => {
    showConfirmationDialog({
      title: "Revoke access",
      content: `Revoke graph access for @${s.friendUsername}?`,
      confirmLabel: "Revoke",
      variant: "destructive",
      onConfirm: () => revoke.mutate(s.friendUsername),
    })
  }

  return (
    <section aria-labelledby="kg-friend-share-heading" class="space-y-3">
      <div>
        <h3 id="kg-friend-share-heading" class="text-sm font-semibold">
          Share with specific friends
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Grant read access to chosen friends — separate from public sharing.
          They can search and fetch your graph.
        </p>
      </div>
      <div class="flex max-w-md gap-2">
        <UsernameAutocomplete
          value={username()}
          placeholder="@friend"
          onInput={setUsername}
          onSelect={setUsername}
          onEnter={submit}
        />
        <Button disabled={!normalized() || share.isPending} onClick={submit}>
          <Show
            when={share.isPending}
            fallback={<UserRoundPlus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Share
        </Button>
      </div>
      <MatchSwitch>
        <Match when={sharesQuery.isError && shares().length === 0}>
          <p class="text-sm text-destructive">Could not load shares.</p>
        </Match>
        <Match when={sharesQuery.isLoading || sharesQuery.isPending}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading…
          </div>
        </Match>
        <Match when={shares().length === 0}>
          <p class="text-sm text-muted-foreground">
            Not shared with any friends yet.
          </p>
        </Match>
        <Match when={shares().length > 0}>
          <ul class="space-y-2" aria-label="Friends your graph is shared with">
            <For each={shares()}>
              {(s) => (
                <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium">
                      {friendShareDisplayName(s)}
                    </p>
                    <p class="truncate text-xs text-muted-foreground">
                      @{s.friendUsername}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    class="text-destructive"
                    disabled={revoke.isPending}
                    onClick={() => confirmRevoke(s)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    Revoke
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </section>
  )
}

export default function KnowledgeGraphsTabContent() {
  return (
    <div class="space-y-8 p-4">
      <SharingSettingsPanel />
      <ShareWithFriendsPanel />
      <SubscribePanel />
      <SubscriptionsList />
      <SubscribersList />
    </div>
  )
}
