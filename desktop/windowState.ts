export interface PersistedWindowState {
  height: number
  width: number
  x?: number
  y?: number
}

export const DEFAULT_WINDOW_STATE: PersistedWindowState = {
  height: 860,
  width: 1280,
}

const MIN_WINDOW_STATE = {
  height: 640,
  width: 900,
} as const

interface WindowPersistenceState {
  isDestroyed: boolean
  isFullScreen: boolean
  isMinimized: boolean
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function normalizePersistedWindowState(
  value: unknown
): PersistedWindowState | null {
  if (!value || typeof value !== "object") return null

  const state = value as Partial<PersistedWindowState>
  if (
    !isFiniteNumber(state.width) ||
    !isFiniteNumber(state.height) ||
    state.width < MIN_WINDOW_STATE.width ||
    state.height < MIN_WINDOW_STATE.height
  ) {
    return null
  }

  return {
    height: state.height,
    width: state.width,
    x: isFiniteNumber(state.x) ? state.x : undefined,
    y: isFiniteNumber(state.y) ? state.y : undefined,
  }
}

export function readPersistedWindowState(
  raw: string
): PersistedWindowState | null {
  try {
    return normalizePersistedWindowState(JSON.parse(raw))
  } catch {
    return null
  }
}

export function shouldPersistWindowState({
  isDestroyed,
  isFullScreen,
  isMinimized,
}: WindowPersistenceState): boolean {
  return !isDestroyed && !isMinimized && !isFullScreen
}
