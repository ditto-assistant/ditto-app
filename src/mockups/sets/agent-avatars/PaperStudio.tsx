import {
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  untrack,
} from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { V2Icon } from "@/components/v2/V2Brand"
import { usePlayback } from "../../define"
import { agents, tones } from "./data"
import PaperCharacter, {
  bodyOptions,
  expressionOptions,
  extraOptions,
  eyewearOptions,
  headwearOptions,
  type PaperLook,
  paperLooks,
} from "./PaperCharacter"
import {
  createPaperScenario,
  stateInfo,
  type WorkState,
  workStates,
} from "./paperScenario"
import "./paperStudio.css"
import PaperAppPreview from "./PaperAppPreview"
import PaperScene, { sceneAngle } from "./PaperScene"
import { sceneFor, type SceneID, workScenes } from "./PaperWorkScene"

function WorkProp(props: { activity: WorkState }) {
  const provider = () =>
    props.activity.startsWith("slack") ? "slack" : "telegram"
  const service = () =>
    props.activity.startsWith("slack") || props.activity.startsWith("telegram")
  return (
    <div class="ps-work-prop" data-prop={props.activity} aria-hidden="true">
      <Switch>
        <Match when={props.activity === "thinking"}>
          <div class="ps-thought">
            <i />
            <i />
            <i />
          </div>
        </Match>
        <Match when={props.activity === "listening"}>
          <div class="ps-wave">
            <For each={[1, 2, 3, 4, 5]}>
              {(i) => <i style={{ "--i": i }} />}
            </For>
          </div>
        </Match>
        <Match when={props.activity === "typing"}>
          <div class="ps-keyboard">
            <For each={[0, 1, 2]}>
              {(row) => (
                <div>
                  <For
                    each={Array.from(
                      { length: row === 2 ? 4 : 7 },
                      (_, i) => i
                    )}
                  >
                    {(i) => <i style={{ "--i": (i + row * 3) % 7 }} />}
                  </For>
                </div>
              )}
            </For>
          </div>
        </Match>
        <Match
          when={props.activity === "memory" || props.activity === "browse"}
        >
          <div class="ps-search-paper">
            <span />
            <span />
            <span />
            <Show when={props.activity === "browse"}>
              <div class="ps-browser-dots">
                <i />
                <i />
                <i />
              </div>
            </Show>
            <div class="ps-search-glass">
              <V2Icon name="search" size={32} />
            </div>
          </div>
        </Match>
        <Match when={props.activity === "read"}>
          <div class="ps-open-book">
            <div>
              <i />
              <i />
              <i />
            </div>
            <div>
              <i />
              <i />
              <i />
            </div>
            <span />
          </div>
        </Match>
        <Match when={props.activity === "code"}>
          <div class="ps-terminal">
            <code>&gt; run</code>
            <div />
            <div />
            <i />
          </div>
        </Match>
        <Match when={props.activity === "calendar"}>
          <div class="ps-calendar">
            <V2Icon name="calendar" size={22} />
            <div>
              <i />
              <i />
              <i />
            </div>
          </div>
        </Match>
        <Match when={props.activity === "approval"}>
          <div class="ps-approval">
            <V2Icon name="lock" size={22} />
            <span>Your call</span>
          </div>
        </Match>
        <Match when={service()}>
          <div class="ps-service-handoff">
            <div class="ps-origin">
              <V2Icon name="chat" size={22} />
            </div>
            <div class="ps-message-rail">
              <span />
              <i class="ps-envelope">
                <V2Icon name="file-text" size={18} />
              </i>
            </div>
            <div class="ps-service-logo">
              <ConnectorLogo provider={provider()} size={30} decorative />
              <Show when={props.activity.endsWith("sent")}>
                <span class="ps-receipt">
                  <V2Icon name="check" size={13} />
                </span>
              </Show>
              <Show when={props.activity.endsWith("waiting")}>
                <span class="ps-awaiting">
                  <V2Icon name="clock" size={12} />
                </span>
              </Show>
            </div>
          </div>
        </Match>
        <Match when={props.activity === "retry"}>
          <div class="ps-approval">
            <V2Icon name="info" size={22} />
            <span>Check receipt</span>
          </div>
        </Match>
        <Match when={props.activity === "done"}>
          <div class="ps-complete">
            <V2Icon name="check" size={24} />
          </div>
        </Match>
      </Switch>
    </div>
  )
}

const groupFor = (state: WorkState) =>
  state.startsWith("slack") ||
  state.startsWith("telegram") ||
  state === "approval" ||
  state === "retry"
    ? "Messages"
    : ["memory", "browse", "read", "code", "calendar", "orchestrate"].includes(
          state
        )
      ? "Tools"
      : "Actions"

export default function PaperStudio() {
  const [previewMode, setPreviewMode] = createSignal("app")
  const [selected, setSelected] = createSignal(0)
  const [looks, setLooks] = createSignal(
    paperLooks.map((look) => ({ ...look }))
  )
  const [panel, setPanel] = createSignal("Body")
  const [group, setGroup] = createSignal("Scenes")
  const [sceneOverride, setSceneOverride] = createSignal<SceneID | null>(null)
  const [sceneSeed, setSceneSeed] = createSignal(0)
  const [surprises, setSurprises] = createSignal(true)
  const [view, setView] = createSignal("Auto")
  const [manualMotion, setManualMotion] = createSignal(true)
  const [visible, setVisible] = createSignal(true)
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)")
  const [reduced, setReduced] = createSignal(motionPreference.matches)
  const { activity, timeline } = createPaperScenario()
  usePlayback(timeline, { autoplay: false })
  const current = () => looks()[selected()]
  const scene = () =>
    sceneOverride() ?? sceneFor(activity(), surprises() ? sceneSeed() : 1)
  const displayLook = () =>
    scene() === "scholar"
      ? { ...current(), eyewear: current().eyewear || 1 }
      : current()
  const angle = () =>
    view() === "Left"
      ? -48
      : view() === "Right"
        ? 48
        : view() === "Front"
          ? 0
          : sceneAngle(scene())
  const active = () => stateInfo(activity())
  const moving = () =>
    visible() && !reduced() && (timeline.playing() || manualMotion())
  const change = (key: keyof PaperLook, value: number) =>
    setLooks((list) =>
      list.map((look, index) =>
        index === selected() ? { ...look, [key]: value } : look
      )
    )
  const selectActivity = (state: WorkState, selectedScene?: SceneID) => {
    timeline.seek(stateInfo(state).at)
    setSceneOverride(selectedScene ?? null)
    setManualMotion(true)
    const stage = document.querySelector<HTMLElement>(".ps-stage")
    const scroller = document.querySelector<HTMLElement>(".mockup-stage")
    if (stage && scroller) {
      const rect = stage.getBoundingClientRect()
      const viewport = scroller.getBoundingClientRect()
      if (rect.top < viewport.top || rect.bottom > viewport.bottom)
        scroller.scrollTo({
          top: scroller.scrollTop + rect.top - viewport.top - 16,
          behavior: "instant",
        })
    }
  }
  const stopMotion = () => {
    timeline.pause()
    setManualMotion(false)
  }
  createEffect(() => {
    if (timeline.playing()) {
      setManualMotion(false)
      setSceneOverride(null)
    }
  })
  createEffect(() => {
    const state = activity()
    setSceneSeed(Math.floor(Math.random() * 1000))
    const forced = untrack(sceneOverride)
    if (
      forced &&
      workScenes.find((entry) => entry.id === forced)?.activity !== state
    )
      setSceneOverride(null)
  })
  onMount(() => {
    const changed = () => {
      setReduced(motionPreference.matches)
      if (motionPreference.matches) stopMotion()
    }
    const visibility = () => {
      setVisible(!document.hidden)
      if (document.hidden && previewMode() === "studio") stopMotion()
    }
    motionPreference.addEventListener("change", changed)
    document.addEventListener("visibilitychange", visibility)
    createEffect(() => {
      const mode = previewMode()
      let observer: IntersectionObserver | undefined
      let cancelled = false
      queueMicrotask(() => {
        if (cancelled) return
        const stage = document.querySelector(
          mode === "app" ? ".pa-layout" : ".ps-live-study > .ps-stage"
        )
        observer = new IntersectionObserver(
          ([entry]) => setVisible(entry.isIntersecting),
          { threshold: 0.1 }
        )
        if (stage) observer.observe(stage)
      })
      onCleanup(() => {
        cancelled = true
        observer?.disconnect()
      })
    })
    onCleanup(() => {
      motionPreference.removeEventListener("change", changed)
      document.removeEventListener("visibilitychange", visibility)
    })
  })
  const choose = (key: keyof PaperLook, options: readonly string[]) => (
    <div class="ps-option-grid" role="group" aria-label={key}>
      <For each={options}>
        {(label, index) => (
          <button
            type="button"
            aria-pressed={current()[key] === index()}
            onClick={() => change(key, index())}
          >
            <PaperCharacter look={{ ...current(), [key]: index() }} size={48} />
            <span>{label}</span>
          </button>
        )}
      </For>
    </div>
  )
  const crewStates: WorkState[] = [
    "thinking",
    "memory",
    "typing",
    "code",
    "slack-sending",
    "telegram-waiting",
  ]
  return (
    <main
      class="av-study ps-studio"
      data-avatar-study="paper-family"
      data-preview-mode={previewMode()}
      data-motion={moving() ? "running" : "paused"}
    >
      <header class="av-study-header">
        <div>
          <h1>Paper family</h1>
          <p>A little personality. A lot going on upstairs.</p>
        </div>
        <a href="/mockups/agent-avatars/today" class="av-text-link">
          All ten directions <V2Icon name="forward" size={15} />
        </a>
      </header>
      <div class="ps-preview-tabs" role="group" aria-label="Paper preview mode">
        <For
          each={[
            { id: "app", label: "In the app" },
            { id: "studio", label: "Character studio" },
          ]}
        >
          {(mode) => (
            <button
              type="button"
              aria-pressed={previewMode() === mode.id}
              onClick={() => {
                setPreviewMode(mode.id)
                timeline.pause()
                setManualMotion(true)
              }}
            >
              {mode.label}
            </button>
          )}
        </For>
      </div>
      <Show
        when={previewMode() === "studio"}
        fallback={
          <PaperAppPreview
            looks={looks()}
            selected={selected()}
            onSelect={setSelected}
            moving={moving()}
            onToggleMotion={() =>
              moving() ? stopMotion() : setManualMotion(true)
            }
          />
        }
      >
        <section
          class="ps-bench"
          aria-label="Paper family customization and motion"
        >
          <div class="ps-live-study">
            <div class="ps-study-top">
              <span>
                {agents[selected()].name}{" "}
                <span class="av-muted">/ {agents[selected()].role}</span>
              </span>
              <span class="ps-preview-note">Scripted preview</span>
            </div>
            <PaperScene
              scene={scene()}
              activity={activity()}
              look={displayLook()}
              moving={moving()}
              angle={angle()}
              fallback={<WorkProp activity={activity()} />}
            />
            <div class="ps-activity-caption" aria-live="polite">
              <h2>
                <V2Icon name={active().icon} size={18} />
                {active().label}
              </h2>
              <p>
                <Show when={activity() === "typing"} fallback={active().note}>
                  <span class="ps-typing-copy">
                    Here’s a useful place to start.
                  </span>
                </Show>
              </p>
            </div>
            <div class="ps-player">
              <Button
                class="ps-play"
                onClick={() =>
                  moving()
                    ? stopMotion()
                    : (setManualMotion(false), timeline.play())
                }
              >
                <V2Icon name={moving() ? "pause" : "play"} size={16} />
                {moving() ? "Pause motion" : "Play workday"}
              </Button>
              <button
                type="button"
                class="ps-replay"
                onClick={() => {
                  setManualMotion(false)
                  timeline.restart()
                }}
              >
                <V2Icon name="reset" size={15} />
                Restart
              </button>
              <span>51 seconds · 20 moments</span>
            </div>
            <div
              class="ps-groups"
              role="group"
              aria-label="Activity categories"
            >
              <For each={["Scenes", "Actions", "Tools", "Messages"]}>
                {(name) => (
                  <button
                    type="button"
                    aria-pressed={group() === name}
                    onClick={() => setGroup(name)}
                  >
                    {name}
                  </button>
                )}
              </For>
            </div>
            <div
              class="ps-activity-choices"
              role="group"
              aria-label="Work activity"
            >
              <Show when={group() === "Scenes"}>
                <For each={workScenes}>
                  {(entry) => (
                    <button
                      type="button"
                      aria-pressed={scene() === entry.id}
                      onClick={() => selectActivity(entry.activity, entry.id)}
                    >
                      <V2Icon name={stateInfo(entry.activity).icon} size={15} />
                      {entry.name}
                    </button>
                  )}
                </For>
              </Show>
              <Show when={group() !== "Scenes"}>
                <For
                  each={workStates.filter(
                    (item) => groupFor(item.id) === group()
                  )}
                >
                  {(entry) => (
                    <button
                      type="button"
                      aria-pressed={activity() === entry.id}
                      onClick={() => selectActivity(entry.id)}
                    >
                      <V2Icon name={entry.icon} size={15} />
                      {entry.label}
                    </button>
                  )}
                </For>
              </Show>
            </div>
            <div
              class="ps-view-options"
              role="group"
              aria-label="Viewing angle"
            >
              <For each={["Auto", "Front", "Left", "Right"]}>
                {(name) => (
                  <button
                    type="button"
                    aria-pressed={view() === name}
                    onClick={() => setView(name)}
                  >
                    {name}
                  </button>
                )}
              </For>
              <button
                type="button"
                class="ps-surprises"
                aria-pressed={surprises()}
                onClick={() => setSurprises(!surprises())}
              >
                Surprises {surprises() ? "on" : "off"}
              </button>
            </div>
            <p class="ps-simulation-note">
              Activity is illustrative. Messages stay in this study.
            </p>
          </div>
          <div class="ps-dressing-room">
            <div
              class="ps-panel-tabs"
              role="group"
              aria-label="Character controls"
            >
              <For each={["Body", "Accessories", "Expressions"]}>
                {(name) => (
                  <button
                    type="button"
                    aria-pressed={panel() === name}
                    onClick={() => setPanel(name)}
                  >
                    {name}
                  </button>
                )}
              </For>
            </div>
            <Show when={panel() === "Body"}>
              <p class="ps-control-help">
                Same personality, a different silhouette.
              </p>
              {choose("body", bodyOptions)}
            </Show>
            <Show when={panel() !== "Body"}>
              <Show
                when={panel() === "Accessories"}
                fallback={
                  <>
                    <p class="ps-control-help">
                      Auto follows the work. Pick a mood to keep their
                      personality while they work.
                    </p>
                    {choose("expression", expressionOptions)}
                  </>
                }
              >
                <fieldset>
                  <legend>Eyewear</legend>
                  {choose("eyewear", eyewearOptions)}
                </fieldset>
                <fieldset>
                  <legend>Something on top</legend>
                  {choose("headwear", headwearOptions)}
                </fieldset>
                <fieldset>
                  <legend>A little extra</legend>
                  {choose("extra", extraOptions)}
                </fieldset>
              </Show>
            </Show>
            <fieldset class="ps-color-field">
              <legend>Paper tint</legend>
              <div class="av-swatches">
                <For each={tones}>
                  {(tone, index) => (
                    <button
                      type="button"
                      data-ditto-theme={tone}
                      data-ditto-mode="light"
                      aria-label={`${tone} paper tint`}
                      aria-pressed={current().tone === index()}
                      onClick={() => change("tone", index())}
                    >
                      <span />
                      <Show when={current().tone === index()}>
                        <V2Icon name="check" size={16} />
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
            <button
              type="button"
              class="ps-reset-look"
              onClick={() =>
                setLooks((list) =>
                  list.map((look, index) =>
                    index === selected() ? { ...paperLooks[index] } : look
                  )
                )
              }
            >
              Reset {agents[selected()].name}’s look
            </button>
          </div>
        </section>
        <section class="ps-crew" aria-label="Your agents at work">
          <div class="av-section-heading">
            <h2>Different personalities. Same family.</h2>
            <p>Choose someone to make them your own.</p>
          </div>
          <div class="ps-crew-list">
            <For each={agents}>
              {(agent, index) => (
                <button
                  type="button"
                  aria-pressed={selected() === index()}
                  onClick={() => setSelected(index())}
                >
                  <PaperCharacter
                    look={looks()[index()]}
                    size={56}
                    activity={
                      index() === selected() ? activity() : crewStates[index()]
                    }
                    animate={false}
                  />
                  <span>
                    <strong>{agent.name}</strong>
                    <small>
                      {
                        stateInfo(
                          index() === selected()
                            ? activity()
                            : crewStates[index()]
                        ).label
                      }
                    </small>
                  </span>
                </button>
              )}
            </For>
          </div>
        </section>
        <section
          class="ps-in-the-wild"
          aria-label="Small avatar and activity studies"
        >
          <div>
            <h2>Personality, down to 24 pixels.</h2>
            <p>The face stays recognizable. The label carries the detail.</p>
          </div>
          <div class="ps-small-sizes">
            <For each={[24, 32, 48]}>
              {(size) => (
                <div>
                  <PaperCharacter
                    look={current()}
                    size={size}
                    activity={activity()}
                    animate={moving()}
                  />
                  <span>{size} px</span>
                </div>
              )}
            </For>
          </div>
          <div class="ps-mini-thread">
            <PaperCharacter
              look={current()}
              size={32}
              activity={activity()}
              animate={moving()}
            />
            <span>
              <strong>{agents[selected()].name}</strong>
              <small>{active().label}</small>
            </span>
            <Show
              when={
                activity().startsWith("slack") ||
                activity().startsWith("telegram")
              }
            >
              <ConnectorLogo
                provider={activity().startsWith("slack") ? "slack" : "telegram"}
                size={18}
                decorative
              />
            </Show>
          </div>
        </section>
      </Show>
      <footer class="av-study-footer">
        <span>Paper family · accessory & motion study</span>
        <span>Local choices · no account changes</span>
      </footer>
    </main>
  )
}
