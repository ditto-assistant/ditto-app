export interface CompanionHeadShape {
  outer: string
  inner: string
  /** Ears, horns and so on, drawn behind the head in flat views. */
  extras?: string
}

export const COMPANION_HEAD_SHAPES: Record<string, CompanionHeadShape>

export const PIXEL_MOODS: readonly string[]

export function liveMoodForState(state: string): string

export function defaultMotionForMood(mood: string): string

export function computePixelRenderVals(opts: {
  mood: string
  yaw: number
  pitch: number
  size: number
  uid: string
  animPhaseSeconds: number
  tint?: string
  bookImgSrc?: string
}): unknown
