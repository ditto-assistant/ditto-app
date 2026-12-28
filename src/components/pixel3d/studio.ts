import * as THREE from "three"
import type { ChatEmoteMotion } from "@/lib/chatEmote"
import { type Activity, activityById, calmClock } from "./activities"
import { faceFor } from "./faces"
import { type Frame, frame, mixFrames } from "./frames"
import { type AtEase, atEase, posedAs } from "./idle"
import { addLights, addSun, PixelModel, SharedRings } from "./model"
import { armPoseFor, createRigStepper } from "./rig"
import { Stage } from "./stage"

/**
 * Draws every 3D Pixel in the app.
 *
 * Browsers only allow a handful of 3D canvases, so there is one, off screen,
 * and each Pixel on the page is a plain canvas that gets a copy. Handing a
 * picture over from 3D costs far more than drawing it, so a round of drawing
 * puts every Pixel on one sheet and hands that over once.
 *
 * - Every Pixel on screen is animated, at up to 30 frames a second.
 * - Small ones with nothing to do move slowly, so they are drawn half as often.
 * - Still ones, as in the avatar picker, are drawn once and then left alone.
 * - The ones beside older replies only breathe, through a handful of pictures
 *   kept for reuse, so a long chat costs little.
 */
export type PixelWish = {
  /** Head outline in the companion's 120-unit artwork space. */
  path: string
  color: string
  /** What it wears, from outfits.ts. */
  outfit?: string
  /** Size on the page, in CSS pixels. */
  width: number
  height: number
  mood: string
  /** Something to act out, from activities.ts. */
  activity?: string
  /** Keeps one position at ease, and only breathes and blinks. */
  posed?: boolean
  /** One picture that never moves, unless there is an activity to act out. */
  still?: boolean
  /** Picks the positions and the rhythm, so a list is never in step. */
  seed?: number
  /** The whole figure, standing free, as on the composer. */
  figure?: PixelFigure
}
export type PixelFigure = {
  /** CSS pixels for each unit of the artwork. */
  scale: number
  /** Where the middle and the ground are, in CSS pixels from the top left. */
  x: number
  ground: number
  yaw: number
  pitch: number
}
export type PixelSeat = {
  set: (wish: PixelWish) => void
  /** Pixels out of sight aren't drawn. */
  show: (visible: boolean) => void
  /** A one-off movement of the whole figure. */
  play: (motion: ChatEmoteMotion | "squash") => void
  leave: () => void
}

const { clamp, smoothstep, lerp, degToRad } = THREE.MathUtils
const FOV = 20
/** How far above Pixel the camera looks down from. */
const UP = degToRad(8)
/** Units across the picture: tight on Pixel itself, or with room for props. */
const CLOSE = 133
const WIDE = 146
/** Outline width, in model units. Small Pixels need a bolder line. */
const BOLD = 3.6
/** Where Pixel stands in the close picture. It sinks a little to sit. */
const MIDDLE = 3
const heightAtEase = (frame: Frame) => 55 - 5 * frame.sit
/** Seconds to go from one thing to the next, putting the props away. */
const BLEND = 0.45
const FRAME = 0.03
/** Seconds between pictures of a small Pixel at ease. */
const STROLL = 1 / 15
/** The widest that counts as small, in CSS pixels. */
const SMALL = 48
/** When frames come late, drawing takes up at most one part in this many. */
const SHARE = 5
/** A round this much later than planned means that something had to wait. */
const LATE = 0.018
/** Sleeps until this long before the next round, so no screen refresh is missed. */
const EARLY = 0.01
/** A figure with nothing going on stops moving after this many seconds. */
const SETTLES = 20
/** Finished pictures kept for reuse. */
const KEEP = 400
/** The sheet everything is drawn on, in device pixels. It grows if it has to. */
const SHEET = { width: 512, height: 512 }
/** The shadow of one Pixel and its props: its size, and half its width. */
const TILE = { px: 768, reach: 86.25 }
/** Pixels whose shadows are drawn together, in rows of `ACROSS`. */
const ACROSS = 3
const TOGETHER = ACROSS * ACROSS
/** Seconds into a round after which more still ones wait for the next. */
const ENOUGH = 0.012

/** One Pixel waiting to be drawn. It reaches `canvas` in handOver. */
type Shot = {
  model: PixelModel
  canvas: HTMLCanvasElement
  camera: THREE.PerspectiveCamera
}

/** Seconds until something wants drawing again, 0 for the next frame. */
type Next = number
const NEVER: Next = Infinity

let house: Studio | undefined

/**
 * Resolves to false when this device can't draw Pixels well in 3D.
 *
 * Phones take the graphics card away from pages when memory runs low, and may
 * not give it back. `onGraphics` says when that happens to an open studio, and
 * when it can draw again.
 */
export async function openStudio(
  onGraphics?: (usable: boolean) => void
): Promise<boolean> {
  if (house) return true
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      // Smooth edges come from drawing extra pixels. Built-in smoothing lets
      // buried parts of the arms and legs sparkle through the surface.
      antialias: false,
      // Without a graphics card the flat Pixel is the better one.
      failIfMajorPerformanceCaveat: true,
    })
  } catch {
    return false
  }
  const studio = new Studio(renderer, onGraphics)
  try {
    await studio.warmUp()
    if (studio.lost) throw new Error("The graphics card was taken away")
  } catch {
    studio.close()
    return false
  }
  house = studio
  return true
}

/** Gives a canvas on the page its own Pixel. Draws it straight away. */
export function seatPixel(
  canvas: HTMLCanvasElement,
  wish: PixelWish
): PixelSeat | undefined {
  return house?.seat(canvas, wish)
}

const calm =
  typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : undefined
const isDark = () => document.documentElement.classList.contains("dark")

class Studio {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 50, 2000)
  private readonly seats = new Set<Seat>()
  private readonly stills = new Map<string, HTMLCanvasElement>()
  /** Models that play whichever Pixels are at ease, in turn. */
  private readonly extras: { model: PixelModel; stage: Stage }[] = []
  private readonly rings = new SharedRings(TOGETHER)
  /** Casts the shadow of anything big, of one Pixel, or of several. */
  private readonly suns: Record<"big" | "one" | "many", THREE.DirectionalLight>
  /** How far apart Pixels stand to have shadows of their own. */
  private readonly apart: THREE.Vector3[] = []
  /** Sees nothing, for when only the shadows are needed. */
  private readonly nowhere = new THREE.PerspectiveCamera(1, 1, 1, 2)
  private readonly shots: Shot[] = []
  /** Cameras to use again. */
  private readonly cameras = Array.from(
    { length: TOGETHER },
    () => new THREE.PerspectiveCamera()
  )
  private frame = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private last = 0
  /** Seconds a round of drawing takes, evened out. */
  private cost = 0
  /** How many of the last rounds came late, from 0 to 1. */
  private late = 0
  /** When the next round should come, if one follows straight on. */
  private due = Infinity
  /** Pictures on the sheet that still have to go to their own canvas. */
  private drawn: { canvas: HTMLCanvasElement; x: number; y: number }[] = []
  /** Where the next picture goes on the sheet, and how tall this row is. */
  private readonly free = { x: 0, y: 0, row: 0 }
  dark = isDark()
  private readonly redrawAll = () => this.redraw()
  private readonly theme = new MutationObserver(() => {
    if (this.dark === isDark()) return
    this.dark = isDark()
    this.redraw()
  })

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    onGraphics?: (usable: boolean) => void
  ) {
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.setPixelRatio(1)
    renderer.setSize(SHEET.width, SHEET.height, false)
    renderer.autoClear = false
    const { scene } = this
    this.suns = {
      big: addLights(scene, 1024),
      one: addSun(scene, TILE.px, TILE.reach),
      many: addSun(scene, TILE.px * ACROSS, TILE.reach * ACROSS),
    }
    this.shine("one")
    // Nothing but the Pixels ever moves, and `flush` takes care of those.
    scene.updateMatrixWorld()
    scene.matrixWorldAutoUpdate = false
    // The sun sees Pixels standing in rows, and each one straight on.
    const { shadow } = this.suns.many
    shadow.updateMatrices(this.suns.many)
    const right = new THREE.Vector3().setFromMatrixColumn(
      shadow.camera.matrixWorld,
      0
    )
    const up = new THREE.Vector3().setFromMatrixColumn(
      shadow.camera.matrixWorld,
      1
    )
    const middle = (ACROSS - 1) / 2
    for (let i = 0; i < TOGETHER; i++)
      this.apart.push(
        new THREE.Vector3()
          .addScaledVector(right, ((i % ACROSS) - middle) * 2 * TILE.reach)
          .addScaledVector(
            up,
            (Math.floor(i / ACROSS) - middle) * 2 * TILE.reach
          )
      )
    this.nowhere.position.set(0, 1e5, 0)
    this.nowhere.lookAt(0, 2e5, 1)
    this.theme.observe(document.documentElement, { attributeFilter: ["class"] })
    calm?.addEventListener?.("change", this.redrawAll)
    const sheet = renderer.domElement
    sheet.addEventListener("webglcontextlost", () => onGraphics?.(false))
    sheet.addEventListener("webglcontextrestored", () => {
      // Pictures kept on the graphics card went with it.
      this.stills.clear()
      for (const seat of this.seats) seat.forget()
      this.redraw()
      onGraphics?.(true)
    })
  }

  /** Nothing can be drawn now, and trying would wipe the pictures there are. */
  get lost() {
    return this.renderer.getContext().isContextLost()
  }

  /** Gives everything back, for a studio that never opened. */
  close() {
    this.theme.disconnect()
    calm?.removeEventListener?.("change", this.redrawAll)
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  /** Prepares the shaders in the background, so the first picture is quick. */
  async warmUp() {
    const model = new PixelModel(512)
    const stage = new Stage(model)
    const { scene } = activityById("thinking")
    model.setLook("M60 8A46 46 0 1 1 60 100A46 46 0 1 1 60 8Z", "#44D7DF")
    model.setFace(faceFor("happy"), 1)
    stage.play(scene, 1, 0, {})
    this.scene.add(model.root)
    model.root.updateMatrixWorld()
    model.setDark(true)
    await this.renderer.compileAsync(this.scene, this.camera)
    this.scene.remove(model.root)
    stage.dispose()
  }

  add(model: PixelModel) {
    model.root.visible = false
    this.scene.add(model.root)
  }
  remove(model: PixelModel) {
    this.scene.remove(model.root)
  }

  seat(canvas: HTMLCanvasElement, wish: PixelWish): PixelSeat {
    const seat = new Seat(this, canvas, wish)
    this.seats.add(seat)
    if (!this.lost) {
      // Still ones come by the dozen, so they wait to share one sheet.
      if (!wish.still) {
        seat.step(this.now(), 0)
        this.handOver()
      }
      this.wake()
    }
    return {
      set: (next) => {
        seat.set(next, this.now())
        this.wake()
      },
      show: (visible) => {
        if (seat.visible === visible) return
        seat.visible = visible
        if (visible) this.wake()
      },
      play: (motion) => {
        seat.play(motion)
        this.wake()
      },
      leave: () => {
        this.seats.delete(seat)
        seat.dispose()
      },
    }
  }

  private now() {
    return performance.now() / 1000
  }
  private redraw() {
    for (const seat of this.seats) seat.stale = true
    this.wake()
  }
  private wake() {
    clearTimeout(this.timer)
    if (!this.frame) this.frame = requestAnimationFrame(this.tick)
  }
  private sleep(seconds: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.wake(), Math.max(0, seconds * 1000))
  }
  /** Shortest time between rounds. Drawing makes way when frames come late. */
  private pause() {
    return this.late > 0.3 ? Math.max(FRAME, this.cost * SHARE) : FRAME
  }
  private readonly tick = () => {
    this.frame = 0
    // `redraw` starts this again once there is something to draw with.
    if (this.lost) return
    const now = this.now()
    const rest = this.pause()
    if (now - this.last < rest) return this.wake()
    if (this.due < Infinity)
      this.late += ((now > this.due + LATE ? 1 : 0) - this.late) * 0.1
    this.due = Infinity
    const dt = Math.min(0.1, now - this.last)
    this.last = now
    let next = NEVER
    let stills = 0
    for (const seat of this.seats) {
      if (!seat.visible) continue
      // A new head takes a while to build, so a grid of them fills in turns.
      if (seat.unseen) {
        if (stills >= TOGETHER && this.now() - now > ENOUGH) {
          next = 0
          continue
        }
        stills++
      }
      next = Math.min(next, seat.step(now, dt))
    }
    this.handOver()
    this.cost += (this.now() - now - this.cost) * 0.2
    if (next <= STROLL + EARLY) {
      const rest = Math.max(next, this.pause())
      this.due = now + rest
      this.sleep(now + rest - EARLY - this.now())
    } else if (next < Infinity) this.sleep(next)
  }

  /** Points the camera at a square picture `units` across. */
  aimSquare(units: number, x: number, y: number) {
    this.aim(units, x, y)
    this.camera.aspect = 1
    this.camera.updateProjectionMatrix()
  }
  aim(units: number, x: number, y: number, up = UP) {
    const dist = units / 2 / Math.tan(degToRad(FOV / 2))
    const { camera } = this
    camera.position.set(x, y + dist * Math.sin(up), dist * Math.cos(up))
    camera.lookAt(x, y, 0)
    camera.near = Math.max(5, dist - 200)
    camera.far = dist + 200
  }
  aspect(aspect: number) {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }

  /** Finds room on the sheet for a picture. */
  private room(w: number, h: number) {
    const { renderer, free } = this
    const sheet = renderer.domElement
    if (free.x + w > sheet.width) {
      free.x = 0
      free.y += free.row
      free.row = 0
    }
    if (free.y + h > sheet.height || w > sheet.width) {
      this.copyOut()
      // Room for everything on the page next time, so it is one sheet again.
      const height = Math.max(h, Math.min(2048, sheet.height * 2))
      if (w > sheet.width || height > sheet.height)
        renderer.setSize(
          Math.max(sheet.width, w),
          Math.max(sheet.height, height),
          false
        )
    }
    const at = { x: free.x, y: free.y }
    // Shading looks at pixels two by two, so every picture starts on a pair.
    free.x += w + (w % 2)
    free.row = Math.max(free.row, h + (h % 2))
    return at
  }
  /** Finishes every picture and puts it on the page. */
  private handOver() {
    this.flush()
    this.copyOut()
  }
  /** Copies what is on the sheet to the page, and starts a clean one. */
  private copyOut() {
    const sheet = this.renderer.domElement
    for (const { canvas, x, y } of this.drawn) {
      const { width: w, height: h } = canvas
      const ctx = canvas.getContext("2d")
      ctx?.clearRect(0, 0, w, h)
      // The sheet is measured from the bottom, as 3D pictures are.
      ctx?.drawImage(sheet, x, sheet.height - y - h, w, h, 0, 0, w, h)
    }
    this.drawn = []
    Object.assign(this.free, { x: 0, y: 0, row: 0 })
  }

  /** Leaves one sun up. All three shine alike. */
  private shine(name: keyof Studio["suns"]) {
    for (const [key, sun] of Object.entries(this.suns))
      sun.visible = key === name
  }

  /**
   * Has one Pixel drawn as the camera stands. It keeps this pose until then.
   * `big` ones need more room for their shadow than others do.
   */
  shoot(model: PixelModel, canvas: HTMLCanvasElement, big = false) {
    if (big) this.flush()
    const camera = this.cameras[this.shots.length].copy(this.camera)
    this.shots.push({ model, canvas, camera })
    if (big || this.shots.length === TOGETHER) this.flush(big)
  }

  /**
   * Draws everyone who is waiting. The graphics card is slow to go back and
   * forth between shadows and pictures, so all of the shadows come first.
   */
  private flush(big = false) {
    const { renderer, scene, shots } = this
    if (!shots.length) return
    const together = shots.length > 1
    this.shine(big ? "big" : together ? "many" : "one")
    renderer.shadowMap.needsUpdate = true
    shots.forEach(({ model, camera }, i) => {
      const { root, limbs } = model
      if (together) {
        this.rings.add(limbs, i)
        root.position.add(this.apart[i])
        camera.position.add(this.apart[i])
      }
      root.updateMatrixWorld()
      root.visible = together
    })
    renderer.setScissorTest(true)
    if (together) {
      renderer.render(scene, this.nowhere)
      for (const { model } of shots) model.root.visible = false
    }
    shots.forEach(({ model, canvas, camera }, i) => {
      const { width: w, height: h } = canvas
      const { x, y } = this.room(w, h)
      const { root } = model
      root.visible = true
      renderer.setViewport(x, y, w, h)
      renderer.setScissor(x, y, w, h)
      renderer.clear()
      renderer.render(scene, camera)
      root.visible = false
      if (together) root.position.sub(this.apart[i])
      this.drawn.push({ canvas, x, y })
    })
    shots.length = 0
  }

  /** A model that isn't waiting to be drawn. */
  private extra() {
    const nth = this.shots.length
    if (!this.extras[nth]) {
      const model = new PixelModel(512)
      this.add(model)
      this.extras[nth] = { model, stage: new Stage(model) }
    }
    return this.extras[nth]
  }

  /** Draws Pixel at ease, standing still or part-way through a movement. */
  rest(wish: PixelWish, ease: AtEase, open: number, canvas: HTMLCanvasElement) {
    const { model, stage } = this.extra()
    model.setLook(wish.path, wish.color, wish.outfit)
    model.setFace(faceFor(moodAtEase(wish, ease)), open, canvas.width)
    model.settle()
    stage.frame(undefined, ease.frame.x)
    stage.play(undefined, 0, 0, { base: ease.frame })
    stage.look(BOLD, this.dark)
    const { hat } = model
    this.aimSquare(CLOSE + hat, MIDDLE, heightAtEase(ease.frame) + hat / 2)
    this.shoot(model, canvas)
  }
  /** Pixel holding still. Each picture is only ever drawn once. */
  still(wish: PixelWish, ease: Resting, px: number) {
    const { open } = ease
    const { path, color, outfit } = wish
    const mood = moodAtEase(wish, ease)
    const look = [path, color, outfit, mood]
    const key = [...look, px, ease.key, open, this.dark].join("|")
    let picture = this.stills.get(key)
    if (picture) this.stills.delete(key)
    else {
      picture = document.createElement("canvas")
      picture.width = px
      picture.height = px
      this.rest(wish, ease, open, picture)
      this.handOver()
      if (this.stills.size >= KEEP) {
        const [oldest] = this.stills.keys()
        this.stills.delete(oldest)
      }
    }
    // The most recently used ones go to the back of the queue.
    this.stills.set(key, picture)
    return picture
  }
}

/** One Pixel on the page. */
class Seat {
  visible = true
  stale = true
  private shown?: HTMLCanvasElement
  private player?: Player
  private body?: Body
  /** How it stands for its mood, and how far it has got there. */
  private felt?: Frame
  private feels = 0
  /** How it stood in the last picture without props. */
  private stood?: Frame
  /** Drops the player once Pixel has put its things away. */
  private until = Infinity
  /** Which beat of `STROLL` the last picture at ease was drawn on. */
  private beat = -1

  constructor(
    private readonly studio: Studio,
    private readonly canvas: HTMLCanvasElement,
    private wish: PixelWish
  ) {
    this.size()
    this.set(wish, performance.now() / 1000)
  }

  private size() {
    const { canvas, wish } = this
    const scale = Math.min(3, (window.devicePixelRatio || 1) * 2)
    const w = Math.round(wish.width * scale)
    const h = Math.round(wish.height * scale)
    if (canvas.width === w && canvas.height === h) return
    canvas.width = w
    canvas.height = h
    this.shown = undefined
  }

  set(wish: PixelWish, now: number) {
    this.wish = wish
    this.stale = true
    this.size()
    if (wish.figure) {
      this.body ??= new Body(this.studio)
      this.body.set(wish, now)
      return
    }
    if (wish.activity) {
      this.until = Infinity
      this.player ??= new Player(
        this.studio,
        this.stood ?? resting(now, wish).frame,
        wish
      )
      this.player.play(activityById(wish.activity), now)
    } else if (this.player && this.until === Infinity) {
      this.until = now + BLEND
      this.player.play(undefined, now)
    }
  }

  /** A still one that has yet to be drawn as it should be. */
  get unseen() {
    return this.stale && !!this.wish.still && !this.player
  }

  /** The picture on the page may be gone, so draw it again. */
  forget() {
    this.shown = undefined
  }

  play(motion: ChatEmoteMotion | "squash") {
    this.body?.play(motion)
  }

  /** Draws whatever has changed. */
  step(now: number, dt: number): Next {
    const { wish, studio, canvas } = this
    if (this.body) return this.body.step(now, dt, canvas, this.refresh())
    if (this.player) {
      if (now < this.until && !(calm?.matches && this.until < Infinity)) {
        this.shown = undefined
        return this.player.step(now, dt, wish, canvas, this.refresh())
      }
      this.player.dispose()
      this.player = undefined
      this.until = Infinity
    }
    if (wish.still) {
      if (!this.refresh()) return NEVER
      const ease = resting(now, wish)
      this.stood = ease.frame
      this.shown = undefined
      studio.rest(wish, ease, ease.open, canvas)
      return NEVER
    }
    const strolls = this.strolls()
    // Everyone shares the beat, so there is nothing to draw in between.
    const beat = Math.floor((now + EARLY) / STROLL)
    const left = (beat + 1) * STROLL - now
    if (strolls && !this.stale && beat === this.beat) return left
    this.beat = beat
    this.stale = false
    const ease = resting(now, wish)
    const next = strolls ? left : ease.next
    this.stood = ease.frame
    if (!ease.key) {
      this.shown = undefined
      ease.frame = this.stood = this.feeling(
        ease.frame,
        now,
        strolls ? STROLL : dt
      )
      studio.rest(wish, ease, ease.open, canvas)
      return next
    }
    const picture = studio.still(wish, ease, canvas.width)
    if (picture !== this.shown) {
      this.shown = picture
      const ctx = canvas.getContext("2d")
      ctx?.clearRect(0, 0, canvas.width, canvas.height)
      ctx?.drawImage(picture, 0, 0)
    }
    return next
  }

  /** Whether it is small and has nothing to do but pass the time. */
  private strolls() {
    const { posed, mood, width } = this.wish
    // Taking on a mood, or letting go of one, is over quickly.
    const settled = this.feels === (mood === "happy" ? 0 : 1)
    return !posed && !calm?.matches && width <= SMALL && settled
  }

  /** Stops what it was doing for a mood that was asked for, then goes on. */
  private feeling(at: Frame, now: number, dt: number): Frame {
    const { mood } = this.wish
    const asked = mood !== "happy"
    if (asked) {
      const to = feltAs(mood, now)
      this.felt = this.feels
        ? mixFrames(this.felt ?? to, to, 1 - Math.exp(-dt / 0.12))
        : to
    }
    this.feels = clamp(this.feels + (asked ? dt : -dt) / BLEND, 0, 1)
    if (!this.felt || !this.feels) return at
    return mixFrames(at, this.felt, smoothstep(this.feels, 0, 1))
  }

  private refresh() {
    const { stale } = this
    this.stale = false
    return stale
  }

  dispose() {
    this.player?.dispose()
    this.body?.dispose()
  }
}

/** How long Pixel keeps one position, in seconds. */
const SPELL = 21
/** Pictures from breathing out to breathing in, few enough to all be kept. */
const BREATHS = 8

type Resting = AtEase & {
  /** How far the eyes are open. */
  open: number
  /** Set when this picture will be needed again. */
  key?: string
  next: Next
}

/** How Pixel is resting right now, and when that next changes. */
function resting(now: number, { posed, still, seed = 0 }: PixelWish): Resting {
  if (calm?.matches || still)
    return { ...posedAs(seed), open: 1, key: "calm" + seed, next: NEVER }
  const b = (now + seed) % 5.8
  const shut = Math.max(0, 1 - Math.abs(b - 5.2) / 0.1)
  // Everyone breathes at their own pace, swaying a touch as they do.
  const air = Math.sin(((now + seed) / (3.2 + (seed % 1))) * 2 * Math.PI)
  const breathe = ({ frame, mood }: AtEase, a: number): AtEase => ({
    frame: {
      ...frame,
      squash: frame.squash - 0.025 * a,
      lean: frame.lean + 0.8 * a,
    },
    mood,
  })
  if (!posed) {
    const ease = atEase(now, seed, SPELL)
    const open = 1 - Math.max(shut, ease.shut ?? 0)
    return { ...breathe(ease, air), open, next: 0 }
  }
  // Beside older replies it only breathes and blinks, so reading stays easy.
  const step = Math.round((air * BREATHS) / 2) / (BREATHS / 2)
  return {
    ...breathe(posedAs(seed), step),
    key: `${seed}|${step}`,
    // In few enough steps that every picture is reused.
    open: Math.round((1 - shut) * 3) / 3,
    next: shut > 0 ? 0 : 0.08,
  }
}
/** How Pixel stands to go with a feeling, so its arms agree with its face. */
function feltAs(mood: string, now: number): Frame {
  const air = Math.sin(now * 1.9)
  const breathing = { squash: -0.025 * air, lean: 0.8 * air }
  const arms = armPoseFor(mood, false)
  if (arms === "up") {
    const cheer = 34 + 7 * Math.sin(now * 5)
    return frame({ ...breathing, la: cheer, ra: cheer, lf: 0.05, rf: 0.05 })
  }
  if (arms === "droop") {
    const hang = { la: -70, ra: -70, lf: 0.05, rf: 0.05 }
    return frame({ ...hang, lean: -2, nod: 4, squash: 0.04 - 0.015 * air })
  }
  // A hand to the chin, thinking it over.
  if (arms === "chin")
    return frame({ ...breathing, ra: -160, rf: 0.7, nod: 2 + air })
  return frame(breathing)
}
/** A mood that was asked for wins over the one that suits the position. */
const moodAtEase = (wish: PixelWish, ease: AtEase) =>
  wish.mood === "happy" ? ease.mood : wish.mood

/** Pixel acting something out with its props. */
class Player {
  private readonly model = new PixelModel(512)
  private readonly stage = new Stage(this.model)
  private activity?: Activity
  private began = 0
  private from?: Frame
  private units = CLOSE
  private wasUnits = CLOSE
  private mood = ""
  private nextMood = ""
  private changed = -1

  /** `last` is how Pixel was standing before it got to work. */
  constructor(
    private readonly studio: Studio,
    private last: Frame,
    wish: PixelWish
  ) {
    studio.add(this.model)
    // It comes from standing at ease.
    this.model.setLook(wish.path, wish.color, wish.outfit)
    this.stage.frame(undefined, last.x)
    this.stage.play(undefined, 0, 0, { base: last })
  }

  play(activity: Activity | undefined, now: number) {
    if (this.began && activity === this.activity) return
    this.from = this.last
    this.stage.leave()
    this.wasUnits = this.units
    this.activity = activity
    this.began = now
  }

  step(
    now: number,
    dt: number,
    wish: PixelWish,
    canvas: HTMLCanvasElement,
    stale: boolean
  ): Next {
    const { model, stage, studio, activity } = this
    const still = !!calm?.matches
    if (still && !stale) return NEVER
    const age = now - this.began
    let t = activity?.kind === "working" ? calmClock(age) : age
    if (still) t = activity?.still ?? activity?.once ?? 1.2
    const k = still ? 1 : smoothstep(age, 0, BLEND)

    // A new expression arrives behind a quick blink, so faces never flick.
    const ease = activity ? undefined : resting(now, wish)
    const wants = activity?.mood ?? moodAtEase(wish, ease!)
    const mood = typeof wants === "string" ? wants : wants(t)
    if (mood !== this.nextMood) {
      this.nextMood = mood
      this.changed = now
    }
    const since = now - this.changed
    if (!this.mood || still || since >= 0.08) this.mood = this.nextMood
    const swap = still ? 0 : Math.max(0, 1 - Math.abs(since - 0.08) / 0.08)
    const blink = still
      ? 0
      : Math.max(0, 1 - Math.abs((now % 5.3) - 3.1) / 0.09)
    model.setLook(wish.path, wish.color, wish.outfit)
    model.setFace(faceFor(this.mood), 1 - Math.max(blink, swap), canvas.width)

    const base = activity?.at(t) ?? ease!.frame
    stage.frame(activity?.scene, base.x, k)
    this.last = stage.play(activity?.scene, t, still ? 0 : dt, {
      live: !still,
      k,
      base,
      from: this.from,
    })
    stage.look(BOLD, studio.dark)
    // Step back to make room for the props, and in again afterwards.
    this.units = lerp(this.wasUnits, activity ? WIDE : CLOSE, k)
    // 0 up close, 1 with room for props.
    const back = (this.units - CLOSE) / (WIDE - CLOSE)
    const hat = lerp(model.hat, model.room, back)
    studio.aimSquare(
      this.units + hat,
      lerp(MIDDLE, 0, back),
      lerp(heightAtEase(this.last), 54, back) + hat / 2
    )
    studio.shoot(model, canvas)
    if (still) return NEVER
    return activity?.once && age > activity.once + 0.5 ? NEVER : 0
  }

  dispose() {
    this.studio.remove(this.model)
    this.stage.dispose()
  }
}

/** Movements of the whole body. Arms and legs follow through in rig.ts. */
const MOVES: Record<
  string,
  {
    ms: number
    at: (p: number) => { nod?: number; turn?: number; squash?: number }
  }
> = {
  nod: {
    ms: 620,
    at: (p) => ({ nod: 13 * Math.sin(3 * Math.PI * p) * (1 - p) }),
  },
  shake: {
    ms: 620,
    at: (p) => ({ turn: 16 * Math.sin(4 * Math.PI * p) * (1 - p) }),
  },
  squash: {
    ms: 300,
    at: (p) => ({ squash: 0.11 * Math.sin(2 * Math.PI * p) * (p - 1) }),
  },
}
/** How each way of holding the arms is carried by the rest of the body. */
const POSTURE: Record<string, { nod: number; squash: number }> = {
  droop: { nod: 3, squash: 0.035 },
  up: { nod: -4, squash: -0.02 },
  chin: { nod: 2, squash: 0 },
}

/** The large Pixel on the composer: moods, gestures and idle habits. */
class Body {
  private readonly model = new PixelModel(512)
  private readonly rig = createRigStepper("rest")
  private wish!: PixelWish
  private move?: { name: string; ms: number }
  private clock = 0
  private stirred = 0
  private readonly held = { nod: 0, squash: 0, yaw: 0, pitch: 0 }

  constructor(private readonly studio: Studio) {
    studio.add(this.model)
  }

  set(wish: PixelWish, now: number) {
    this.wish = wish
    this.stirred = now
  }

  play(motion: string) {
    this.rig.play(motion, 1)
    if (MOVES[motion]) this.move = { name: motion, ms: 0 }
    this.stirred = performance.now() / 1000
  }

  step(
    now: number,
    dt: number,
    canvas: HTMLCanvasElement,
    stale: boolean
  ): Next {
    const { wish, model, studio, held } = this
    const { figure } = wish
    if (!figure) return NEVER
    const still = !!calm?.matches
    const resting = now - this.stirred > SETTLES
    const blinkAt = now % 5.3
    const blink = still ? 0 : Math.max(0, 1 - Math.abs(blinkAt - 3.1) / 0.09)
    if ((still || (resting && !blink)) && !stale) {
      // Blinks carry on while the rest of Pixel stands still.
      return still ? NEVER : Math.max(0.05, (3.01 - blinkAt + 5.3) % 5.3)
    }
    if (!still && !resting) this.clock += dt

    let off: { nod?: number; turn?: number; squash?: number } = {}
    if (this.move) {
      this.move.ms += dt * 1000
      const { ms, at } = MOVES[this.move.name]
      const p = this.move.ms / ms
      if (p >= 1) this.move = undefined
      else if (!still) off = at(p)
    }
    const pose = armPoseFor(wish.mood, false)
    const settle = still ? 1 : 1 - Math.exp(-dt / 0.14)
    const want = POSTURE[pose] ?? { nod: 0, squash: 0 }
    held.nod += (want.nod - held.nod) * settle
    held.squash += (want.squash - held.squash) * settle
    held.yaw += (figure.yaw - held.yaw) * settle
    held.pitch += (figure.pitch - held.pitch) * settle

    model.setLook(wish.path, wish.color, wish.outfit)
    model.setFace(faceFor(wish.mood), 1 - blink)
    // Held still, the arms still need time to swing to where they belong.
    const input = { pose, bob: this.clock, habits: !figure.yaw, canLook: true }
    let s = this.rig.step(resting ? 0 : dt * 1000, input)
    if (still) for (let i = 0; i < 60; i++) s = this.rig.step(33, input)
    s.body.squash +=
      held.squash +
      (off.squash ?? 0) +
      (still ? 0 : 0.012 * Math.sin((this.clock / 4) * 2 * Math.PI))
    model.pose(s, {
      yaw: held.yaw + (off.turn ?? 0),
      nod: held.nod - held.pitch + (off.nod ?? 0),
      roll: 0,
      dt: resting ? 0 : dt,
      time: still ? 0 : this.clock,
    })
    model.setLine(2.1)
    model.setDark(studio.dark)
    const { width, height } = wish
    const units = height / figure.scale
    studio.aim(
      units,
      (width / 2 - figure.x) / figure.scale,
      (figure.ground - height / 2) / figure.scale
    )
    studio.aspect(width / height)
    studio.shoot(model, canvas, true)
    return still ? NEVER : 0
  }

  dispose() {
    this.studio.remove(this.model)
    this.model.dispose()
  }
}
