import {
  type Component,
  createResource,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { type MockupSet, PlaybackContext } from "./define"
import { mockupPath, mockupSets, parseMockupPath } from "./registry"
import type { Timeline } from "./timeline"

type Viewport = "desktop" | "mobile"

const SPEEDS = [0.5, 1, 2, 4]

function readLocation() {
  return parseMockupPath(location.pathname)
}

function formatSeconds(ms: number) {
  return `${(ms / 1000).toFixed(1)}s`
}

function PlaybackBar(props: { timeline: Timeline }) {
  const t = () => props.timeline
  return (
    <div class="mockup-playback" role="group" aria-label="Playback">
      <button
        type="button"
        class="mockup-button mockup-button--primary"
        onClick={() => (t().playing() ? t().pause() : t().play())}
        aria-label={t().playing() ? "Pause" : "Play"}
      >
        {t().playing() ? "Pause" : "Play"}
      </button>
      <button type="button" class="mockup-button" onClick={() => t().restart()}>
        Restart
      </button>
      <input
        class="mockup-scrub"
        type="range"
        min="0"
        max={t().duration}
        step="10"
        value={t().elapsed()}
        aria-label="Scenario time"
        onInput={(event) => t().seek(Number(event.currentTarget.value))}
      />
      <span class="mockup-time">
        {formatSeconds(t().elapsed())} / {formatSeconds(t().duration)}
      </span>
      <select
        class="mockup-select"
        aria-label="Speed"
        value={String(t().speed())}
        onChange={(event) => t().setSpeed(Number(event.currentTarget.value))}
      >
        <For each={SPEEDS}>
          {(speed) => <option value={speed}>{speed}×</option>}
        </For>
      </select>
    </div>
  )
}

function SetIndex() {
  return (
    <main class="mockup-index">
      <h1>Mockups</h1>
      <p>
        Open a set, click through its versions in the bar, and press Play to
        stream its scenario.
      </p>
      <Show
        when={mockupSets.length > 0}
        fallback={<p>No sets yet. Add one under src/mockups/sets/.</p>}
      >
        <ul>
          <For each={mockupSets}>
            {(entry) => (
              <li>
                <a href={mockupPath(entry.slug)}>{entry.slug}</a>
                <Show when={entry.scratch}>
                  <span class="mockup-tag">tmp</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </main>
  )
}

function SetView(props: { slug: string; version?: string }) {
  const entry = () => mockupSets.find((item) => item.slug === props.slug)
  const [set] = createResource(entry, (found) => found.load())
  const [timeline, setTimeline] = createSignal<Timeline>()
  const [viewport, setViewport] = createSignal<Viewport>("desktop")
  const [showIdea, setShowIdea] = createSignal(true)

  const versions = () => set()?.versions ?? []
  const activeIndex = () => {
    const index = versions().findIndex((v) => v.id === props.version)
    return index === -1 ? 0 : index
  }
  const active = () => versions()[activeIndex()]

  const go = (index: number) => {
    const list = versions()
    if (list.length === 0) return
    const next = list[(index + list.length) % list.length]
    history.pushState(null, "", mockupPath(props.slug, next.id))
    dispatchEvent(new PopStateEvent("popstate"))
  }

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target?.closest("input, textarea, select, button, a, [contenteditable]")
      )
        return
      if (event.key === "ArrowRight") go(activeIndex() + 1)
      if (event.key === "ArrowLeft") go(activeIndex() - 1)
      if (event.key === " " && timeline()) {
        event.preventDefault()
        const t = timeline()!
        if (t.playing()) t.pause()
        else t.play()
      }
    }
    addEventListener("keydown", onKey)
    onCleanup(() => removeEventListener("keydown", onKey))
  })

  return (
    <Show
      when={entry()}
      fallback={
        <main class="mockup-index">
          <h1>No set named “{props.slug}”</h1>
          <a href={mockupPath()}>All mockups</a>
        </main>
      }
    >
      <div class="mockup-shell" data-viewport={viewport()}>
        <header class="mockup-bar">
          <div class="mockup-bar__row">
            <a class="mockup-home" href={mockupPath()} aria-label="All mockups">
              Mockups
            </a>
            <span class="mockup-title">{set()?.title ?? props.slug}</span>
            <Show when={set()?.issue}>
              <a
                class="mockup-tag"
                href={`https://omniaura-team.atlassian.net/browse/${set()!.issue}`}
                target="_blank"
                rel="noreferrer"
              >
                {set()!.issue}
              </a>
            </Show>
            <nav class="mockup-versions" aria-label="Versions">
              <For each={versions()}>
                {(version, index) => (
                  <a
                    class="mockup-version"
                    href={mockupPath(props.slug, version.id)}
                    aria-current={
                      index() === activeIndex() ? "page" : undefined
                    }
                    onClick={(event) => {
                      event.preventDefault()
                      go(index())
                    }}
                  >
                    <span class="mockup-version__key">{index() + 1}</span>
                    {version.label}
                  </a>
                )}
              </For>
            </nav>
            <div class="mockup-tools">
              <button
                type="button"
                class="mockup-button"
                aria-pressed={viewport() === "mobile"}
                onClick={() =>
                  setViewport(viewport() === "mobile" ? "desktop" : "mobile")
                }
              >
                {viewport() === "mobile" ? "Mobile 390" : "Desktop"}
              </button>
              <button
                type="button"
                class="mockup-button"
                aria-pressed={showIdea()}
                onClick={() => setShowIdea(!showIdea())}
              >
                Notes
              </button>
            </div>
          </div>
          <Show when={timeline()}>
            {(current) => <PlaybackBar timeline={current()} />}
          </Show>
          <Show when={showIdea() && active()}>
            <p class="mockup-idea">{active()!.idea}</p>
          </Show>
        </header>
        <div class="mockup-stage">
          <div class="mockup-frame">
            <Show when={active()} keyed>
              {(version) => (
                <PlaybackContext.Provider value={{ register: setTimeline }}>
                  {(() => {
                    setTimeline(undefined)
                    return <Dynamic component={version.component} />
                  })()}
                </PlaybackContext.Provider>
              )}
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}

export const MockupShell: Component = () => {
  const [route, setRoute] = createSignal(readLocation())
  onMount(() => {
    const onPop = () => setRoute(readLocation())
    addEventListener("popstate", onPop)
    onCleanup(() => removeEventListener("popstate", onPop))
  })
  return (
    <Show when={route().set} fallback={<SetIndex />} keyed>
      {(slug) => <SetView slug={slug} version={route().version} />}
    </Show>
  )
}

export type { MockupSet }
