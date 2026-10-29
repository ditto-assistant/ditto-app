import { createSignal, For, Show } from "solid-js"
import DittoGlyph from "@/components/brand/DittoGlyph"
import LiveModeFace from "@/components/LiveModeFace"
import { Button } from "@/components/ui/button"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import { defineMockupSet, usePlayback } from "../../define"
import Avatar from "./Avatar"
import PaperStudio from "./PaperStudio"
import { agents, type Direction, directions, tones } from "./data"
import { createScenario, type FaceState } from "./scenario"
import "./avatars.css"

const states: FaceState[] = ["idle", "listening", "thinking", "speaking"]
const baseURL = "/mockups/agent-avatars/"

function ContactSheet() {
  return (
    <section
      class="av-contact-sheet"
      id="all-directions"
      aria-label="All ten directions"
    >
      <div class="av-section-heading">
        <h2>Ten ways to say hello.</h2>
        <p>Same six agents. A different kind of personality.</p>
      </div>
      <div class="av-directions">
        <For each={directions}>
          {(direction, index) => (
            <a href={baseURL + direction.id} class="av-direction">
              <div class="av-direction-faces">
                <Avatar family={direction.id} seed={index() % 6} size={76} />
                <Avatar
                  family={direction.id}
                  seed={(index() + 1) % 6}
                  size={54}
                />
              </div>
              <span class="av-direction-title">
                <span>{String(index() + 1).padStart(2, "0")}</span>
                {direction.name}
              </span>
            </a>
          )}
        </For>
      </div>
    </section>
  )
}

function Study(props: { direction: Direction }) {
  const [selected, setSelected] = createSignal(0)
  const [tints, setTints] = createSignal([0, 1, 2, 3, 4, 0])
  const [details, setDetails] = createSignal([0, 1, 2, 0, 1, 2])
  const [silhouettes, setSilhouettes] = createSignal([0, 1, 2, 3, 4, 5])
  const { state, setState, timeline } = createScenario()
  usePlayback(timeline, {
    autoplay: !matchMedia("(prefers-reduced-motion: reduce)").matches,
  })
  const agent = () => agents[selected()]
  const tint = (index: number) => tints()[index]
  const detail = (index: number) => details()[index]
  const seed = (index: number) => silhouettes()[index]
  const update = (setter: typeof setTints, value: number) =>
    setter((values) =>
      values.map((old, index) => (index === selected() ? value : old))
    )
  const portrait = (
    index: number,
    size: number,
    expression: FaceState = "idle"
  ) => (
    <Avatar
      family={props.direction.id}
      initial={agents[index].initial}
      seed={seed(index)}
      tone={tint(index)}
      detail={detail(index)}
      size={size}
      state={expression}
    />
  )
  const variants = () =>
    props.direction.id === "ascii-heads"
      ? ["Standard", "Coarse", "Fine"]
      : props.direction.id === "paper-family" ||
          props.direction.id === "soft-pebbles"
        ? ["Plain", "Glasses", "Sprout"]
        : ["First", "Second", "Third"]
  return (
    <main class="av-study" data-avatar-study={props.direction.id}>
      <header class="av-study-header">
        <div>
          <h1>{props.direction.name}</h1>
          <p>{props.direction.line}</p>
        </div>
        <a href="#all-directions" class="av-text-link">
          See all ten <V2Icon name="down" size={15} />
        </a>
      </header>
      <section class="av-workbench" aria-label="Customize an avatar">
        <div class="av-portrait-space">
          <div class="av-portrait">{portrait(selected(), 192, state())}</div>
          <div class="av-portrait-caption">
            <strong>{agent().name}</strong>
            <span>{agent().role} agent</span>
          </div>
          <div class="av-state-buttons" role="group" aria-label="Expression">
            <For each={states}>
              {(expression) => (
                <button
                  type="button"
                  aria-pressed={state() === expression}
                  onClick={() => {
                    timeline.pause()
                    setState(expression)
                  }}
                >
                  {expression === "idle"
                    ? "Resting"
                    : expression[0].toUpperCase() + expression.slice(1)}
                </button>
              )}
            </For>
          </div>
        </div>
        <div class="av-customize">
          <h2>Make it theirs.</h2>
          <p class="av-muted">
            A few small choices. One recognizable character.
          </p>
          <fieldset>
            <legend>
              {props.direction.id === "ink-faces" ||
              props.direction.id === "ascii-heads"
                ? "Ink"
                : "Color"}
            </legend>
            <div class="av-swatches">
              <For each={tones}>
                {(tone, index) => (
                  <button
                    type="button"
                    data-ditto-theme={tone}
                    data-ditto-mode="light"
                    aria-label={`${tone} color`}
                    aria-pressed={tint(selected()) === index()}
                    onClick={() => update(setTints, index())}
                  >
                    <span />
                    <Show when={tint(selected()) === index()}>
                      <V2Icon name="check" size={16} />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </fieldset>
          <fieldset>
            <legend>
              {props.direction.id === "ascii-heads"
                ? "Character density"
                : props.direction.id === "paper-family" ||
                    props.direction.id === "soft-pebbles"
                  ? "Small detail"
                  : "Shape"}
            </legend>
            <div class="av-variant-buttons">
              <For each={variants()}>
                {(label, index) => (
                  <button
                    type="button"
                    aria-pressed={detail(selected()) === index()}
                    onClick={() => update(setDetails, index())}
                  >
                    {label}
                  </button>
                )}
              </For>
            </div>
          </fieldset>
          <div class="av-customize-bottom">
            <Button
              variant="secondary"
              class="av-shuffle"
              onClick={() => {
                update(setSilhouettes, (seed(selected()) + 1) % 6)
                update(setDetails, (detail(selected()) + 1) % 3)
              }}
            >
              <V2Icon name="customize" size={16} />
              Try another
            </Button>
            <button
              type="button"
              class="av-reset"
              onClick={() => {
                update(setTints, selected() % 5)
                update(setDetails, selected() % 3)
                update(setSilhouettes, selected())
              }}
            >
              Reset
            </button>
          </div>
          <p class="av-local-note">Changes stay in this study.</p>
        </div>
        <div class="av-family">
          <div class="av-family-heading">
            <h2>A family, not a uniform.</h2>
            <span>Choose an agent to customize</span>
          </div>
          <div class="av-family-members">
            <For each={agents}>
              {(person, index) => (
                <button
                  type="button"
                  class="av-family-member"
                  aria-pressed={selected() === index()}
                  onClick={() => setSelected(index())}
                >
                  {portrait(index(), 64)}
                  <span>{person.name}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </section>
      <section class="av-in-context" aria-label="Avatar in the app">
        <div class="av-app-preview">
          <aside class="av-agent-list">
            <div class="av-app-heading">
              <V2AppMark size={22} />
              <strong>Chats</strong>
            </div>
            <p class="av-list-label">Your agents</p>
            <For each={agents}>
              {(person, index) => (
                <button
                  type="button"
                  class="av-agent-row"
                  aria-pressed={selected() === index()}
                  onClick={() => setSelected(index())}
                >
                  {portrait(index(), 32)}
                  <span>
                    <strong>{person.name}</strong>
                    <small>{person.role}</small>
                  </span>
                </button>
              )}
            </For>
          </aside>
          <div class="av-conversation">
            <div class="av-conversation-heading">
              {portrait(selected(), 28)}
              <strong>{agent().name}</strong>
              <span>{agent().role}</span>
            </div>
            <div class="av-messages">
              <p class="av-sample-label">Conversation preview</p>
              <div class="av-user-message">
                Help me find a good place to start.
              </div>
              <div class="av-agent-message">
                {portrait(selected(), 32, state())}
                <div>
                  <strong>{agent().name}</strong>
                  <p>
                    {agent().snippet} I’ll keep the useful parts here so we can
                    work through them together.
                  </p>
                </div>
              </div>
              <div class="av-composer-preview">
                <span>Message {agent().name}</span>
                <V2Icon name="audio" size={18} />
              </div>
            </div>
          </div>
        </div>
        <div class="av-size-study">
          <h2>Little, in real life.</h2>
          <p>Identity has to survive the sidebar.</p>
          <div class="av-size-line">
            <For each={[16, 24, 32, 48]}>
              {(size) => (
                <div>
                  {portrait(selected(), size)}
                  <span>{size} px</span>
                </div>
              )}
            </For>
          </div>
          <h3>Same color. Still distinct.</h3>
          <div class="av-monochrome">
            <For each={agents.slice(0, 4)}>
              {(_, index) => (
                <Avatar
                  family={props.direction.id}
                  seed={index()}
                  detail={index() % 3}
                  tone={4}
                  size={40}
                />
              )}
            </For>
          </div>
          <p class="av-tradeoff">{props.direction.tradeoff}</p>
        </div>
      </section>
      <ContactSheet />
      <footer class="av-study-footer">
        <span>Avatar studies · DITTO-1491</span>
        <a href={baseURL + "today"}>See the starting point</a>
      </footer>
    </main>
  )
}

function Today() {
  return (
    <main class="av-study" data-avatar-study="today">
      <header class="av-study-header">
        <div>
          <h1>Two starting points.</h1>
          <p>
            One expressive face. One retired character. An identity for every
            agent is the missing piece.
          </p>
        </div>
      </header>
      <section class="av-origins">
        <article>
          <div class="av-origin-live">
            <LiveModeFace state="idle" amplitude={0} />
          </div>
          <h2>Paper Ditto</h2>
          <p>
            The actual Live Mode component, with listening, thinking and
            speaking expressions. The first direction extends this face.
          </p>
          <div class="av-origin-inline">
            <DittoGlyph size={32} />
            <span>The real compact avatar</span>
          </div>
          <a href={baseURL + "paper-family"}>
            Explore Paper family <V2Icon name="forward" size={15} />
          </a>
        </article>
        <article>
          <div class="av-origin-ascii">
            <Avatar family="ascii-heads" size={192} seed={0} tone={3} />
          </div>
          <h2>The character-grid head</h2>
          <p>
            The retired landing source renders a 3D head into characters, with
            brows, catchlights and a forehead motif. This is a new, flat study
            of that technique.
          </p>
          <a href={baseURL + "ascii-heads"}>
            Explore ASCII heads <V2Icon name="forward" size={15} />
          </a>
        </article>
        <article class="av-current-rows">
          <h2>Where the faces would go</h2>
          <p>
            Agent groups currently show an expand arrow, an optional connector
            logo and a name. A general per-agent character is absent.
          </p>
          <div class="av-current-list">
            <For each={agents.slice(0, 4)}>
              {(person) => (
                <div>
                  <V2Icon name="down" size={13} />
                  <span>{person.name}</span>
                </div>
              )}
            </For>
          </div>
          <p class="av-muted">
            Source: V2StudioSidebar’s agent-group header. The rows here are an
            explanatory specimen.
          </p>
        </article>
      </section>
      <ContactSheet />
    </main>
  )
}

export default defineMockupSet({
  title: "A little face for every agent",
  issue: "DITTO-1491",
  summary:
    "Ten avatar families, six sample agents, a few personal touches. Pick a direction to try it.",
  versions: [
    {
      id: "today",
      label: "Today",
      idea: "The real Live Mode face, the retired landing technique, and the missing agent identity.",
      component: Today,
    },
    ...directions.map((direction) => ({
      id: direction.id,
      label: direction.name,
      idea: direction.idea,
      component: () =>
        direction.id === "paper-family" ? (
          <PaperStudio />
        ) : (
          <Study direction={direction} />
        ),
    })),
  ],
})
