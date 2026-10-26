import { createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { agents } from "./data"
import type { PaperLook } from "./PaperCharacter"
import PaperMiniAvatar, { type MiniRendering } from "./PaperMiniAvatar"
import { type SceneID, workScenes } from "./PaperWorkScene"
import { stateInfo, type WorkState } from "./paperScenario"
import "./paperApp.css"

export default function PaperAppPreview(props: {
  looks: PaperLook[]
  selected: number
  onSelect: (index: number) => void
  moving: boolean
  onToggleMotion: () => void
}) {
  const [rendering, setRendering] = createSignal<MiniRendering>("Full scene")
  const [sidebarSize, setSidebarSize] = createSignal(24)
  const [chatSize, setChatSize] = createSignal(32)
  const [scenes, setScenes] = createSignal<SceneID[]>([
    "computer",
    "scholar",
    "notebook",
    "conductor",
    "mail",
    "marshaller",
  ])
  const [provider, setProvider] = createSignal("slack")
  const [delivery, setDelivery] = createSignal("sending")
  const [showAgents, setShowAgents] = createSignal(false)
  const scene = (index: number) => scenes()[index]
  const activity = (index: number): WorkState =>
    scene(index) === "mail"
      ? (`${provider()}-${delivery() === "confirmed" ? "sent" : delivery()}` as WorkState)
      : (workScenes.find((entry) => entry.id === scene(index))?.activity ??
        "typing")
  const selectedActivity = () => stateInfo(activity(props.selected))
  const avatar = (index: number, size: number) => (
    <PaperMiniAvatar
      size={size}
      look={props.looks[index]}
      scene={scene(index)}
      activity={activity(index)}
      moving={props.moving}
      rendering={rendering()}
    />
  )
  const select = (index: number) => {
    props.onSelect(index)
    setShowAgents(false)
  }
  return (
    <section class="pa-preview" aria-label="Animated avatars in the app layout">
      <div class="pa-review-controls">
        <div
          class="pa-rendering"
          role="group"
          aria-label="Small avatar rendering"
        >
          <For each={["Full scene", "Compact action"] as const}>
            {(mode) => (
              <button
                type="button"
                aria-pressed={rendering() === mode}
                onClick={() => setRendering(mode)}
              >
                {mode}
              </button>
            )}
          </For>
        </div>
        <label>
          Sidebar{" "}
          <select
            aria-label="Sidebar avatar size"
            value={sidebarSize()}
            onChange={(event) =>
              setSidebarSize(Number(event.currentTarget.value))
            }
          >
            <For each={[20, 24, 28, 32]}>
              {(size) => <option value={size}>{size}px</option>}
            </For>
          </select>
        </label>
        <label>
          Chat{" "}
          <select
            aria-label="Chat avatar size"
            value={chatSize()}
            onChange={(event) => setChatSize(Number(event.currentTarget.value))}
          >
            <For each={[24, 28, 32, 40]}>
              {(size) => <option value={size}>{size}px</option>}
            </For>
          </select>
        </label>
        <Button
          variant="secondary"
          class="pa-motion-button"
          onClick={props.onToggleMotion}
        >
          <V2Icon name={props.moving ? "pause" : "play"} size={14} />
          {props.moving ? "Pause animations" : "Run animations"}
        </Button>
      </div>
      <p class="pa-rendering-note">
        {rendering() === "Full scene"
          ? "The full work scene, scaled exactly into each avatar slot."
          : "The same slot, with a larger face, larger hands and one main prop."}{" "}
        All samples are shown at 100% size.
      </p>
      <div
        class="pa-layout"
        data-mobile-sidebar={showAgents()}
        data-motion={props.moving ? "running" : "paused"}
      >
        <aside class="pa-sidebar" aria-label="Agent sidebar preview">
          <div class="pa-sidebar-heading">
            <V2AppMark size={24} />
            <strong>Chats</strong>
            <V2Icon name="search" size={17} />
          </div>
          <div class="pa-sidebar-label">
            <span>Your agents</span>
            <span>{sidebarSize()}px</span>
          </div>
          <nav aria-label="Choose an agent in the app preview">
            <For each={agents}>
              {(agent, index) => (
                <button
                  type="button"
                  class="pa-agent-row"
                  data-agent={agent.name}
                  aria-pressed={props.selected === index()}
                  onClick={() => select(index())}
                >
                  {avatar(index(), sidebarSize())}
                  <span class="pa-agent-copy">
                    <strong>{agent.name}</strong>
                    <small>{stateInfo(activity(index())).label}</small>
                  </span>
                  <V2Icon name="down" size={12} />
                </button>
              )}
            </For>
          </nav>
          <div class="pa-sidebar-chats">
            <span>Recent chats</span>
            <p>
              <V2Icon name="chat" size={15} />
              Launch plan
            </p>
            <p>
              <V2Icon name="chat" size={15} />
              Things to follow up
            </p>
            <p>
              <V2Icon name="chat" size={15} />
              Notes from Monday
            </p>
          </div>
          <div class="pa-account">
            <span>P</span>
            <strong>Peyton</strong>
            <V2Icon name="customize" size={16} />
          </div>
        </aside>
        <div class="pa-chat">
          <header class="pa-chat-header">
            <button
              type="button"
              class="pa-mobile-agent-toggle"
              aria-expanded={showAgents()}
              onClick={() => setShowAgents(!showAgents())}
            >
              <V2Icon name="people" size={17} />
              Agents
            </button>
            {avatar(props.selected, chatSize())}
            <span>
              <strong>{agents[props.selected].name}</strong>
              <small>{agents[props.selected].role} agent</small>
            </span>
            <span class="pa-slot-label">{chatSize()}px</span>
          </header>
          <div class="pa-transcript" aria-label="Illustrative conversation">
            <div class="pa-thread-date">Today</div>
            <div class="pa-user-turn">
              Pull together the launch notes, check the sources, and send the
              summary to the team.
            </div>
            <div class="pa-message" data-message-agent="Scout">
              {avatar(1, chatSize())}
              <div>
                <div class="pa-byline">
                  <strong>Scout</strong>
                  <span>10:42</span>
                </div>
                <p>
                  I’m checking the sources and comparing them with our notes.
                  I’ll flag anything that needs a second look.
                </p>
                <div class="pa-inline-work">
                  <V2Icon name="search" size={14} />
                  <span>Reviewing sources</span>
                </div>
              </div>
            </div>
            <div
              class="pa-message pa-live-message"
              data-message-agent={agents[props.selected].name}
            >
              {avatar(props.selected, chatSize())}
              <div>
                <div class="pa-byline">
                  <strong>{agents[props.selected].name}</strong>
                  <span>Now</span>
                </div>
                <p>
                  I’m putting the next steps together. Scout is checking the
                  sources and Cleo is working on the summary.
                </p>
                <div class="pa-inline-work">
                  <V2Icon name={selectedActivity().icon} size={14} />
                  <span>{selectedActivity().label}</span>
                  <Show when={scene(props.selected) === "mail"}>
                    <ConnectorLogo provider={provider()} size={15} decorative />
                  </Show>
                </div>
                <p class="pa-live-note">{selectedActivity().note}</p>
              </div>
            </div>
            <div class="pa-agent-handoff">
              <V2Icon name="forward" size={14} />
              <span>Scout → {agents[props.selected].name}</span>
              <span>Source notes</span>
            </div>
          </div>
          <div class="pa-composer-area">
            <div class="pa-composer" aria-label="Composer preview">
              <V2Icon name="plus" size={17} />
              <span>Message {agents[props.selected].name}</span>
              <V2Icon name="audio" size={18} />
            </div>
            <small>Illustrative conversation · no messages are sent</small>
          </div>
        </div>
      </div>
      <div class="pa-scene-controls">
        <label>
          Activity for {agents[props.selected].name}
          <select
            aria-label="Preview work scene"
            value={scene(props.selected)}
            onChange={(event) =>
              setScenes((list) =>
                list.map((old, index) =>
                  index === props.selected
                    ? (event.currentTarget.value as SceneID)
                    : old
                )
              )
            }
          >
            <For each={workScenes}>
              {(entry) => <option value={entry.id}>{entry.name}</option>}
            </For>
          </select>
        </label>
        <Show when={scene(props.selected) === "mail"}>
          <label>
            Destination
            <select
              aria-label="Message destination"
              value={provider()}
              onChange={(event) => setProvider(event.currentTarget.value)}
            >
              <option value="slack">Slack</option>
              <option value="telegram">Telegram</option>
            </select>
          </label>
          <label>
            Delivery
            <select
              aria-label="Message delivery phase"
              value={delivery()}
              onChange={(event) => setDelivery(event.currentTarget.value)}
            >
              <option value="sending">Sending</option>
              <option value="waiting">Waiting</option>
              <option value="confirmed">Confirmed</option>
            </select>
          </label>
        </Show>
        <p>
          Proposed avatar slots in an app layout study. Choose an agent to
          change its work scene.
        </p>
      </div>
    </section>
  )
}
