export function centeredCircularScrollLeft(
  cycleStart: number,
  stride: number,
  activeIndex: number
): number {
  const start = Number.isFinite(cycleStart) ? cycleStart : 0
  if (
    !Number.isFinite(stride) ||
    stride <= 0 ||
    !Number.isInteger(activeIndex) ||
    activeIndex < 0
  ) {
    return start
  }

  return start + stride * activeIndex
}

export function wrapCircularScrollLeft(
  scrollLeft: number,
  cycleStart: number,
  cycleWidth: number
): number | null {
  if (!Number.isFinite(cycleWidth) || cycleWidth <= 0) return null

  const relative = scrollLeft - cycleStart
  if (relative >= 0 && relative < cycleWidth) return null

  return cycleStart + (((relative % cycleWidth) + cycleWidth) % cycleWidth)
}

export function nearestCircularSnapOffset(
  scrollLeft: number,
  cycleStart: number,
  stride: number
): number | null {
  if (
    !Number.isFinite(scrollLeft) ||
    !Number.isFinite(cycleStart) ||
    !Number.isFinite(stride) ||
    stride <= 0
  ) {
    return null
  }

  const relative = scrollLeft - cycleStart
  const phase = ((relative % stride) + stride) % stride
  if (phase === 0) return 0
  return phase <= stride / 2 ? -phase : stride - phase
}

export function nonOvershootingSettleProgress(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress))
  if (clamped === 0 || clamped === 1) return clamped

  const damping = 8
  const value = 1 - (1 + damping * clamped) * Math.exp(-damping * clamped)
  const settledValue = 1 - (1 + damping) * Math.exp(-damping)
  return value / settledValue
}

export type CircularLoopLayer = "front" | "rear" | "hidden"

export interface CircularLoopPosition {
  layer: CircularLoopLayer
  x: number
  y: number
  z: number
  rotationY: number
  scale: number
  opacity: number
  blur: number
  stackOrder: number
}

export interface CircularLoopItem {
  key: string
  distance: number
}

export interface SmoothCircularOrbitPosition {
  xPercent: number
  xPixels: number
  y: number
  z: number
  rotationY: number
  scale: number
  opacity: number
  labelOpacity: number
  labelShift: number
  labelScale: number
  stackOrder: number
}

export interface CarouselMotionState {
  position: number
  velocity: number
}

const CAROUSEL_RELEASE_PROJECTION_MS = 240
const CAROUSEL_SPRING_FREQUENCY = 18

export function projectedCarouselTarget(
  position: number,
  velocityPerMillisecond: number
): number {
  const safePosition = Number.isFinite(position) ? position : 0
  const safeVelocity = Number.isFinite(velocityPerMillisecond)
    ? velocityPerMillisecond
    : 0

  return Math.round(
    safePosition + safeVelocity * CAROUSEL_RELEASE_PROJECTION_MS
  )
}

export function advanceCriticallyDampedCarousel(
  position: number,
  velocityPerSecond: number,
  target: number,
  elapsedMilliseconds: number
): CarouselMotionState {
  const safePosition = Number.isFinite(position) ? position : target
  const safeVelocity = Number.isFinite(velocityPerSecond)
    ? velocityPerSecond
    : 0
  const safeTarget = Number.isFinite(target) ? target : safePosition
  const elapsedSeconds = Math.max(0, Math.min(0.05, elapsedMilliseconds / 1000))
  const displacement = safePosition - safeTarget
  const coefficient = safeVelocity + CAROUSEL_SPRING_FREQUENCY * displacement
  const decay = Math.exp(-CAROUSEL_SPRING_FREQUENCY * elapsedSeconds)

  return {
    position:
      safeTarget + (displacement + coefficient * elapsedSeconds) * decay,
    velocity:
      (safeVelocity -
        CAROUSEL_SPRING_FREQUENCY * coefficient * elapsedSeconds) *
      decay,
  }
}

const CIRCULAR_ORBIT_X_PERCENT = [0, 110, 53, 0, -53, -110] as const

function periodicMonotoneCubic(
  values: readonly number[],
  position: number
): number {
  const count = values.length
  const wrapped = ((position % count) + count) % count
  const index = Math.floor(wrapped)
  const progress = wrapped - index
  const value = (offset: number): number =>
    values[(((index + offset) % count) + count) % count]
  const previousDelta = value(0) - value(-1)
  const delta = value(1) - value(0)
  const nextDelta = value(2) - value(1)
  const monotoneSlope = (before: number, after: number): number =>
    before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  const startSlope = monotoneSlope(previousDelta, delta)
  const endSlope = monotoneSlope(delta, nextDelta)
  const squared = progress * progress
  const cubed = squared * progress

  return (
    (2 * cubed - 3 * squared + 1) * value(0) +
    (cubed - 2 * squared + progress) * startSlope +
    (-2 * cubed + 3 * squared) * value(1) +
    (cubed - squared) * endSlope
  )
}

function smoothstep(progress: number): number {
  const clamped = Math.max(0, Math.min(1, progress))
  return clamped * clamped * (3 - 2 * clamped)
}

export function smoothCircularOrbitPosition(
  distanceFromCenter: number
): SmoothCircularOrbitPosition {
  const finiteDistance = Number.isFinite(distanceFromCenter)
    ? distanceFromCenter
    : 0
  const count = 6
  const half = count / 2
  const distance = ((((finiteDistance + half) % count) + count) % count) - half
  const absoluteDistance = Math.abs(distance)
  const depth = smoothstep((absoluteDistance - 1) / 1.5)
  const opacityDepth = smoothstep((absoluteDistance - 1) / 1.1)
  const labelDepth = smoothstep((absoluteDistance - 1) / 0.55)

  return {
    xPercent: periodicMonotoneCubic(CIRCULAR_ORBIT_X_PERCENT, finiteDistance),
    xPixels: 0,
    y: 26 * depth,
    z: depth === 0 ? 0 : -300 * depth,
    rotationY: 0,
    scale: 1 - 0.32 * depth,
    opacity: 1 - opacityDepth,
    labelOpacity: 1 - labelDepth,
    labelShift: 10 * labelDepth,
    labelScale: 1 - 0.12 * labelDepth,
    stackOrder: Math.round(1000 - 300 * depth),
  }
}

export function assignCircularLoopLayers(
  items: readonly CircularLoopItem[],
  frontCount = 3,
  rearCount = 2
): CircularLoopLayer[] {
  const closestByKey = new Map<
    string,
    { index: number; absoluteDistance: number }
  >()

  items.forEach((item, index) => {
    const absoluteDistance = Number.isFinite(item.distance)
      ? Math.abs(item.distance)
      : Number.POSITIVE_INFINITY
    const current = closestByKey.get(item.key)
    if (!current || absoluteDistance < current.absoluteDistance) {
      closestByKey.set(item.key, { index, absoluteDistance })
    }
  })

  const representatives = [...closestByKey.values()].sort(
    (left, right) =>
      left.absoluteDistance - right.absoluteDistance || left.index - right.index
  )
  const frontIndexes = new Set(
    representatives.slice(0, frontCount).map((item) => item.index)
  )
  const rearIndexes = new Set(
    representatives
      .slice(frontCount, frontCount + rearCount)
      .map((item) => item.index)
  )

  return items.map((_, index) =>
    frontIndexes.has(index)
      ? "front"
      : rearIndexes.has(index)
        ? "rear"
        : "hidden"
  )
}

export function circularLoopPosition(
  distanceFromCenter: number,
  layer: CircularLoopLayer,
  stride = 0
): CircularLoopPosition {
  const distance = Number.isFinite(distanceFromCenter) ? distanceFromCenter : 0
  const absoluteDistance = Math.abs(distance)
  const orbitStride = Number.isFinite(stride) ? Math.max(0, stride) : 0

  if (layer === "hidden") {
    return {
      layer: "hidden",
      x: 0,
      y: 24,
      z: -260,
      rotationY: 0,
      scale: 0.54,
      opacity: 0,
      blur: 0.8,
      stackOrder: 0,
    }
  }

  const direction = Math.sign(distance) || 1
  const frontEdge = 1
  const rearDepth = 2

  if (absoluteDistance <= frontEdge) {
    return {
      layer,
      x: 0,
      y: 0,
      z: 0,
      rotationY: 0,
      scale: 1,
      opacity: 1,
      blur: 0,
      stackOrder: layer === "front" ? 30 - Math.round(absoluteDistance * 4) : 4,
    }
  }

  const progress = Math.min(
    1,
    Math.max(0, (absoluteDistance - frontEdge) / rearDepth)
  )
  const depthProgress = progress * progress * (3 - 2 * progress)
  const orbitFactor = 4 * progress ** 3 - 7 * progress ** 2 + 2 * progress + 1
  const orbitX = direction * orbitFactor * orbitStride
  const x = orbitX - distance * orbitStride
  const fadeProgress = Math.min(
    1,
    Math.max(0, (absoluteDistance - 1.35) / 1.65)
  )
  const fadeCurve = fadeProgress * fadeProgress * (3 - 2 * fadeProgress)
  const rotationCurve =
    depthProgress > 0 && depthProgress < 1
      ? Math.sin(Math.PI * depthProgress)
      : 0

  return {
    layer,
    x,
    y: -32 * depthProgress,
    z: -300 * depthProgress,
    rotationY: rotationCurve === 0 ? 0 : direction * -24 * rotationCurve,
    scale: 1 - 0.5 * depthProgress,
    opacity: layer === "front" ? 1 : 1 - 0.88 * fadeCurve,
    blur: 0.55 * depthProgress,
    stackOrder: layer === "front" ? 30 - Math.round(absoluteDistance * 4) : 4,
  }
}
