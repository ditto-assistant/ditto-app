import {
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  FileText,
  Image as ImageIcon,
  Link2,
  MessageCircle,
  Settings,
  UserRound,
} from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { ConnectionListSchema } from "@/api/connectors"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  buildV2ChatContacts,
  type V2ChatContact,
  type V2ChatContactConversation,
  type V2ChatContactSection,
} from "@/components/v2/v2ChatContacts"
import { isImageArtifact } from "@/lib/artifactTypes"
import "./V2ChatContactsSidebar.css"

type ContactTab = "chats" | "files" | "links" | "images"

const CONTACT_TABS: ReadonlyArray<{
  id: ContactTab
  label: string
  icon: (props: { size?: number }) => JSX.Element
}> = [
  { id: "chats", label: "Chats", icon: MessageCircle },
  { id: "files", label: "Files", icon: FileText },
  { id: "links", label: "Links", icon: Link2 },
  { id: "images", label: "Images", icon: ImageIcon },
]

const formatActivity = (value: string): string => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Activity unavailable"
  return `Active ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`
}

/** A conversation row's second line: "<detail> · Active Sep 5", or the date. */
const conversationSubtitle = (
  conversation: V2ChatContactConversation
): string => {
  const activity = formatActivity(conversation.updatedAt)
  return conversation.detail ? `${conversation.detail} · ${activity}` : activity
}

/** Which Settings tab owns a contact's configuration. */
const settingsTabForContact = (
  contact: V2ChatContact
): "apps" | "agents" | "general" => {
  switch (contact.kind) {
    case "app":
      return "apps"
    case "inference":
    case "agents":
      return "agents"
    default:
      return "general"
  }
}

const isBookmarkArtifact = (artifact: AgentArtifact): boolean =>
  artifact.artifactType === "bookmark"

export default function V2ChatContactsSidebar(props: {
  onNavigate?: () => void
}) {
  const { activeThreadId, isError, isPending, sessions, threadActivityAt } =
    useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  // A contact's "Start a new chat" row has no session of its own: it IS Main
  // Ditto, whose stream key is "main".
  const isConversationStreaming = (conversation: {
    id: string | null
  }): boolean => isThreadStreaming(conversation.id ?? "main")
  const isContactStreaming = (contact: V2ChatContact): boolean =>
    contact.conversations.some(isConversationStreaming)
  const surfaces = useSurfaceCoordinator()
  const connectionsQuery = useDittoQuery({
    queryKey: "chat-sidebar-connections",
    url: (userId) => `/api/v5/users/${encodeURIComponent(userId)}/connections`,
    schema: ConnectionListSchema,
    staleTime: 60 * 1000,
  })
  const connections = createMemo(() =>
    connectionsQuery.isPending ? [] : (connectionsQuery.data?.connections ?? [])
  )
  const contacts = createMemo(() =>
    buildV2ChatContacts(sessions(), connections(), threadActivityAt)
  )
  const [selectedContactId, setSelectedContactId] = createSignal<string | null>(
    null
  )
  const [selectedTab, setSelectedTab] = createSignal<ContactTab>("chats")
  const selectedContact = createMemo(() =>
    contacts().find((contact) => contact.id === selectedContactId())
  )
  const rowRefs = new Map<string, HTMLButtonElement>()

  const openContact = (contact: V2ChatContact): void => {
    setSelectedContactId(contact.id)
    setSelectedTab("chats")
  }

  const closeContact = (): void => {
    const id = selectedContactId()
    setSelectedContactId(null)
    queueMicrotask(() => {
      if (id) rowRefs.get(id)?.focus()
    })
  }

  const openConversation = (id: string | null): void => {
    if (id === null) surfaces.openMainAgent()
    else surfaces.openThread(id)
    props.onNavigate?.()
  }

  const openLatestConversation = (contact: V2ChatContact): void => {
    const active = contact.conversations.find(
      (conversation) => conversation.id === activeThreadId()
    )
    openConversation(active?.id ?? contact.conversations[0]?.id ?? null)
  }

  return (
    <section class="v2-chat-contacts" aria-label="Chats">
      <Show
        when={selectedContact()}
        fallback={
          <nav class="v2-chat-contacts__directory" aria-label="Chat contacts">
            <Show when={isPending()}>
              <div class="v2-chat-contacts__state" role="status">
                Loading chat contacts…
              </div>
            </Show>
            <Show when={isError() && contacts().length === 1}>
              <div class="v2-chat-contacts__state">
                Some chat contacts could not be loaded.
              </div>
            </Show>
            <For each={contacts()}>
              {(contact) => {
                const isActive = () =>
                  contact.conversations.some(
                    (conversation) => conversation.id === activeThreadId()
                  )
                return (
                  <button
                    ref={(element) => rowRefs.set(contact.id, element)}
                    type="button"
                    class="v2-chat-contact-row"
                    classList={{
                      "is-active": isActive(),
                      "is-streaming": isContactStreaming(contact),
                    }}
                    aria-label={`Open ${contact.name} details`}
                    aria-current={isActive() ? "page" : undefined}
                    data-chat-contact-kind={contact.kind}
                    onClick={() => openContact(contact)}
                  >
                    <ContactMark contact={contact} />
                    <span class="v2-chat-contact-row__copy">
                      <strong>{contact.name}</strong>
                      <StreamingSubtitle
                        streaming={isContactStreaming(contact)}
                        text={contact.subtitle}
                      />
                    </span>
                    <V2Icon name="forward" />
                  </button>
                )
              }}
            </For>
          </nav>
        }
      >
        {(contact) => (
          <div class="v2-chat-contact-detail">
            <header class="v2-chat-contact-detail__topbar">
              <button
                type="button"
                class="v2-chat-contact-detail__back"
                aria-label="Back to chat contacts"
                onClick={closeContact}
              >
                <V2Icon name="back" />
                <span>Chats</span>
              </button>
            </header>

            <section
              class="v2-chat-contact-profile"
              aria-label={`${contact().name} details`}
            >
              <ContactMark contact={contact()} large />
              <div class="v2-chat-contact-profile__identity">
                <h2>{contact().name}</h2>
                <p>
                  {contact().status} · {formatActivity(contact().updatedAt)}
                </p>
              </div>
              <div class="v2-chat-contact-profile__actions">
                <button
                  type="button"
                  onClick={() => openLatestConversation(contact())}
                >
                  <MessageCircle size={18} />
                  <span>Message</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    surfaces.openSettings(settingsTabForContact(contact()))
                    props.onNavigate?.()
                  }}
                >
                  <Settings size={18} />
                  <span>Settings</span>
                </button>
              </div>
            </section>

            <div
              class="v2-chat-contact-tabs"
              role="tablist"
              aria-label={`${contact().name} resources`}
            >
              <For each={CONTACT_TABS}>
                {(tab) => (
                  <button
                    type="button"
                    role="tab"
                    id={`v2-chat-contact-tab-${tab.id}`}
                    aria-controls={`v2-chat-contact-panel-${tab.id}`}
                    aria-selected={selectedTab() === tab.id}
                    tabindex={selectedTab() === tab.id ? 0 : -1}
                    classList={{ "is-active": selectedTab() === tab.id }}
                    onClick={() => setSelectedTab(tab.id)}
                    onKeyDown={(event) => {
                      const index = CONTACT_TABS.findIndex(
                        (item) => item.id === tab.id
                      )
                      const next =
                        event.key === "ArrowRight"
                          ? (index + 1) % CONTACT_TABS.length
                          : event.key === "ArrowLeft"
                            ? (index + CONTACT_TABS.length - 1) %
                              CONTACT_TABS.length
                            : event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? CONTACT_TABS.length - 1
                                : null
                      if (next === null) return
                      event.preventDefault()
                      setSelectedTab(CONTACT_TABS[next].id)
                      const tabs =
                        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                          '[role="tab"]'
                        )
                      tabs?.[next]?.focus()
                    }}
                  >
                    <tab.icon size={16} />
                    <span>{tab.label}</span>
                  </button>
                )}
              </For>
            </div>

            <section
              id={`v2-chat-contact-panel-${selectedTab()}`}
              class="v2-chat-contact-panel"
              role="tabpanel"
              aria-labelledby={`v2-chat-contact-tab-${selectedTab()}`}
            >
              <Switch>
                <Match when={selectedTab() === "chats"}>
                  {/* A consolidated contact (endpoints, external agents) lists
                      its conversations in sections — one per endpoint or
                      multi-thread agent — so the identities the rail no longer
                      spends a row on each stay legible one level down. */}
                  <Show
                    when={contact().sections}
                    fallback={
                      <ConversationList
                        conversations={contact().conversations}
                        activeThreadId={activeThreadId()}
                        isStreaming={isConversationStreaming}
                        onOpen={openConversation}
                      />
                    }
                  >
                    {(sections) => (
                      <For each={sections()}>
                        {(section: V2ChatContactSection) => (
                          <section
                            class="v2-chat-contact-section"
                            aria-label={section.label || undefined}
                          >
                            <Show when={section.label}>
                              <p class="v2-chat-contact-panel__eyebrow">
                                {section.label}
                              </p>
                            </Show>
                            <ConversationList
                              conversations={section.conversations}
                              activeThreadId={activeThreadId()}
                              isStreaming={isConversationStreaming}
                              onOpen={openConversation}
                            />
                          </section>
                        )}
                      </For>
                    )}
                  </Show>
                </Match>
                <Match when={selectedTab() === "links"}>
                  <ContactEmptyState
                    icon={<Link2 size={20} />}
                    title="Links aren’t indexed yet"
                    detail="Links from these chats will appear here once Ditto can retrieve a complete contact history."
                  />
                </Match>
                <Match when={selectedTab() === "files"}>
                  <Show
                    when={contact().resourceAgentId}
                    fallback={
                      <ContactEmptyState
                        icon={<FileText size={20} />}
                        title="Files aren’t linked yet"
                        detail="This chat does not expose a verified agent resource scope."
                      />
                    }
                  >
                    {(agentId) => (
                      <ContactArtifacts agentId={agentId()} mode="files" />
                    )}
                  </Show>
                </Match>
                <Match when={selectedTab() === "images"}>
                  <Show
                    when={contact().resourceAgentId}
                    fallback={
                      <ContactEmptyState
                        icon={<ImageIcon size={20} />}
                        title="Images aren’t linked yet"
                        detail="This chat does not expose a verified agent resource scope."
                      />
                    }
                  >
                    {(agentId) => (
                      <ContactArtifacts agentId={agentId()} mode="images" />
                    )}
                  </Show>
                </Match>
              </Switch>
            </section>
          </div>
        )}
      </Show>
    </section>
  )
}

function ConversationList(props: {
  conversations: V2ChatContactConversation[]
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  onOpen: (id: string | null) => void
}) {
  return (
    <div class="v2-chat-contact-conversations">
      <For each={props.conversations}>
        {(conversation) => (
          <button
            type="button"
            classList={{
              "is-active": conversation.id === props.activeThreadId,
              "is-streaming": props.isStreaming(conversation),
            }}
            onClick={() => props.onOpen(conversation.id)}
          >
            <MessageCircle size={17} />
            <span>
              <strong>{conversation.title}</strong>
              <StreamingSubtitle
                streaming={props.isStreaming(conversation)}
                text={conversationSubtitle(conversation)}
              />
            </span>
          </button>
        )}
      </For>
    </div>
  )
}

/** The row's second line: "Streaming" while a reply is in flight, else `text`. */
function StreamingSubtitle(props: { streaming: boolean; text: string }) {
  return (
    <small classList={{ "is-streaming": props.streaming }}>
      <Show when={props.streaming} fallback={props.text}>
        <span class="v2-streaming-dot" aria-hidden="true" />
        Streaming
      </Show>
    </small>
  )
}

function ContactMark(props: { contact: V2ChatContact; large?: boolean }) {
  return (
    <span
      class="v2-chat-contact-mark"
      classList={{ "is-large": props.large }}
      aria-hidden="true"
    >
      <Switch fallback={<UserRound size={props.large ? 28 : 20} />}>
        <Match when={props.contact.kind === "ditto"}>
          <V2Glyph size={props.large ? 36 : 24} />
        </Match>
        <Match when={props.contact.kind === "app"}>
          <ConnectorLogo
            logoKey={props.contact.logoKey || props.contact.provider || ""}
            size={props.large ? 32 : 22}
          />
        </Match>
        {/* The consolidated contacts are not people: the endpoints get the
            code glyph (coding harnesses stream through them), external agents
            the plug — the same marks the mobile directory uses. */}
        <Match when={props.contact.kind === "inference"}>
          <V2Icon name="code-mode" size={props.large ? 30 : 20} />
        </Match>
        <Match when={props.contact.kind === "agents"}>
          <V2Icon name="plug" size={props.large ? 30 : 20} />
        </Match>
      </Switch>
    </span>
  )
}

function ContactEmptyState(props: {
  icon: JSX.Element
  title: string
  detail: string
}) {
  return (
    <div class="v2-chat-contact-empty">
      <span aria-hidden="true">{props.icon}</span>
      <strong>{props.title}</strong>
      <p>{props.detail}</p>
    </div>
  )
}

function ContactArtifacts(props: {
  agentId: string
  mode: "files" | "images"
}) {
  const query = useAgentArtifactsInfinite(
    () => props.agentId,
    () => ({}),
    () => 50
  )
  const viewer = useArtifactViewer()
  const artifacts = createMemo(() => {
    if (query.isPending) return []
    const items = query.data?.pages.flatMap((page) => page.items) ?? []
    return props.mode === "images"
      ? items.filter((artifact) => isImageArtifact(artifact))
      : items.filter(
          (artifact) =>
            !isImageArtifact(artifact) && !isBookmarkArtifact(artifact)
        )
  })

  return (
    <>
      <Show when={query.isPending}>
        <div class="v2-chat-contacts__state" role="status">
          Loading {props.mode}…
        </div>
      </Show>
      <Show when={query.isError && artifacts().length === 0}>
        <ContactEmptyState
          icon={
            props.mode === "images" ? (
              <ImageIcon size={20} />
            ) : (
              <FileText size={20} />
            )
          }
          title={`${props.mode === "images" ? "Images" : "Files"} could not be loaded`}
          detail="Try again after the agent connection is available."
        />
      </Show>
      <Show
        when={
          !query.isPending &&
          !query.isError &&
          !query.hasNextPage &&
          artifacts().length === 0
        }
      >
        <ContactEmptyState
          icon={
            props.mode === "images" ? (
              <ImageIcon size={20} />
            ) : (
              <FileText size={20} />
            )
          }
          title={`No ${props.mode} yet`}
          detail={
            props.mode === "images"
              ? "Shared and generated images will appear here."
              : "Shared and generated files will appear here."
          }
        />
      </Show>
      <Show when={props.mode === "files" && artifacts().length > 0}>
        <p class="v2-chat-contact-panel__eyebrow">Shared and generated</p>
      </Show>
      <div
        class="v2-chat-contact-artifacts"
        classList={{ "is-images": props.mode === "images" }}
      >
        <For each={artifacts()}>
          {(artifact) => (
            <button
              type="button"
              aria-label={`Open ${artifact.title || artifact.path}`}
              onClick={() => viewer.viewArtifact(artifact.id, props.agentId)}
            >
              <Show
                when={props.mode === "images"}
                fallback={<FileText size={18} />}
              >
                <Show
                  when={
                    artifact.previewURL ||
                    artifact.fileURL ||
                    artifact.downloadURL
                  }
                  fallback={<ImageIcon size={20} />}
                >
                  {(url) => (
                    <img src={url()} alt="" loading="lazy" decoding="async" />
                  )}
                </Show>
              </Show>
              <span>
                <strong>{artifact.title || artifact.path}</strong>
                <small>{artifact.path}</small>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={query.hasNextPage}>
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading more…" : "Load more resources"}
        </button>
      </Show>
    </>
  )
}
