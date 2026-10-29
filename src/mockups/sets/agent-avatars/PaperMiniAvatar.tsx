import { createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import PaperCharacter, { type PaperLook } from "./PaperCharacter"
import PaperScene from "./PaperScene"
import { Hand, type SceneID } from "./PaperWorkScene"
import { tones } from "./data"
import type { WorkState } from "./paperScenario"

export type MiniRendering = "Full scene" | "Compact action"

export default function PaperMiniAvatar(props: {
  size: number
  look: PaperLook
  scene: SceneID
  activity: WorkState
  moving: boolean
  rendering: MiniRendering
}) {
  let root!: HTMLSpanElement
  const [visible, setVisible] = createSignal(true)
  const moving = () => props.moving && visible()
  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { threshold: 0.1 }
    )
    observer.observe(root)
    onCleanup(() => observer.disconnect())
  })
  const look = () =>
    props.scene === "scholar"
      ? { ...props.look, eyewear: props.look.eyewear || 1 }
      : props.look
  return (
    <span
      class="pa-avatar"
      ref={(element) => {
        root = element
      }}
      data-size={props.size}
      data-rendering={props.rendering}
      data-scene={props.scene}
      data-motion={moving() ? "running" : "paused"}
      data-ditto-theme={tones[props.look.tone % tones.length]}
      data-ditto-mode="light"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "font-size": `${props.size}px`,
      }}
      aria-hidden="true"
    >
      <Show
        when={props.rendering === "Full scene"}
        fallback={
          <>
            <span class="pa-mini-body">
              <PaperCharacter
                look={look()}
                size={props.size * 0.78}
                activity={props.activity}
                animate={false}
              />
            </span>
            <svg
              class="pa-mini-tools"
              viewBox="0 0 24 24"
              fill="var(--ditto-paper)"
              stroke="var(--ditto-paper-ink)"
              stroke-width=".85"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <Switch>
                <Match when={props.scene === "computer"}>
                  <path d="m4 18 15 0 3 5H2Z" fill="var(--ditto-selection)" />
                  <path d="M6 20h2m3 0h2m3 0h2M7 22h9" />
                  <g class="pa-mini-tap">
                    <Hand x={4} y={14} size={6} down />
                  </g>
                  <g class="pa-mini-tap pa-mini-other">
                    <Hand x={14} y={14} size={6} down />
                  </g>
                </Match>
                <Match when={props.scene === "notebook"}>
                  <path d="m3 17 15-1 3 7H4Z" />
                  <path d="m7 17 1 6m2-4h6m-5 2h4" />
                  <g class="pa-mini-write">
                    <Hand x={14} y={13} size={6} down />
                    <path d="m17 17-4 5" stroke-width="1.5" />
                  </g>
                </Match>
                <Match
                  when={
                    props.scene === "conductor" || props.scene === "marshaller"
                  }
                >
                  <g class="pa-mini-baton pa-mini-left">
                    <Hand x={0} y={13} size={5} />
                    <path
                      d="m3 14-1-8"
                      stroke={
                        props.scene === "marshaller"
                          ? "var(--ditto-selection)"
                          : "var(--ditto-paper)"
                      }
                      stroke-width="1.5"
                    />
                  </g>
                  <g class="pa-mini-baton pa-mini-right">
                    <Hand x={19} y={13} size={5} />
                    <path
                      d="m21 14 1-8"
                      stroke={
                        props.scene === "marshaller"
                          ? "var(--ditto-selection)"
                          : "var(--ditto-paper)"
                      }
                      stroke-width="1.5"
                    />
                  </g>
                </Match>
                <Match when={props.scene === "mail"}>
                  <g class="pa-mini-send">
                    <Hand x={9} y={15} size={6} />
                    <path d="M13 14h10v8H13Zm0 1 5 4 5-4" />
                  </g>
                </Match>
                <Match when={props.scene === "scholar"}>
                  <path d="m3 18 9-1 9 1-1 5-8-1-8 1Zm9-1v5" />
                  <path d="m6 20 3-1m6 0 3 1" />
                  <g class="pa-mini-glasses">
                    <Hand x={0} y={8} size={6} point />
                  </g>
                </Match>
                <Match when={props.scene === "surveyor"}>
                  <path d="m3 19 16-2 3 6H4Z" />
                  <g class="pa-mini-marker">
                    <path d="M17 21V11l6 2-6 2" fill="var(--ditto-selection)" />
                    <Hand x={13} y={13} size={6} down />
                  </g>
                </Match>
                <Match when={props.scene === "teacher"}>
                  <path d="M15 12h8v9h-8Z" fill="var(--ditto-selection)" />
                  <path d="M17 15h4m-4 3h3" />
                  <g class="pa-mini-point">
                    <Hand x={6} y={16} size={6} />
                    <path
                      d="m11 18 8-3"
                      stroke="var(--ditto-paper)"
                      stroke-width="1.5"
                    />
                  </g>
                </Match>
              </Switch>
            </svg>
          </>
        }
      >
        <span
          class="pa-full-world"
          style={{ transform: `scale(${props.size / 360})` }}
        >
          <PaperScene
            scene={props.scene}
            activity={props.activity}
            look={look()}
            moving={moving()}
          />
        </span>
      </Show>
    </span>
  )
}
