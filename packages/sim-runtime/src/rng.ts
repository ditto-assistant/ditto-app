/**
 * Seeded randomness. The same seed always gives the same sequence, so a
 * simulator page renders the same ids, avatars and shuffles on every run.
 */

export interface SimRng {
  /** The seed this generator started from. */
  readonly seed: string
  /** Next float in `[0, 1)`, like `Math.random()`. */
  next(): number
  /** Integer in `[min, max]`, both inclusive. */
  int(min: number, max: number): number
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T
  /** An RFC 4122 version-4 UUID drawn from this sequence. */
  uuid(): `${string}-${string}-${string}-${string}-${string}`
  /** An independent generator derived from this seed and a label. */
  fork(label: string): SimRng
}

/** 32-bit string hash (xmur3 finaliser), used to turn a seed into state. */
function hashSeed(seed: string): number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return (h ^= h >>> 16) >>> 0
}

export function createRng(seed: string | number): SimRng {
  const seedText = String(seed)
  // mulberry32: tiny, fast, and well distributed for UI fixtures.
  let state = hashSeed(seedText)
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const hex = (count: number): string => {
    let out = ""
    for (let i = 0; i < count; i++) out += Math.floor(next() * 16).toString(16)
    return out
  }
  const rng: SimRng = {
    seed: seedText,
    next,
    int(min, max) {
      const lo = Math.ceil(min)
      const hi = Math.floor(max)
      if (hi < lo)
        throw new RangeError(`[sim-runtime] empty range ${min}..${max}`)
      return lo + Math.floor(next() * (hi - lo + 1))
    },
    pick(items) {
      if (items.length === 0)
        throw new RangeError("[sim-runtime] pick() from an empty array")
      return items[Math.floor(next() * items.length)]
    },
    uuid() {
      const variant = (8 + Math.floor(next() * 4)).toString(16)
      return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`
    },
    fork: (label) => createRng(`${seedText}/${label}`),
  }
  return rng
}

type RandomTarget = {
  Math: Math
  crypto?: Crypto
}

/**
 * Replace `Math.random` and `crypto.randomUUID` with seeded versions drawn
 * from `rng` (each from its own fork, so adding a UUID call never shifts the
 * `Math.random` sequence). Returns a function that restores the originals.
 *
 * Install it before app code runs (a Playwright `addInitScript`, or the first
 * import of the simulator entry), or values drawn earlier stay random.
 */
export function installSeededRandom(
  rng: SimRng,
  target: RandomTarget = globalThis as unknown as RandomTarget
): () => void {
  const random = rng.fork("Math.random")
  const uuids = rng.fork("crypto.randomUUID")
  const originalRandom = target.Math.random
  target.Math.random = () => random.next()

  const crypto = target.crypto
  let restoreUUID = () => {}
  if (crypto) {
    const hadOwn = Object.prototype.hasOwnProperty.call(crypto, "randomUUID")
    const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID")
    Object.defineProperty(crypto, "randomUUID", {
      configurable: true,
      writable: true,
      value: () => uuids.uuid(),
    })
    restoreUUID = () => {
      if (hadOwn && original)
        Object.defineProperty(crypto, "randomUUID", original)
      else delete (crypto as { randomUUID?: unknown }).randomUUID
    }
  }

  return () => {
    target.Math.random = originalRandom
    restoreUUID()
  }
}
