import { For, Match, Show, Switch } from "solid-js"
import Avatar from "./Avatar"
import { tones } from "./data"
import type { WorkState } from "./paperScenario"

export const bodyOptions = [
  "Paper",
  "Turned corner",
  "Bookmark",
  "Concertina",
  "Scroll",
  "Ticket",
  "Paper stack",
] as const
export const eyewearOptions = [
  "None",
  "Studio frames",
  "Round frames",
  "Sunshades",
] as const
export const headwearOptions = [
  "None",
  "Sprout",
  "Cap",
  "Beanie",
  "Bow",
  "Halo",
  "Crown",
] as const
export const extraOptions = [
  "None",
  "Headphones",
  "Freckles",
  "Star pin",
] as const
export const expressionOptions = [
  "Auto",
  "Content",
  "Curious",
  "Focused",
  "Skeptical",
  "Surprised",
  "Sleepy",
  "Delighted",
] as const
export type PaperLook = {
  body: number
  tone: number
  eyewear: number
  headwear: number
  extra: number
  expression: number
}

export const paperLooks: PaperLook[] = [
  { body: 1, tone: 0, eyewear: 1, headwear: 0, extra: 0, expression: 0 },
  { body: 2, tone: 1, eyewear: 0, headwear: 1, extra: 2, expression: 0 },
  { body: 3, tone: 2, eyewear: 2, headwear: 4, extra: 0, expression: 0 },
  { body: 4, tone: 4, eyewear: 0, headwear: 2, extra: 1, expression: 0 },
  { body: 5, tone: 3, eyewear: 1, headwear: 3, extra: 0, expression: 0 },
  { body: 6, tone: 0, eyewear: 0, headwear: 5, extra: 3, expression: 0 },
]

function BodyContour(props: { body: number }) {
  return (
    <Switch>
      <Match when={props.body === 1}>
        <path d="M11 7h58l20 20v64H11Z" />
        <path d="M69 7v20h20" fill="var(--ps-fold)" />
      </Match>
      <Match when={props.body === 2}>
        <path d="M16 6h68v88L50 79 16 94Z" />
        <path d="M76 15v63" fill="none" opacity=".22" />
      </Match>
      <Match when={props.body === 3}>
        <path d="m10 12 18-5 17 6 18-6 26 8v73l-20 5-19-6-18 6-22-7Z" />
        <path d="M28 8v83m35-82v80" fill="none" opacity=".18" />
      </Match>
      <Match when={props.body === 4}>
        <path d="M17 16h66v68H17Z" />
        <rect
          x="8"
          y="6"
          width="84"
          height="19"
          rx="9.5"
          fill="var(--ps-fold)"
        />
        <rect
          x="8"
          y="75"
          width="84"
          height="19"
          rx="9.5"
          fill="var(--ps-fold)"
        />
        <path d="M20 10q-9 0-7 9m67 60q9 0 7 9" fill="none" />
      </Match>
      <Match when={props.body === 5}>
        <path d="M10 9h80v28c-10 0-10 22 0 22v32H10V59c10 0 10-22 0-22Z" />
        <path d="M23 16h54M23 83h54" stroke-dasharray="2 3" opacity=".4" />
      </Match>
      <Match when={props.body === 6}>
        <path d="m24 4 69 15-16 76L7 79Z" fill="var(--ps-fold)" />
        <path d="m11 15 67-7 11 77-70 9Z" />
      </Match>
    </Switch>
  )
}

function autoExpression(activity: WorkState) {
  if (activity === "thinking" || activity === "memory" || activity === "browse")
    return "Curious"
  if (["typing", "code", "read", "calendar"].includes(activity))
    return "Focused"
  if (activity === "approval" || activity === "listening") return "Curious"
  if (activity === "retry") return "Surprised"
  if (activity.endsWith("sent") || activity === "done") return "Delighted"
  return "Content"
}

export default function PaperCharacter(props: {
  look: PaperLook
  size?: number
  activity?: WorkState
  animate?: boolean
}) {
  const activity = () => props.activity ?? "idle"
  const expression = () =>
    props.look.expression === 0
      ? autoExpression(activity())
      : expressionOptions[props.look.expression]
  const size = () => props.size ?? 64
  return (
    <span
      class="ps-character"
      data-ditto-theme={tones[props.look.tone % tones.length]}
      data-ditto-mode="light"
      data-eyewear={props.look.eyewear}
      data-body={bodyOptions[props.look.body]}
      data-expression={expression()}
      data-work={activity()}
      data-motion={props.animate ? "running" : "paused"}
      style={{ width: `${size()}px`, height: `${size()}px` }}
      aria-hidden="true"
    >
      <Show when={props.look.body > 0}>
        <svg
          class="ps-silhouette ps-depth"
          viewBox="0 0 100 100"
          fill="var(--ps-fold)"
          stroke="var(--ps-ink)"
          stroke-width="1.5"
          stroke-linejoin="round"
        >
          <BodyContour body={props.look.body} />
        </svg>
        <svg
          class="ps-silhouette"
          viewBox="0 0 100 100"
          fill="var(--ps-fill)"
          stroke="var(--ps-ink)"
          stroke-width="1.5"
          stroke-linejoin="round"
        >
          <BodyContour body={props.look.body} />
        </svg>
      </Show>
      <span class="ps-face">
        <Avatar
          family="paper-family"
          detail={0}
          tone={props.look.tone}
          size={size()}
        />
      </span>
      <svg
        class="ps-accessories"
        viewBox="0 0 100 100"
        fill="var(--ps-fill)"
        stroke="var(--ps-ink)"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <Switch>
          <Match when={props.look.headwear === 1}>
            <path d="M50 24V13m0 5C38 18 37 9 37 7c9 0 13 3 13 11Zm0-2C50 8 56 5 63 5c0 9-7 11-13 11Z" />
          </Match>
          <Match when={props.look.headwear === 2}>
            <path d="M18 24C23 5 42 5 54 9c15 1 22 8 23 17Z" />
            <path
              d="M15 24c22-4 45-3 70 3-17 5-41 2-70-3Z"
              fill="var(--ps-fold)"
            />
            <path d="M53 10q-5 4-5 11" fill="none" />
          </Match>
          <Match when={props.look.headwear === 3}>
            <path d="M20 23C20 6 36 3 50 6c18-4 30 4 30 17Z" />
            <rect
              x="17"
              y="19"
              width="66"
              height="12"
              rx="5"
              fill="var(--ps-fold)"
            />
            <path d="M27 23v4m9-4v4m9-4v4m9-4v4m9-4v4m9-4v4" />
            <circle cx="50" cy="5" r="6" />
          </Match>
          <Match when={props.look.headwear === 4}>
            <path d="M68 18 55 8q-9 17 9 20l4-10 12-10q9 17-9 20Z" />
            <circle cx="68" cy="20" r="4" fill="var(--ps-fold)" />
          </Match>
          <Match when={props.look.headwear === 5}>
            <ellipse
              cx="50"
              cy="6"
              rx="23"
              ry="5"
              fill="none"
              stroke-width="2.5"
            />
          </Match>
          <Match when={props.look.headwear === 6}>
            <path d="m28 22-3-17 15 9L50 2l10 12 15-9-3 17Z" />
            <path d="M30 25h40" />
          </Match>
        </Switch>
        <Show when={props.look.eyewear > 0}>
          <g
            class="ps-frames"
            fill={props.look.eyewear === 3 ? "var(--ps-ink)" : "none"}
          >
            <For each={[34.469, 65.531]}>
              {(center) => (
                <Switch
                  fallback={
                    <rect
                      x={center - 14.03}
                      y="33.35"
                      width="28.06"
                      height="29"
                      rx={props.look.eyewear === 3 ? 5 : 10}
                    />
                  }
                >
                  <Match when={props.look.eyewear === 2}>
                    <circle cx={center} cy="47.85" r="14.3" />
                  </Match>
                </Switch>
              )}
            </For>
            <path
              d="M48.5 44.85q1.5-2 3 0M16.44 42.85l4 2m59.12 0 4-2"
              fill="none"
            />
            <Show when={props.look.eyewear === 3}>
              <path
                d="m27 39-3 7m34-7-3 7"
                stroke="var(--ps-fill)"
                opacity=".7"
              />
            </Show>
          </g>
        </Show>
        <Switch>
          <Match when={props.look.extra === 1}>
            <path d="M11 49C7 8 91 8 89 49" fill="none" stroke-width="4" />
            <rect
              x="6"
              y="40"
              width="10"
              height="24"
              rx="5"
              fill="var(--ps-ink)"
            />
            <rect
              x="84"
              y="40"
              width="10"
              height="24"
              rx="5"
              fill="var(--ps-ink)"
            />
            <path d="M89 60q-2 13-16 13" fill="none" stroke-width="2.5" />
            <rect
              x="67"
              y="70"
              width="8"
              height="5"
              rx="2.5"
              fill="var(--ps-ink)"
            />
          </Match>
          <Match when={props.look.extra === 2}>
            <g fill="var(--ps-ink)" stroke="none" opacity=".55">
              <For
                each={[
                  [20, 61],
                  [25, 58],
                  [29, 62],
                  [71, 62],
                  [75, 58],
                  [80, 61],
                ]}
              >
                {(point) => <circle cx={point[0]} cy={point[1]} r="1.1" />}
              </For>
            </g>
          </Match>
          <Match when={props.look.extra === 3}>
            <path
              d="m80 66 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"
              fill="var(--ps-fold)"
              stroke-width="1.4"
            />
          </Match>
        </Switch>
      </svg>
    </span>
  )
}
