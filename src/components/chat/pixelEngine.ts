import type { ChatEmoteMood, ChatEmoteMotion } from "@/lib/chatEmote"
import type { PixelShape } from "@/components/shell/PixelAvatar"
import {
  computePixelRenderVals as computeRawPixelRenderVals,
  COMPANION_HEAD_SHAPES as RAW_HEAD_SHAPES,
  liveMoodForState as rawLiveMoodForState,
} from "../../../desktop/runtime/src/live/client/pixel-engine.js"

export interface PixelFxPart {
  d: string
  cls: string
  fill: string
  edge: string
  sw: number
  tf: string
  delay: string
}

export interface PixelBit {
  tf: string
  un: string
  cls: string
  dur: string
  delay: string
  o: number
  s: number
  fill: string
}

export interface PixelMathBit {
  t: string
  x: number
  y: number
  fs: number
  fill: string
  o: number
  rot: number
  dx: string | number
  dy: string | number
  dur: number
  delay: string
  src: string
  iw: number
  ih: number
  ix: string
  iy: string
}

export interface PixelMathLine {
  d: string
  fill: string
  o: number
  dash: string
  dx: number
  dy: number
  dur: number
  delay: number
}

export interface PixelFacePaths {
  label: string
  brows: string
  browAnim: string
  eyesFill: string
  eyesShut: string
  pupils: string
  pupilAnim: string
  eyesStroke: string
  bags: string
  mouthStroke: string
  mouthFill: string
  cheeks: string
  goldStroke: string
  bookImg: string
}

export interface PixelRenderVals {
  uid: string
  animDelay: string
  fxDelay: string
  tint: string
  mouth: string
  fillId: string
  rimId: string
  w: number
  h: number
  label: string
  eyeCls: string
  shutCls: string
  browWidth: number
  browOpacity: number
  cloudDisp: "inline" | "none"
  bookOn: boolean
  bookHands: string
  bookShine: string
  gridFront: string
  gridBack: string
  f: PixelFacePaths
  fxFace: PixelFxPart[]
  fxFloat: PixelFxPart[]
  bits: PixelBit[]
  mathBits: PixelMathBit[]
  mathLines: PixelMathLine[]
}

export const COMPANION_HEAD_SHAPES = RAW_HEAD_SHAPES as Record<
  PixelShape,
  { outer: string; inner: string }
>

export function liveMoodForState(state: string): ChatEmoteMood {
  return rawLiveMoodForState(state) as ChatEmoteMood
}

export function computePixelRenderVals(opts: {
  mood: ChatEmoteMood
  yaw: number
  pitch: number
  size: number
  uid: string
  animPhaseSeconds: number
  tint?: string
  bookImgSrc?: string
}): PixelRenderVals {
  return computeRawPixelRenderVals(opts) as PixelRenderVals
}

export type { ChatEmoteMood, ChatEmoteMotion }
