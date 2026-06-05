import { createMemo, For, Index, type JSX, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface LiveThinkingTimelineProps {
  /** Sequential tool-call depth of the current thinking chain (see LiveModeContext). */
  depth: number
  /** Name of the tool Ditto is currently running, if any. */
  toolName?: string
}

interface Era {
  key: string
  label: string
  /** Short caption describing what's happening in the scene. */
  caption: string
  /** Tailwind gradient classes for the sky backdrop. */
  sky: string
  scene: () => JSX.Element
}

// Era progression mapped to thinking depth (issue #1528). Cool ocean blues
// deepen into volcanic ambers, then cool ice-age whites, warm human sunsets,
// and finally a modern teal/green skyline as Ditto reasons through more tools.
const ERAS: Era[] = [
  {
    key: "primordial",
    label: "Primordial",
    caption: "Life stirs in the deep",
    sky: "from-indigo-950 via-cyan-900 to-teal-800",
    scene: PrimordialScene,
  },
  {
    key: "dinosaurs",
    label: "Age of Dinosaurs",
    caption: "Ferns and fire",
    sky: "from-rose-950 via-orange-900 to-amber-700",
    scene: DinosaurScene,
  },
  {
    key: "ice-age",
    label: "Ice Age",
    caption: "Mammoths cross the glaciers",
    sky: "from-slate-800 via-sky-700 to-cyan-200",
    scene: IceAgeScene,
  },
  {
    key: "early-humans",
    label: "Early Humans",
    caption: "Gathered around the fire",
    sky: "from-amber-900 via-orange-700 to-yellow-400",
    scene: EarlyHumanScene,
  },
  {
    key: "modern",
    label: "Modern Era",
    caption: "Ditto arrives",
    sky: "from-teal-950 via-emerald-800 to-green-500",
    scene: ModernScene,
  },
]

/** Map raw tool-call depth (0,1,2,...) to an era index. */
export function depthToEraIndex(depth: number): number {
  if (depth <= 1) return 0
  if (depth >= ERAS.length + 1) return ERAS.length - 1
  return depth - 1
}

export default function LiveThinkingTimeline(props: LiveThinkingTimelineProps) {
  const eraIndex = createMemo(() => depthToEraIndex(props.depth))
  const era = createMemo(() => ERAS[eraIndex()])

  return (
    <div
      role="img"
      aria-label={`Ditto is thinking — ${era().label}. ${
        props.toolName ? `Using ${props.toolName}.` : ""
      }`}
      class="relative w-full max-w-2xl mx-auto aspect-[16/7] rounded-2xl overflow-hidden ring-1 ring-border/40 shadow-xl select-none"
    >
      {/* Stacked era scenes — only the active era is visible, cross-fading. */}
      <Index each={ERAS}>
        {(item, i) => (
          <div
            class={cn(
              "absolute inset-0 transition-opacity duration-1000 ease-in-out bg-linear-to-b",
              item().sky,
              i === eraIndex() ? "opacity-100" : "opacity-0"
            )}
            aria-hidden="true"
          >
            <Show when={i === eraIndex()}>{item().scene()}</Show>
          </div>
        )}
      </Index>

      {/* Foreground overlay: era label, tool name, progress. */}
      <div class="absolute inset-0 flex flex-col justify-between p-4 text-white">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium uppercase tracking-[0.2em] text-white/80 drop-shadow">
            {era().label}
          </span>
          <span class="text-[10px] text-white/60 italic drop-shadow">
            {era().caption}
          </span>
        </div>

        <div class="flex flex-col items-center gap-3">
          <Show when={props.toolName}>
            <div class="px-3 py-1.5 rounded-full bg-black/30 backdrop-blur-sm ring-1 ring-white/20">
              <span class="text-sm font-semibold tracking-wide animate-pulse">
                {formatToolName(props.toolName!)}
              </span>
            </div>
          </Show>

          {/* Era progress dots. */}
          <div class="flex items-center gap-1.5">
            <For each={ERAS}>
              {(_, i) => (
                <div
                  class={cn(
                    "h-1.5 rounded-full transition-all duration-500",
                    i() <= eraIndex() ? "w-5 bg-white" : "w-1.5 bg-white/30"
                  )}
                />
              )}
            </For>
          </div>
        </div>
      </div>

      {/* Screen-reader live status for era / tool transitions. */}
      <p class="sr-only" aria-live="polite">
        Ditto is thinking. {era().label}.
        {props.toolName ? ` Running ${formatToolName(props.toolName)}.` : ""}
      </p>
    </div>
  )
}

function formatToolName(name: string): string {
  return name
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
}

/* ----------------------------- Era scenes ----------------------------- */
/* Lightweight stylized silhouettes — gradient skies + SVG shapes with        */
/* subtle ambient motion. All animation respects prefers-reduced-motion via   */
/* the .live-era-* classes defined in src/styles/animations.css.              */

function PrimordialScene() {
  return (
    <svg
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 w-full h-full"
    >
      <rect x="0" y="0" width="320" height="140" fill="url(#prim-water)" />
      <defs>
        <linearGradient id="prim-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0e7490" stop-opacity="0.0" />
          <stop offset="100%" stop-color="#042f2e" stop-opacity="0.5" />
        </linearGradient>
      </defs>
      {/* Jellyfish */}
      <g class="live-era-float" fill="#a5f3fc" opacity="0.65">
        <ellipse cx="80" cy="55" rx="14" ry="10" />
        <path
          d="M66 56 Q70 80 68 92 M74 58 Q76 82 78 94 M86 58 Q88 82 86 94 M94 56 Q98 80 96 90"
          stroke="#a5f3fc"
          stroke-width="1.5"
          fill="none"
        />
      </g>
      <g class="live-era-float-delayed" fill="#67e8f9" opacity="0.55">
        <ellipse cx="220" cy="40" rx="10" ry="7" />
        <path
          d="M210 41 Q213 60 211 70 M218 42 Q220 62 222 72 M228 41 Q231 60 229 68"
          stroke="#67e8f9"
          stroke-width="1.2"
          fill="none"
        />
      </g>
      {/* Seabed */}
      <path
        d="M0 140 L0 120 Q60 108 120 122 T260 118 T320 126 L320 140 Z"
        fill="#134e4a"
        opacity="0.8"
      />
      {/* Bubbles */}
      <g class="live-era-rise" fill="#cffafe" opacity="0.5">
        <circle cx="140" cy="120" r="2" />
        <circle cx="180" cy="125" r="1.5" />
        <circle cx="160" cy="115" r="1" />
      </g>
    </svg>
  )
}

function DinosaurScene() {
  return (
    <svg
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 w-full h-full"
    >
      {/* Volcano */}
      <path d="M40 140 L90 60 L140 140 Z" fill="#7c2d12" />
      <path
        d="M78 72 Q90 50 102 72 Q96 64 90 66 Q84 64 78 72 Z"
        fill="#f97316"
        class="live-era-glow"
      />
      {/* Hills */}
      <path
        d="M0 140 L0 110 Q80 95 160 112 T320 104 L320 140 Z"
        fill="#431407"
        opacity="0.85"
      />
      {/* Pterodactyls */}
      <g class="live-era-drift" fill="#1c1917">
        <path d="M210 45 Q220 38 230 45 Q220 43 210 45 Z" />
        <path d="M250 35 Q258 30 266 35 Q258 33 250 35 Z" />
      </g>
      {/* Fern fronds */}
      <g
        class="live-era-sway"
        stroke="#166534"
        stroke-width="2"
        fill="none"
        opacity="0.7"
      >
        <path d="M30 140 Q26 120 34 105 M30 140 Q40 124 46 112" />
        <path d="M290 140 Q286 122 294 108 M290 140 Q300 126 306 114" />
      </g>
    </svg>
  )
}

function IceAgeScene() {
  return (
    <svg
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 w-full h-full"
    >
      {/* Glaciers */}
      <path
        d="M0 140 L0 90 L70 50 L140 90 L210 55 L280 95 L320 70 L320 140 Z"
        fill="#e0f2fe"
        opacity="0.9"
      />
      <path
        d="M0 140 L0 110 Q90 100 180 116 T320 110 L320 140 Z"
        fill="#bae6fd"
        opacity="0.8"
      />
      {/* Mammoth */}
      <g fill="#3f3f46">
        <path d="M120 122 Q118 106 132 104 Q138 96 152 100 Q168 98 172 110 L176 122 L168 122 L166 114 L150 116 L148 122 L140 122 L138 114 L128 116 L126 122 Z" />
        <path
          d="M132 104 Q128 96 122 100"
          stroke="#3f3f46"
          stroke-width="2"
          fill="none"
        />
        <path
          d="M122 108 Q116 114 120 120"
          stroke="#fde68a"
          stroke-width="1.5"
          fill="none"
        />
      </g>
      {/* Falling snow */}
      <g class="live-era-snow" fill="#ffffff">
        <circle cx="40" cy="20" r="1.6" />
        <circle cx="110" cy="35" r="1.3" />
        <circle cx="190" cy="18" r="1.6" />
        <circle cx="250" cy="40" r="1.3" />
        <circle cx="300" cy="25" r="1.5" />
      </g>
    </svg>
  )
}

function EarlyHumanScene() {
  return (
    <svg
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 w-full h-full"
    >
      {/* Setting sun */}
      <circle cx="160" cy="60" r="26" fill="#fde68a" opacity="0.7" />
      {/* Rolling hills */}
      <path
        d="M0 140 L0 112 Q80 96 160 110 T320 104 L320 140 Z"
        fill="#78350f"
        opacity="0.9"
      />
      {/* Tents */}
      <g fill="#451a03">
        <path d="M60 124 L74 100 L88 124 Z" />
        <path d="M232 124 L246 102 L260 124 Z" />
      </g>
      {/* Campfire */}
      <g class="live-era-flicker">
        <path d="M156 124 Q152 112 160 104 Q168 112 164 124 Z" fill="#f97316" />
        <path d="M158 124 Q156 116 160 110 Q164 116 162 124 Z" fill="#fbbf24" />
      </g>
      {/* Figures around fire */}
      <g fill="#1c1917">
        <circle cx="140" cy="116" r="3" />
        <rect x="138" y="118" width="4" height="8" rx="2" />
        <circle cx="182" cy="116" r="3" />
        <rect x="180" y="118" width="4" height="8" rx="2" />
      </g>
    </svg>
  )
}

function ModernScene() {
  return (
    <svg
      viewBox="0 0 320 140"
      preserveAspectRatio="xMidYMid slice"
      class="absolute inset-0 w-full h-full"
    >
      {/* Stars */}
      <g class="live-era-twinkle" fill="#ecfeff">
        <circle cx="40" cy="24" r="1.4" />
        <circle cx="120" cy="16" r="1.1" />
        <circle cx="210" cy="28" r="1.4" />
        <circle cx="280" cy="18" r="1.1" />
      </g>
      {/* City skyline */}
      <g fill="#022c22">
        <rect x="20" y="86" width="22" height="54" />
        <rect x="48" y="70" width="18" height="70" />
        <rect x="72" y="96" width="24" height="44" />
        <rect x="220" y="78" width="20" height="62" />
        <rect x="246" y="92" width="26" height="48" />
        <rect x="278" y="66" width="18" height="74" />
      </g>
      {/* Lit windows */}
      <g fill="#fde68a" opacity="0.85" class="live-era-twinkle">
        <rect x="53" y="78" width="3" height="3" />
        <rect x="59" y="86" width="3" height="3" />
        <rect x="283" y="74" width="3" height="3" />
        <rect x="289" y="84" width="3" height="3" />
      </g>
      {/* Ditto sparkle emerging center */}
      <g class="live-era-glow" transform="translate(160 90)">
        <path
          d="M0 -16 L4 -4 L16 0 L4 4 L0 16 L-4 4 L-16 0 L-4 -4 Z"
          fill="#5eead4"
        />
      </g>
    </svg>
  )
}
