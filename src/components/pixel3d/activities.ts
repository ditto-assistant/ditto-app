import * as THREE from "three"
import { type Frame, hold, paw, reach, wave } from "./frames"
import {
  browsing,
  coding,
  drafting,
  emailing,
  picturing,
  reading,
  texting,
  webSearch,
} from "./devices"
import {
  askSign,
  blocks,
  doneSign,
  dozing,
  handover,
  stuckSign,
  thought,
} from "./scenes"
import type { SceneMaker } from "./stage"

/**
 * What Pixel does while Ditto works.
 *
 * - Working loops are slow and stay inside Pixel's own space.
 * - Only "needs you" activities are allowed to catch the eye.
 * - One-shots play once and then hold still.
 *
 * `at(t)` is a pure function of time, so any moment can be drawn on its own.
 */
type ActivityKind = "working" | "needs" | "other"

export type Activity = {
  id: string
  kind: ActivityKind
  /** Set for one-shots: seconds until Pixel is still again. */
  once?: number
  mood: string | ((t: number) => string)
  at: (t: number) => Partial<Frame>
  /** Something to do in real 3D, which looks after its own movement. */
  scene?: SceneMaker
  /** The moment to show when motion is turned off. */
  still?: number
}

const { smoothstep, lerp } = THREE.MathUtils
/** Which expression to wear when, over a repeating stretch of time. */
const faces =
  (loop: number, ...beats: [from: number, mood: string][]) =>
  (t: number) => {
    const p = t % loop
    return beats.reduce(
      (mood, [from, next]) => (p >= from ? next : mood),
      beats[0][1]
    )
  }
const ACTIVITIES: Activity[] = [
  // ── Working ────────────────────────────────────────────────────────────
  {
    id: "thinking",
    kind: "working",
    // Mulls it over, doubts it, then gets somewhere.
    mood: faces(
      9,
      [0, "thinking"],
      [4, "sideeye"],
      [6.6, "admire"],
      [8, "smirk"]
    ),
    scene: thought,
    still: 2,
    at: () => ({}),
  },
  {
    id: "web",
    kind: "working",
    // Reads down the results, then spots something.
    mood: faces(6, [0, "smirk"], [2.4, "peek"], [4.2, "happy"], [5.6, "smirk"]),
    scene: webSearch,
    still: 1.2,
    at: () => ({}),
  },
  {
    id: "reading",
    kind: "working",
    mood: faces(6.5, [0, "content"], [3.9, "admire"], [5.2, "smirk"]),
    scene: reading,
    still: 1,
    at: () => ({}),
  },
  {
    id: "writing",
    kind: "working",
    mood: faces(
      4.6,
      [0, "content"],
      [3.05, "peek"],
      [3.7, "happy"],
      [4.3, "content"]
    ),
    scene: drafting,
    still: 3,
    at: () => ({}),
  },
  {
    id: "code",
    kind: "working",
    mood: faces(6, [0.3, "peek"], [1.6, "smirk"]),
    scene: coding,
    still: 2.4,
    at: () => ({}),
  },
  {
    id: "image",
    kind: "working",
    mood: faces(
      4.6,
      [0, "smirk"],
      [3.05, "admire"],
      [3.7, "proud"],
      [4.3, "smirk"]
    ),
    scene: picturing,
    still: 3,
    at: () => ({}),
  },
  {
    id: "email",
    kind: "working",
    mood: faces(
      4.6,
      [0, "content"],
      [3.05, "wink"],
      [3.7, "happy"],
      [4.3, "content"]
    ),
    scene: emailing,
    still: 3,
    at: () => ({}),
  },
  {
    id: "message",
    kind: "working",
    mood: faces(
      4.6,
      [0, "content"],
      [3.05, "wink"],
      [3.7, "happy"],
      [4.3, "content"]
    ),
    scene: texting,
    still: 3,
    at: () => ({}),
  },
  {
    id: "computer",
    kind: "working",
    mood: faces(6, [0.3, "peek"], [1.6, "content"]),
    scene: browsing,
    still: 2.4,
    at: () => ({}),
  },
  {
    id: "workflow",
    kind: "working",
    // Stacks the steps, panics as the tower wobbles, and it holds.
    mood: faces(10.4, [0, "smirk"], [5.2, "nervous"], [6.3, "proud"]),
    scene: blocks,
    still: 5.8,
    at: () => ({}),
  },
  {
    id: "handoff",
    kind: "working",
    mood: faces(5, [0, "warm"], [2.2, "peek"], [3.4, "wink"], [4.6, "warm"]),
    scene: handover,
    still: 2.1,
    at: () => ({}),
  },
  {
    id: "long",
    kind: "working",
    // Trudges along, stops to wipe its brow, carries on.
    mood: faces(
      9,
      [0, "content"],
      [4.4, "oops"],
      [6.6, "cozy"],
      [8.2, "content"]
    ),
    still: 5.4,
    at: (t) => {
      const p = t % 9
      const wipe = hold(p, 4.3, 4.8, 6.3, 6.9)
      const walk = 1 - hold(p, 4, 4.4, 7.4, 8)
      const s = wave(t, 1.8) * walk
      return {
        fl: 6 * Math.max(0, s),
        fr: 6 * Math.max(0, -s),
        lean: 2.2 * s - 3 * wipe,
        lf: 0.12 - 0.26 * s,
        rf: 0.12 + 0.26 * s,
        jump: 1.2 * Math.abs(s),
        squash: 0.03 * wipe,
        rh: {
          ...reach(
            lerp(44, 18, smoothstep(p, 4.9, 6)),
            70,
            14,
            [0.6, 0.7, 0],
            wipe
          ),
          from: 50,
          root: 62,
        },
      }
    },
  },
  // ── Needs you ──────────────────────────────────────────────────────────
  {
    id: "approval",
    kind: "needs",
    // Hopeful, with big eyes.
    mood: faces(
      7,
      [0, "warm"],
      [1, "pleading"],
      [5, "peek"],
      [6.4, "pleading"]
    ),
    still: 2,
    at: (t) => {
      const up = smoothstep(t, 0.1, 0.55)
      // A small wave now and then, in case it was missed.
      const again = hold(t % 7, 5, 5.2, 6, 6.3)
      return {
        rh: reach(
          80 + 7 * again * wave(t, 0.5),
          73,
          17 + 3 * again * wave(t, 0.5, 0.12),
          [-0.15, 1, 0],
          up
        ),
        lean: -4 * up,
        nod: 3 * up,
        squash: -0.03 * up - 0.02 * again,
      }
    },
  },
  {
    id: "question",
    kind: "needs",
    mood: faces(7, [0, "curious"], [3.6, "bashful"], [5.6, "curious"]),
    scene: askSign,
    still: 3,
    at: () => ({}),
  },
  {
    id: "failed",
    kind: "needs",
    once: 4.4,
    mood: (t) => (t < 0.8 ? "shocked" : t < 2.4 ? "crying" : "sad"),
    scene: stuckSign,
    still: 1.4,
    at: () => ({}),
  },
  // ── Everything else ────────────────────────────────────────────────────
  {
    id: "received",
    kind: "other",
    once: 1.7,
    mood: (t) => (t < 0.15 ? "admire" : t < 1.5 ? "peek" : "happy"),
    at: (t) => {
      // A quick salute.
      const up = hold(t, 0.1, 0.4, 1, 1.4)
      return {
        nod: 9 * hold(t, 0.35, 0.5, 0.55, 0.85),
        lean: 3 * up,
        squash: -0.04 * up,
        rh: {
          ...reach(40, 71, 14, [0.7, 0.7, 0], up),
          from: 46,
          root: 78,
        },
      }
    },
  },
  {
    id: "listening",
    kind: "other",
    // Chin in both hands, with small nods.
    mood: faces(8, [0, "admire"], [2.4, "happy"], [5, "warm"], [6.8, "happy"]),
    still: 2,
    at: (t) => {
      const go = smoothstep(t, 0, 0.5)
      const p = t % 4
      return {
        lean: 6 * go,
        nod:
          4 * go +
          5 * hold(p, 2.3, 2.5, 2.6, 2.9) +
          4 * hold(p, 3, 3.2, 3.3, 3.6),
        turn: -8 * go + 3 * wave(t, 6),
        lh: paw(38, 31, go),
        rh: paw(38, 31, go),
      }
    },
  },
  {
    id: "talking",
    kind: "other",
    // Four mouth shapes in an uneven rhythm, with a pause for breath.
    mood: (t) => {
      const p = t % 4.4
      if (p > 3.7) return "happy"
      return ["chatty", "warm", "peek", "happy", "warm", "chatty", "happy"][
        Math.floor(p * 6.5 + 0.8 * Math.sin(p * 5)) % 7
      ]
    },
    at: (t) => {
      const p = t % 4.4
      const l = hold(p, 0.3, 0.7, 1.4, 1.9)
      const r = hold(p, 1.7, 2.1, 3, 3.6)
      return {
        squash: 0.02 * Math.sin(t * 9),
        nod: 2 * wave(t, 1.9),
        lean: 2.5 * (r - l),
        turn: 6 * (r - l),
        la: lerp(-55, 38 + 9 * wave(t, 0.8), l),
        lf: 0.12 + 0.2 * l,
        ra: lerp(-55, 38 + 9 * wave(t, 0.8), r),
        rf: 0.12 + 0.2 * r,
      }
    },
  },
  {
    id: "done",
    kind: "other",
    once: 3.8,
    mood: (t) => (t < 0.15 ? "peek" : t < 1.7 ? "celebrate" : "proud"),
    scene: doneSign,
    still: 2.6,
    at: () => ({}),
  },
  {
    id: "idle",
    kind: "other",
    mood: faces(
      14,
      [0, "happy"],
      [6, "smirk"],
      [8.4, "happy"],
      [11.5, "cozy"],
      [13, "happy"]
    ),
    at: (t) => ({
      turn: 15 * hold(t % 14, 6, 6.6, 7.8, 8.4),
      lean: 2 * hold(t % 14, 11.4, 11.9, 12.6, 13.1),
      squash: 0.012 * wave(t, 4),
    }),
  },
  {
    id: "offline",
    kind: "other",
    mood: "sleepy",
    scene: dozing,
    still: 3.45,
    at: () => ({}),
  },
]

export const activityById = (id: string) =>
  ACTIVITIES.find((a) => a.id === id) ?? ACTIVITIES[0]

/** Loops ease down to 60% speed once they have been going for ten seconds. */
export const calmClock = (t: number) => (t < 10 ? t : 10 + (t - 10) * 0.6)
