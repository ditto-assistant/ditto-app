import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"

// Paper family agent identities (design: DITTO-1491, mockup PR #3482). Every
// bot is a sheet of paper with a face: one of seven silhouettes, one of five
// tints and a few accessories. The look is derived from the bot's id so it is
// stable everywhere without storage; a persisted look (DITTO-1527) in
// `metadata.avatar` wins when present.

export const PAPER_TINTS = [
  "tide",
  "signal",
  "vermilion",
  "parchment",
  "carbon",
] as const

export type PaperLook = {
  /** 0 sheet · 1 turned corner · 2 bookmark · 3 concertina · 4 scroll · 5 ticket · 6 stack */
  body: number
  tint: number
  /** 0 none · 1 studio frames · 2 round frames · 3 sunshades */
  eyewear: number
  /** 0 none · 1 sprout · 2 cap · 3 beanie · 4 bow · 5 halo · 6 crown */
  headwear: number
  /** 0 none · 1 headphones · 2 freckles · 3 star pin */
  extra: number
}

const BODIES = 7

function hash(id: string): number {
  let value = 2166136261
  for (let i = 0; i < id.length; i++) {
    value ^= id.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

const pick = (value: number, options: readonly number[]) =>
  options[value % options.length]

/** The bot's default look: varied, but mostly plain so a list stays calm. */
export function paperLookFor(id: string): PaperLook {
  const h = hash(id)
  return {
    body: h % BODIES,
    tint: (h >>> 3) % PAPER_TINTS.length,
    eyewear: pick(h >>> 6, [0, 0, 0, 1, 2, 3]),
    headwear: pick(h >>> 9, [0, 0, 0, 0, 1, 2, 3, 4, 5, 6]),
    extra: pick(h >>> 13, [0, 0, 0, 1, 2, 3]),
  }
}

const inRange = (value: unknown, size: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value % size
    : undefined

/** A persisted look, if the metadata carries a valid one. */
export function storedPaperLook(value: unknown): Partial<PaperLook> {
  if (!value || typeof value !== "object") return {}
  const look = value as Record<string, unknown>
  return {
    body: inRange(look.body, BODIES),
    tint: inRange(look.tint, PAPER_TINTS.length),
    eyewear: inRange(look.eyewear, 4),
    headwear: inRange(look.headwear, 7),
    extra: inRange(look.extra, 4),
  }
}

function Body(props: { body: number }) {
  return (
    <Switch fallback={<rect x="13" y="7" width="74" height="86" rx="7" />}>
      <Match when={props.body === 1}>
        <path d="M11 7h58l20 20v64H11Z" />
        <path d="M69 7v20h20" fill="var(--pa-fold)" />
      </Match>
      <Match when={props.body === 2}>
        <path d="M16 6h68v88L50 79 16 94Z" />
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
          fill="var(--pa-fold)"
        />
        <rect
          x="8"
          y="75"
          width="84"
          height="19"
          rx="9.5"
          fill="var(--pa-fold)"
        />
      </Match>
      <Match when={props.body === 5}>
        <path d="M10 9h80v28c-10 0-10 22 0 22v32H10V59c10 0 10-22 0-22Z" />
      </Match>
      <Match when={props.body === 6}>
        <path d="m24 4 69 15-16 76L7 79Z" fill="var(--pa-fold)" />
        <path d="m11 15 67-7 11 77-70 9Z" />
      </Match>
    </Switch>
  )
}

const EYES = [34.5, 65.5]

function Face(props: { look: PaperLook }) {
  return (
    <g>
      <Show when={props.look.eyewear !== 3}>
        <g fill="var(--pa-ink)" stroke="none">
          <For each={EYES}>
            {(x) => (
              <>
                <ellipse cx={x} cy="48" rx="6.4" ry="7.6" />
                <circle cx={x + 2} cy="45" r="2" fill="var(--pa-fill)" />
              </>
            )}
          </For>
        </g>
      </Show>
      <path d="M27 34q6-4 12-1M61 33q6-3 12 1" fill="none" stroke-width="3.4" />
      <path d="M42 63q8 7 16 0" fill="none" stroke-width="3.4" />
    </g>
  )
}

function Accessories(props: { look: PaperLook }) {
  return (
    <>
      <Switch>
        <Match when={props.look.headwear === 1}>
          <path d="M50 24V13m0 5C38 18 37 9 37 7c9 0 13 3 13 11Zm0-2C50 8 56 5 63 5c0 9-7 11-13 11Z" />
        </Match>
        <Match when={props.look.headwear === 2}>
          <path d="M18 24C23 5 42 5 54 9c15 1 22 8 23 17Z" />
          <path
            d="M15 24c22-4 45-3 70 3-17 5-41 2-70-3Z"
            fill="var(--pa-fold)"
          />
        </Match>
        <Match when={props.look.headwear === 3}>
          <path d="M20 23C20 6 36 3 50 6c18-4 30 4 30 17Z" />
          <rect
            x="17"
            y="19"
            width="66"
            height="12"
            rx="5"
            fill="var(--pa-fold)"
          />
          <circle cx="50" cy="5" r="6" />
        </Match>
        <Match when={props.look.headwear === 4}>
          <path d="M68 18 55 8q-9 17 9 20l4-10 12-10q9 17-9 20Z" />
          <circle cx="68" cy="20" r="4" fill="var(--pa-fold)" />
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
        </Match>
      </Switch>
      <Show when={props.look.eyewear > 0}>
        <g fill={props.look.eyewear === 3 ? "var(--pa-ink)" : "none"}>
          <For each={EYES}>
            {(x) =>
              props.look.eyewear === 2 ? (
                <circle cx={x} cy="48" r="13" />
              ) : (
                <rect
                  x={x - 13}
                  y="35"
                  width="26"
                  height="26"
                  rx={props.look.eyewear === 3 ? 5 : 9}
                />
              )
            }
          </For>
          <path d="M47.5 46q2.5-2.5 5 0" fill="none" />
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
            fill="var(--pa-ink)"
          />
          <rect
            x="84"
            y="40"
            width="10"
            height="24"
            rx="5"
            fill="var(--pa-ink)"
          />
        </Match>
        <Match when={props.look.extra === 2}>
          <g fill="var(--pa-ink)" stroke="none" opacity=".5">
            <For
              each={[
                [22, 62],
                [27, 59],
                [73, 59],
                [78, 62],
              ]}
            >
              {(point) => <circle cx={point[0]} cy={point[1]} r="1.4" />}
            </For>
          </g>
        </Match>
        <Match when={props.look.extra === 3}>
          <path
            d="m80 66 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"
            fill="var(--pa-fold)"
            stroke-width="1.6"
          />
        </Match>
      </Switch>
    </>
  )
}

/** The mockup's paper hand (#3482 `Hand`), drawn in the avatar's tint. */
function Hand(props: { x: number; y: number; size: number }) {
  return (
    <svg
      x={props.x}
      y={props.y}
      width={props.size}
      height={(props.size * 52) / 48}
      viewBox="0 0 48 48"
      overflow="visible"
    >
      <g
        transform="rotate(180 24 24)"
        fill="var(--pa-fold)"
        stroke="var(--pa-ink)"
        stroke-width="1.8"
      >
        <path d="M14 28V15a3.5 3.5 0 0 1 7 0V8a3.5 3.5 0 0 1 7 0v7a3.5 3.5 0 0 1 7 0v5a3.5 3.5 0 0 1 7 0v12c0 8-6 13-14 13h-4c-5 0-8-2-12-7l-6-7c-4-5 1-10 5-6Z" />
        <path d="M21 28v5m7-8v7m7-5v5" fill="none" opacity=".4" />
      </g>
    </svg>
  )
}

type OnScreenListener = (isIntersecting: boolean) => void

let sharedOnScreenCtor: typeof IntersectionObserver | undefined
let sharedOnScreenObserver: IntersectionObserver | undefined
const sharedOnScreenListeners = new Map<Element, OnScreenListener>()

function getSharedOnScreenObserver(): IntersectionObserver {
  if (sharedOnScreenObserver && sharedOnScreenCtor === IntersectionObserver) {
    return sharedOnScreenObserver
  }
  sharedOnScreenObserver?.disconnect()
  sharedOnScreenListeners.clear()
  sharedOnScreenCtor = IntersectionObserver
  sharedOnScreenObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry) continue
        if (entry.target) {
          sharedOnScreenListeners.get(entry.target)?.(!!entry.isIntersecting)
        } else {
          for (const notify of sharedOnScreenListeners.values()) {
            notify(!!entry.isIntersecting)
          }
        }
      }
    },
    { threshold: 0.1 }
  )
  return sharedOnScreenObserver
}

/**
 * Whether `element` is on screen, so looping motion can pause when it is
 * not. Shares a single IntersectionObserver across all mounted avatars and
 * stays true where IntersectionObserver is unavailable.
 */
export function createOnScreen(element: () => Element | undefined) {
  const [visible, setVisible] = createSignal(true)
  createEffect(element, (target) => {
    if (!target || typeof IntersectionObserver === "undefined") return
    const observer = getSharedOnScreenObserver()
    sharedOnScreenListeners.set(target, setVisible)
    observer.observe(target)
    return () => {
      sharedOnScreenListeners.delete(target)
      if (typeof observer.unobserve === "function") {
        observer.unobserve(target)
      }
      if (sharedOnScreenListeners.size === 0) {
        observer.disconnect()
        if (sharedOnScreenObserver === observer) {
          sharedOnScreenObserver = undefined
          sharedOnScreenCtor = undefined
        }
      }
    }
  })
  return visible
}

/**
 * The side of a mark centred in a `box`-pixel avatar at about `ratio` of its
 * size, chosen so the gap on each side is a whole pixel. An odd gap puts every
 * edge of the mark on a half pixel, which the browser antialiases into a soft
 * outline at 1x and 3x (DITTO-1901).
 */
export function centeredMarkSize(box: number, ratio: number): number {
  return box - 2 * Math.round((box - box * ratio) / 2)
}

/**
 * The working state: mockup #3482's "Compact action" computer scene. The face
 * shrinks to make room, rocks toward a keyboard and two hands type. Motion
 * pauses while the row is off screen and stops for reduced motion.
 *
 * The rocking runs on a group inside the face's SVG (`data-sway`), never on an
 * HTML box: a transformed, animated HTML box is handed to the compositor as a
 * bitmap and resampled every frame, which is what made working faces look
 * blurry on retina screens. A group inside an SVG is repainted as vector art.
 */
function WorkingPaper(props: { look: PaperLook; size: number }) {
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const visible = createOnScreen(root)
  const face = () => centeredMarkSize(props.size, 0.78)
  return (
    <span
      ref={setRoot}
      class="paper-avatar paper-avatar--working"
      data-tint={PAPER_TINTS[props.look.tint]}
      data-body={props.look.body}
      data-motion={visible() ? "running" : "paused"}
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "font-size": `${props.size}px`,
      }}
      aria-hidden="true"
    >
      <span
        class="paper-avatar__body"
        style={{
          left: `${(props.size - face()) / 2}px`,
          width: `${face()}px`,
          height: `${face()}px`,
        }}
      >
        <PaperSvg look={props.look} size={face()} sway />
      </span>
      <svg
        class="paper-avatar__tools"
        viewBox="0 0 24 24"
        fill="var(--pa-fold)"
        stroke="var(--pa-ink)"
        stroke-width=".85"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="m4 18 15 0 3 5H2Z" fill="var(--pa-fill)" />
        <path d="M6 20h2m3 0h2m3 0h2M7 22h9" />
        <g class="paper-avatar__tap">
          <Hand x={4} y={14} size={6} />
        </g>
        <g class="paper-avatar__tap paper-avatar__tap--other">
          <Hand x={14} y={14} size={6} />
        </g>
      </svg>
    </span>
  )
}

function PaperSvg(props: {
  look: PaperLook
  size: number
  class?: string
  /** Draw the face inside the group the working motion moves. */
  sway?: boolean
}) {
  return (
    <svg
      class={props.class}
      data-tint={props.class ? PAPER_TINTS[props.look.tint] : undefined}
      data-body={props.class ? props.look.body : undefined}
      viewBox="-4 -4 108 108"
      width={props.size}
      height={props.size}
      fill="var(--pa-fill)"
      stroke="var(--pa-ink)"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <g data-sway={props.sway ? "" : undefined}>
        <Body body={props.look.body} />
        <Face look={props.look} />
        <Accessories look={props.look} />
      </g>
    </svg>
  )
}

/**
 * A Paper family face for one bot, drawn as a single inline SVG. `working`
 * swaps in the animated working state; an idle face is static.
 */
export default function PaperAvatar(props: {
  id: string
  size: number
  look?: Partial<PaperLook>
  working?: boolean
}) {
  const look = (): PaperLook => {
    const base = paperLookFor(props.id)
    const stored = props.look ?? {}
    return {
      body: stored.body ?? base.body,
      tint: stored.tint ?? base.tint,
      eyewear: stored.eyewear ?? base.eyewear,
      headwear: stored.headwear ?? base.headwear,
      extra: stored.extra ?? base.extra,
    }
  }
  return (
    <Show
      when={props.working}
      fallback={
        <PaperSvg class="paper-avatar" look={look()} size={props.size} />
      }
    >
      <WorkingPaper look={look()} size={props.size} />
    </Show>
  )
}
