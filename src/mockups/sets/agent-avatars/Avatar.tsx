import { For, Match, Switch } from "solid-js"
import LiveModeFace, { type LiveModeFaceState } from "@/components/LiveModeFace"
import { agents, type DirectionID, tones } from "./data"
import type { FaceState } from "./scenario"

export type AvatarProps = {
  initial?: string
  family: DirectionID
  seed?: number
  tone?: number
  detail?: number
  size?: number
  state?: FaceState
}

function Eyes(props: { seed: number; state: FaceState; pixel?: boolean }) {
  const gap = () => 12 + (props.seed % 3) * 2
  const y = () => (props.state === "thinking" ? 44 : 48)
  return (
    <g fill="var(--av-ink)" class="av-eyes">
      <For each={[-1, 1]}>
        {(side) => (
          <Switch
            fallback={
              <ellipse
                cx={50 + side * gap()}
                cy={y()}
                rx="4"
                ry={props.state === "listening" ? 7 : 5}
              />
            }
          >
            <Match when={props.state === "speaking"}>
              <path
                d={`M${46 + side * gap()} 49q4 -7 8 0`}
                fill="none"
                stroke="var(--av-ink)"
                stroke-width="3.8"
                stroke-linecap="round"
              />
            </Match>
            <Match when={props.pixel}>
              <rect
                x={46 + side * gap()}
                y={y() - 4}
                width="7"
                height={props.state === "thinking" ? 3 : 8}
              />
            </Match>
          </Switch>
        )}
      </For>
      <Switch
        fallback={
          <path
            d="M43 63q7 6 14 0"
            fill="none"
            stroke="var(--av-ink)"
            stroke-width="3"
            stroke-linecap="round"
          />
        }
      >
        <Match when={props.state === "speaking"}>
          <ellipse cx="50" cy="64" rx="6" ry="7" />
        </Match>
        <Match when={props.state === "thinking"}>
          <path
            d="M46 63h8"
            stroke="var(--av-ink)"
            stroke-width="3"
            stroke-linecap="round"
          />
        </Match>
      </Switch>
    </g>
  )
}

function Accessory(props: { detail: number; paper?: boolean; seed?: number }) {
  // Fit the frames to each face's eye centers. Paper Ditto's centers come
  // from the 96-unit production rig; Pebble eyes use the study's seed.
  const gap = () =>
    props.paper ? ((62.91 - 33.09) / 96) * 50 : 12 + ((props.seed ?? 0) % 3) * 2
  const centerY = () => (props.paper ? (45.94 / 96) * 100 : 48)
  const lensWidth = () => gap() * 2 - 3
  const lensHeight = () => (props.paper ? 29 : 25)
  return (
    <Switch>
      <Match when={props.detail === 1}>
        <g
          class="av-spectacles"
          fill="none"
          stroke="var(--av-ink)"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <For each={[-1, 1]}>
            {(side) => (
              <rect
                x={50 + side * gap() - lensWidth() / 2}
                y={centerY() - lensHeight() / 2}
                width={lensWidth()}
                height={lensHeight()}
                rx={props.paper ? 10 : 8}
              />
            )}
          </For>
          <path
            d={`M48.5 ${centerY() - 3}Q50 ${centerY() - 5} 51.5 ${centerY() - 3}`}
          />
          <path
            d={`M${50 - gap() - lensWidth() / 2 - 4} ${centerY() - 5}l4 2M${50 + gap() + lensWidth() / 2} ${centerY() - 3}l4 -2`}
          />
        </g>
      </Match>
      <Match when={props.detail === 2}>
        <path
          d="M50 26V15m0 5c-11 0-13-6-13-10 9 0 13 4 13 10Zm0-3c0-8 6-11 12-11 0 8-5 11-12 11Z"
          fill="var(--av-fill)"
          stroke="var(--av-ink)"
          stroke-width="2.5"
          stroke-linejoin="round"
        />
      </Match>
    </Switch>
  )
}

function AsciiHead(props: { seed: number; detail: number; state: FaceState }) {
  const cells = () => {
    const result: { x: number; y: number; char: string; tone: number }[] = []
    const step = props.detail === 2 ? 3.5 : props.detail === 1 ? 6 : 4.5
    const width = 32 + (props.seed % 3) * 2
    for (let y = 9; y < 91; y += step)
      for (let x = 12; x < 90; x += step) {
        const dx = (x - 50) / width,
          dy = (y - 48) / 39
        if (dx * dx + dy * dy > 1) continue
        const eyeY = props.state === "thinking" ? 39 : 45
        const eyes =
          (Math.abs(x - 37) < 5 || Math.abs(x - 63) < 5) &&
          Math.abs(y - eyeY) < (props.state === "listening" ? 7 : 5)
        const mouth =
          props.state === "speaking"
            ? Math.abs(x - 50) < 6 && Math.abs(y - 66) < 6
            : Math.abs(y - (66 - ((x - 50) / 8) ** 2)) < 2.4 &&
              Math.abs(x - 50) < 13
        const edge = dx * dx + dy * dy > 0.83
        result.push({
          x,
          y,
          char:
            eyes || mouth
              ? "█"
              : edge
                ? "▓"
                : ["·", ":", "+", "×"][
                    (Math.round(x * 3 + y) + props.seed) % 4
                  ],
          tone: eyes || mouth || edge ? 1 : 0.5,
        })
      }
    return result
  }
  return (
    <g class="av-ascii">
      <For each={cells()}>
        {(cell) => (
          <text
            x={cell.x}
            y={cell.y}
            font-size={
              props.detail === 1 ? "6" : props.detail === 2 ? "3.7" : "4.8"
            }
            opacity={cell.tone}
            fill="var(--av-ink)"
            text-anchor="middle"
          >
            {cell.char}
          </text>
        )}
      </For>
      <circle
        cx="50"
        cy="23"
        r="3.2"
        fill="none"
        stroke="var(--av-ink)"
        stroke-width="1.8"
      />
      <circle cx="46" cy="30" r="1.7" fill="var(--av-ink)" />
      <circle cx="54" cy="30" r="1.7" fill="var(--av-ink)" />
    </g>
  )
}

export default function Avatar(props: AvatarProps) {
  const liveState = (): LiveModeFaceState => {
    const current = props.state ?? "idle"
    return current === "thinking" ? "tool_calling" : current
  }
  const seed = () => props.seed ?? 0,
    detail = () => props.detail ?? seed() % 3,
    state = () => props.state ?? "idle",
    size = () => props.size ?? 48
  return (
    <span
      class={`av-avatar av-avatar--${props.family}`}
      data-ditto-theme={tones[(props.tone ?? seed()) % tones.length]}
      data-ditto-mode="light"
      data-face-state={state()}
      data-accessory={
        detail() === 1 ? "glasses" : detail() === 2 ? "sprout" : "plain"
      }
      style={{ width: `${size()}px`, height: `${size()}px` }}
      aria-hidden="true"
    >
      <Switch
        fallback={
          <svg viewBox="0 0 100 100" width={size()} height={size()}>
            <Switch>
              <Match when={props.family === "ascii-heads"}>
                <AsciiHead seed={seed()} detail={detail()} state={state()} />
              </Match>
              <Match when={props.family === "pocket-bot"}>
                <path
                  d={detail() === 2 ? "M40 20 35 9m25 11 5-11" : "M50 22V9"}
                  fill="none"
                  stroke="var(--av-ink)"
                  stroke-width="3"
                  stroke-linecap="round"
                />
                <circle
                  cx="50"
                  cy="9"
                  r="4"
                  fill="var(--av-fill)"
                  stroke="var(--av-ink)"
                  stroke-width="2"
                />
                <rect
                  x="8"
                  y="41"
                  width="10"
                  height="21"
                  rx="4"
                  fill="var(--av-fill)"
                  stroke="var(--av-ink)"
                  stroke-width="2.5"
                />
                <rect
                  x="82"
                  y="41"
                  width="10"
                  height="21"
                  rx="4"
                  fill="var(--av-fill)"
                  stroke="var(--av-ink)"
                  stroke-width="2.5"
                />
                <rect
                  x="17"
                  y="23"
                  width="66"
                  height="61"
                  rx={detail() === 1 ? 29 : 16}
                  fill="var(--av-fill)"
                  stroke="var(--av-ink)"
                  stroke-width="2.5"
                />
                <rect
                  x="24"
                  y="32"
                  width="52"
                  height="40"
                  rx="11"
                  fill="var(--av-paper)"
                />
                <Eyes seed={seed()} state={state()} />
                <path
                  d="M42 79h16"
                  stroke="var(--av-ink)"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </Match>
              <Match when={props.family === "pixel-sprites"}>
                <g shape-rendering="crispEdges">
                  <path
                    d={
                      detail() === 1
                        ? "M20 17h12v12h36V17h12v18h6v42H74v12H62V77H38v12H26V77H14V35h6Z"
                        : detail() === 2
                          ? "M38 11h24v12h12v12h12v36H74v12H62v-6H38v6H26V71H14V35h12V23h12Z"
                          : "M26 23h48v6h12v12h6v24H80v12H68v6H56V71H44v12H32v-6H20V65H8V41h6V29h12Z"
                    }
                    fill="var(--av-fill)"
                  />
                  <Eyes seed={seed()} state={state()} pixel />
                  <path
                    d="M27 55h8v5h-8m38-5h8v5h-8"
                    fill="var(--av-ink)"
                    opacity=".18"
                  />
                </g>
              </Match>
              <Match when={props.family === "soft-pebbles"}>
                <path
                  d={
                    detail() === 1
                      ? "M50 11C75 11 90 45 87 67c-2 15-19 22-37 22S14 82 13 67C11 46 26 11 50 11Z"
                      : detail() === 2
                        ? "M15 40C15 19 37 9 53 17c17-10 34 3 33 20 11 16 5 44-13 48-11 10-37 6-43 0C10 82 4 56 15 40Z"
                        : "M10 53C10 22 28 12 52 16c28-6 39 15 37 37 4 26-15 35-37 33C23 93 7 77 10 53Z"
                  }
                  fill="var(--av-fill)"
                />
                <Eyes seed={seed()} state={state()} />
                <Accessory detail={detail()} seed={seed()} />
              </Match>
              <Match when={props.family === "ink-faces"}>
                <path
                  d={
                    detail() === 1
                      ? "M50 13C75 13 85 32 84 53S73 87 50 87 15 75 16 53 25 13 50 13Z"
                      : detail() === 2
                        ? "M27 15h46l14 27-9 37-28 10-28-10-9-37Z"
                        : "M17 20h66v60H17Z"
                  }
                  fill="none"
                  stroke="var(--av-ink)"
                  stroke-width="3"
                  stroke-linejoin="round"
                />
                <Eyes seed={seed()} state={state()} />
                <path
                  d={
                    seed() % 2
                      ? "M28 31h15m14 0 15 5"
                      : "M28 35q7-7 15-3m14 0q8-4 15 3"
                  }
                  fill="none"
                  stroke="var(--av-ink)"
                  stroke-width="3"
                  stroke-linecap="round"
                />
              </Match>
              <Match when={props.family === "folded-notes"}>
                <g transform={`rotate(${((seed() % 3) - 1) * 6} 50 50)`}>
                  <path
                    d={
                      detail() === 1
                        ? "M17 13h39l27 27v47H17Z"
                        : detail() === 2
                          ? "M17 13h54l12 12v62H17Z"
                          : "M17 13h48l18 18v56H17Z"
                    }
                    fill="var(--av-fill)"
                    stroke="var(--av-ink)"
                    stroke-width="2.5"
                    stroke-linejoin="round"
                  />
                  <path
                    d={
                      detail() === 1
                        ? "M56 13v27h27"
                        : detail() === 2
                          ? "M71 13v12h12"
                          : "M65 13v18h18"
                    }
                    fill="var(--av-paper)"
                    stroke="var(--av-ink)"
                    stroke-width="2.5"
                    stroke-linejoin="round"
                  />
                  <Eyes seed={seed()} state={state()} />
                  <path
                    d="M29 77h18"
                    stroke="var(--av-ink)"
                    stroke-width="2"
                    opacity=".3"
                  />
                </g>
              </Match>
              <Match when={props.family === "orbitals"}>
                <circle cx="50" cy="50" r="28" fill="var(--av-fill)" />
                <g transform={`rotate(${detail() * 45 - 30} 50 50)`}>
                  <ellipse
                    cx="50"
                    cy="50"
                    rx="44"
                    ry="21"
                    fill="none"
                    stroke="var(--av-ink)"
                    stroke-width="2.3"
                  />
                  <circle
                    cx="13"
                    cy="39"
                    r="6"
                    fill="var(--av-fill)"
                    stroke="var(--av-ink)"
                    stroke-width="2"
                  />
                </g>
                <g transform="translate(15 14) scale(.7)">
                  <Eyes seed={seed()} state={state()} />
                </g>
              </Match>
              <Match when={props.family === "totems"}>
                <path
                  d={
                    detail() === 1
                      ? "M26 58h48l13 27H13Z"
                      : detail() === 2
                        ? "M23 62a27 20 0 0 1 54 0v23H23Z"
                        : "M23 61h54v24H23Z"
                  }
                  fill="var(--av-paper)"
                />
                <Switch
                  fallback={
                    <rect
                      x="19"
                      y="15"
                      width="62"
                      height="53"
                      rx="17"
                      fill="var(--av-fill)"
                    />
                  }
                >
                  <Match when={detail() === 1}>
                    <path
                      d="M50 8 87 38 73 70H27L13 38Z"
                      fill="var(--av-fill)"
                    />
                  </Match>
                  <Match when={detail() === 2}>
                    <path
                      d="M14 29a15 15 0 0 1 27-9 15 15 0 0 1 27 0 15 15 0 0 1 18 25v24H14Z"
                      fill="var(--av-fill)"
                    />
                  </Match>
                </Switch>
                <g transform="translate(0 -7)">
                  <Eyes seed={seed()} state={state()} />
                </g>
              </Match>
              <Match when={props.family === "monograms"}>
                <rect
                  x="9"
                  y="9"
                  width="82"
                  height="82"
                  rx={detail() === 1 ? 41 : detail() === 2 ? 8 : 23}
                  fill="var(--av-fill)"
                />
                <text
                  x="50"
                  y="73"
                  text-anchor="middle"
                  class="av-initial"
                  fill="var(--av-ink)"
                >
                  {props.initial ?? agents[seed() % agents.length].initial}
                </text>
                <rect
                  x="33"
                  y="47"
                  width="34"
                  height="18"
                  rx="9"
                  fill="var(--av-fill)"
                />
                <g transform="translate(23 29) scale(.54)">
                  <Eyes seed={seed()} state={state()} />
                </g>
              </Match>
            </Switch>
          </svg>
        }
      >
        <Match when={props.family === "paper-family"}>
          <span class="av-paper-rig">
            <LiveModeFace
              state={liveState()}
              amplitude={state() === "speaking" ? 0.09 : 0}
            />
          </span>
          <svg class="av-accessory" viewBox="0 0 100 100">
            <Accessory detail={detail()} paper />
          </svg>
        </Match>
      </Switch>
    </span>
  )
}
