import { For, Match, Show, Switch } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2Icon } from "@/components/v2/V2Brand"
import { tones } from "./data"
import PaperCharacter, { type PaperLook, paperLooks } from "./PaperCharacter"
import type { WorkState } from "./paperScenario"
import "./paperScenes.css"

export const workScenes = [
  { id: "conductor", name: "Conductor", activity: "orchestrate" },
  { id: "marshaller", name: "Ground crew", activity: "orchestrate" },
  { id: "mail", name: "Mail run", activity: "slack-sending" },
  { id: "computer", name: "At the computer", activity: "typing" },
  { id: "notebook", name: "Pen & paper", activity: "write" },
  { id: "scholar", name: "Scholar", activity: "browse" },
  { id: "surveyor", name: "Surveyor", activity: "memory" },
  { id: "teacher", name: "Teacher", activity: "typing" },
] as const satisfies ReadonlyArray<{
  id: string
  name: string
  activity: WorkState
}>
export type SceneID = (typeof workScenes)[number]["id"] | "simple"

export function sceneFor(activity: WorkState, seed: number): SceneID {
  if (activity === "orchestrate") return seed % 2 ? "conductor" : "marshaller"
  if (activity === "typing") return seed % 5 === 0 ? "teacher" : "computer"
  if (activity === "code") return "computer"
  if (activity === "read") return seed % 2 === 0 ? "scholar" : "notebook"
  if (activity === "write") return "notebook"
  if (activity === "browse" || activity === "thinking") return "scholar"
  if (activity === "memory") return seed % 3 === 0 ? "scholar" : "surveyor"
  if (activity === "calendar") return "surveyor"
  if (activity.startsWith("slack") || activity.startsWith("telegram"))
    return "mail"
  return "simple"
}

export function Hand(props: {
  x: number
  y: number
  class?: string
  down?: boolean
  point?: boolean
  size?: number
}) {
  return (
    <svg
      x={props.x}
      y={props.y}
      width={props.size ?? 48}
      height={((props.size ?? 48) * 52) / 48}
      viewBox="0 0 48 48"
      class={`ps-floating-hand ${props.class ?? ""}`}
      overflow="visible"
    >
      <g
        transform={props.down ? "rotate(180 24 24)" : undefined}
        fill="var(--scene-paper)"
        stroke="var(--scene-ink)"
        stroke-width="1.8"
        stroke-linejoin="round"
        stroke-linecap="round"
      >
        <path
          d={
            props.point
              ? "M16 29V7a3.5 3.5 0 0 1 7 0v14c0-5 7-5 7 0 1-4 7-3 7 1v4c7-2 7 4 4 8l-8 10H20L9 33c-5-6 1-10 7-4Z"
              : "M14 28V15a3.5 3.5 0 0 1 7 0V8a3.5 3.5 0 0 1 7 0v7a3.5 3.5 0 0 1 7 0v5a3.5 3.5 0 0 1 7 0v12c0 8-6 13-14 13h-4c-5 0-8-2-12-7l-6-7c-4-5 1-10 5-6Z"
          }
        />
        <path d="M21 28v5m7-8v7m7-5v5" fill="none" opacity=".4" />
      </g>
    </svg>
  )
}

function Keyboard() {
  return (
    <g class="ps-scene-keyboard">
      <path d="m70 164 170 0 16 36H54Z" fill="var(--scene-fold)" />
      <For each={[0, 1, 2]}>
        {(row) => (
          <For each={Array.from({ length: row === 2 ? 5 : 9 }, (_, i) => i)}>
            {(i) => (
              <rect
                class="ps-scene-key"
                x={75 + i * (row === 2 ? 27 : 17) - row * 4}
                y={171 + row * 8}
                width={row === 2 && i === 2 ? 29 : 11}
                height="4"
                rx="1"
                fill="var(--scene-ink)"
                stroke="none"
                style={{ "--key": (i + row * 2) % 7 }}
              />
            )}
          </For>
        )}
      </For>
    </g>
  )
}

export default function PaperWorkScene(props: {
  scene: SceneID
  activity: WorkState
  tone: number
  look: PaperLook
  moving: boolean
}) {
  const provider = () =>
    props.activity.startsWith("telegram") ? "telegram" : "slack"
  return (
    <div
      class="ps-work-scene"
      data-scene={props.scene}
      data-delivery={
        props.activity.endsWith("sent")
          ? "confirmed"
          : props.activity.endsWith("waiting")
            ? "waiting"
            : "sending"
      }
      data-motion={props.moving ? "running" : "paused"}
      data-ditto-theme={tones[props.tone % tones.length]}
      data-ditto-mode="light"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 320 220"
        fill="none"
        stroke="var(--scene-ink)"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <Switch>
          <Match when={props.scene === "computer"}>
            <g class="ps-monitor">
              <path d="M215 61h91v90h-91Z" fill="var(--scene-fold)" />
              <path d="M222 69h76v69h-76Z" fill="var(--scene-canvas)" />
              <path d="M247 151v20m-17 0h42" stroke="var(--scene-muted)" />
              <path
                class="ps-monitor-line"
                d="M233 85h49m-49 13h35m-35 13h43"
                stroke="var(--scene-muted)"
              />
              <path class="ps-monitor-cursor" d="M232 122h5" stroke-width="4" />
            </g>
            <Keyboard />
            <Hand x={90} y={128} class="ps-type-left" down />
            <Hand x={164} y={128} class="ps-type-right" down />
            <path d="M51 205h217" stroke="var(--scene-rule)" />
          </Match>
          <Match when={props.scene === "notebook"}>
            <g class="ps-notebook">
              <path d="m85 124 128-6 15 82-131 7Z" fill="var(--scene-paper)" />
              <path d="m111 125 12 79" stroke="var(--scene-muted)" />
              <path
                d="m133 143 54-2m-51 18 53-2m-51 18 50-2"
                stroke="var(--scene-rule)"
              />
              <path
                class="ps-written-line"
                pathLength="1"
                d="m132 143 8-3 5 4 8-4 6 3 8-4 7 3 8-2m-48 19 8-2 7 2 9-4 7 2 9-3m-37 22 9-3 8 2 7-4 8 2"
                stroke-width="1.6"
              />
            </g>
            <Hand x={66} y={145} class="ps-hold-page" />
            <g class="ps-write-hand">
              <Hand x={167} y={107} down />
              <path d="m187 136-18 35" stroke-width="5" />
              <path
                d="m169 171-3 8 7-5"
                fill="var(--scene-ink)"
                stroke-width="1"
              />
            </g>
          </Match>
          <Match when={props.scene === "conductor"}>
            <path
              d="M62 90 45 153m211-63 20 63M160 99v55"
              stroke="var(--scene-rule)"
              stroke-dasharray="3 6"
            />
            <g class="ps-conductor-left">
              <Hand x={37} y={79} />
              <path
                d="m57 90-21-70"
                stroke="var(--scene-muted)"
                stroke-width="4"
              />
            </g>
            <g class="ps-conductor-right">
              <Hand x={243} y={79} />
              <path
                d="m265 90 22-70"
                stroke="var(--scene-muted)"
                stroke-width="4"
              />
            </g>
            <path d="M128 140h64l-7 25h-51Z" fill="var(--scene-paper)" />
            <path d="M160 165v31m-17 0h34" stroke="var(--scene-muted)" />
            <path
              d="m142 149 13-3 12 5 11-3"
              stroke="var(--scene-muted)"
              stroke-width="1.4"
            />
          </Match>
          <Match when={props.scene === "marshaller"}>
            <g class="ps-marshal-left">
              <Hand x={39} y={83} />
              <path
                class="ps-wand-light"
                d="m57 89-5-62"
                stroke="var(--ditto-selection)"
                stroke-width="14"
                opacity=".28"
              />
              <path
                d="m57 89-5-62"
                stroke="var(--ditto-selection)"
                stroke-width="6"
              />
              <path d="m57 95-1-10" stroke-width="7" />
            </g>
            <g class="ps-marshal-right">
              <Hand x={239} y={83} />
              <path
                class="ps-wand-light"
                d="m259 89 5-62"
                stroke="var(--ditto-selection)"
                stroke-width="14"
                opacity=".28"
              />
              <path
                d="m259 89 5-62"
                stroke="var(--ditto-selection)"
                stroke-width="6"
              />
              <path d="m259 95 1-10" stroke-width="7" />
            </g>
            <path
              d="M105 188h110m-98 14h86"
              stroke="var(--scene-rule)"
              stroke-dasharray="7 9"
            />
            <g class="ps-incoming-plane">
              <path
                d="m136 172 26-38 5 25 21 12-22 1-3 21-9-17Z"
                fill="var(--scene-paper)"
              />
            </g>
          </Match>
          <Match when={props.scene === "mail"}>
            <g class="ps-mail-truck">
              <g class="ps-mail-chassis">
                <path
                  d="M49 169V72q0-14 14-14h108v111Z"
                  fill="var(--scene-paper)"
                />
                <path
                  d="M59 67h102m-100 98h97M171 67v97"
                  stroke="var(--scene-fold)"
                />
                <path
                  d="M171 66h61q14 0 21 14l20 41 13 7q7 4 7 13v34H171Z"
                  fill="var(--scene-fold)"
                />
                <path
                  d="M187 79h41q10 0 14 10l17 37h-72Z"
                  fill="var(--scene-canvas)"
                />
                <foreignObject x="188" y="67" width="69" height="69">
                  <div class="ps-mail-driver">
                    <PaperCharacter
                      look={props.look}
                      size={68}
                      activity={props.activity}
                      animate={props.moving}
                    />
                  </div>
                </foreignObject>
                <path
                  d="M171 66h61q14 0 21 14l20 41 13 7q7 4 7 13v34H171ZM187 79v47h72l-17-37q-4-10-14-10Z"
                  fill="var(--scene-fold)"
                  fill-rule="evenodd"
                />
                <path d="M187 79h41q10 0 14 10l17 37h-72ZM181 133v31m14-29h12" />
                <path
                  d="M49 147h122v19H49Z"
                  fill="var(--scene-fold)"
                  stroke="none"
                />
                <path d="M47 167h246v14H47Z" fill="var(--scene-paper)" />
                <rect
                  x="76"
                  y="91"
                  width="65"
                  height="43"
                  rx="5"
                  fill="var(--scene-fold)"
                />
                <path d="m79 95 29 21 30-21m-59 35 20-18m39 18-19-18" />
                <path d="M280 135h13v12h-13Z" fill="var(--scene-paper)" />
                <path d="M49 139h7v12h-7Z" fill="var(--scene-ink)" />
                <path d="M263 135v19m-10-15 18-8" stroke-width="3" />
                <g transform="translate(224 119) scale(.42)">
                  <Hand x={0} y={0} down />
                </g>
                <path
                  d="M287 183h11m-254 0h10"
                  stroke="var(--scene-muted)"
                  stroke-width="5"
                />
              </g>
              <For each={[92, 247]}>
                {(x) => (
                  <g
                    class="ps-mail-wheel"
                    style={{ "transform-origin": `${x}px 179px` }}
                  >
                    <circle
                      cx={x}
                      cy="179"
                      r="22"
                      fill="var(--scene-ink)"
                      stroke="var(--scene-muted)"
                    />
                    <circle cx={x} cy="179" r="12" fill="var(--scene-paper)" />
                    <path
                      d={`M${x - 7} 179h14m-7-7v14`}
                      stroke="var(--scene-fold)"
                      stroke-width="3"
                    />
                    <circle cx={x} cy="179" r="3" fill="var(--scene-ink)" />
                  </g>
                )}
              </For>
            </g>
            <path
              class="ps-road"
              d="M12 216h284"
              stroke="var(--scene-rule)"
              stroke-dasharray="17 14"
            />
            <g class="ps-mail-handoff">
              <Hand x={219} y={65} />
              <path d="M238 51h37v25h-37Z" fill="var(--scene-paper)" />
              <path d="m239 53 17 12 18-12" />
            </g>
          </Match>
          <Match when={props.scene === "scholar"}>
            <g transform="rotate(-9 146 164)">
              <path d="M77 135h75v58H77Z" fill="var(--scene-paper)" />
              <path
                d="m84 179 19-22 16 12 21-26v41H84Z"
                fill="var(--scene-fold)"
              />
              <circle cx="96" cy="148" r="4" fill="var(--scene-fold)" />
            </g>
            <path d="m153 130 85 9-7 68-85-9Z" fill="var(--scene-paper)" />
            <path
              d="m166 149 55 6m-57 7 53 6m-55 7 39 5"
              stroke="var(--scene-muted)"
              opacity=".6"
            />
            <Hand x={115} y={164} class="ps-hold-page" />
            <Hand x={56} y={6} class="ps-adjust-glasses" point />
          </Match>
          <Match when={props.scene === "surveyor"}>
            <path d="m90 115 117 6 34 75-134 7Z" fill="var(--scene-paper)" />
            <path
              d="m107 149 40-12 26 29 46-10m-105 31 40-14 22 18"
              stroke="var(--scene-rule)"
            />
            <g class="ps-survey-marker">
              <path d="M141 149v-29m0 1 21 5-21 6" fill="var(--scene-fold)" />
              <Hand x={131} y={84} down />
            </g>
            <g class="ps-survey-tripod">
              <rect
                x="235"
                y="85"
                width="30"
                height="17"
                rx="3"
                fill="var(--scene-fold)"
              />
              <path
                d="M250 102v21m0-5-23 80m23-80 22 80m-22-80v82"
                stroke="var(--scene-muted)"
              />
              <circle cx="235" cy="93" r="6" fill="var(--scene-paper)" />
            </g>
            <Hand x={63} y={151} class="ps-hold-map" />
          </Match>
          <Match when={props.scene === "teacher"}>
            <path d="M170 29h139v114H170Z" fill="var(--scene-fold)" />
            <path d="M177 37h125v99H177Z" fill="var(--scene-canvas)" />
            <path d="m191 143-8 56m104-56 8 56" stroke="var(--scene-muted)" />
            <path
              class="ps-board-lesson"
              d="M190 58h90m-90 16h65m-65 16h78m-78 16h42"
              stroke="var(--scene-muted)"
              stroke-width="2"
            />
            <g class="ps-teacher-point">
              <Hand x={106} y={119} />
              <path
                d="m133 134 93-56"
                stroke-width="3"
                stroke="var(--scene-muted)"
              />
            </g>
          </Match>
        </Switch>
      </svg>
      <Show when={props.scene === "conductor"}>
        <div class="ps-subagent-trio">
          <For each={[1, 3, 2]}>
            {(index) => (
              <div>
                <PaperCharacter look={paperLooks[index]} size={28} />
                <span>{["", "Scout", "Cleo", "Patch"][index]}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.scene === "mail"}>
        <div class="ps-mail-provider">
          <ConnectorLogo provider={provider()} size={30} decorative />
          <Show when={props.activity.endsWith("sent")}>
            <span>
              <V2Icon name="check" size={12} />
            </span>
          </Show>
          <Show when={props.activity.endsWith("waiting")}>
            <span>
              <V2Icon name="clock" size={12} />
            </span>
          </Show>
        </div>
      </Show>
    </div>
  )
}
