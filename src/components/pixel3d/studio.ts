import * as THREE from "three"
import type { ChatEmoteMotion } from "@/lib/chatEmote"
import { type Activity, activityById, calmClock } from "./activities"
import { isCalm, noteLate, onCalm } from "./calm"
import { idleMode } from "./idleMode"
import { faceFor } from "./faces"
import { type Frame, frame } from "./frames"
import {
  type AtEase,
  atEase,
  BLINKING,
  glanceAt,
  type Move,
  moveFor,
  moving,
} from "./idle"
import { addLights, addSun, PixelModel, SharedRings } from "./model"
import { armPoseFor, createRigStepper } from "./rig"
import { Smooth } from "./smooth"
import { Stage } from "./stage"

/**
 * Draws every 3D Pixel in the app.
 *
 * Browsers only allow a handful of 3D canvases, so there is one, off screen,
 * and each Pixel on the page is a plain canvas that gets a copy. Handing a
 * picture over from 3D costs far more than drawing it, so a round of drawing
 * puts every Pixel on one sheet and hands that over once.
 *
 * - Pixels with something to do move, small ones at 15 frames a second.
 * - The others are drawn once and then left alone. They blink, and take turns
 *   to do one small thing. Only one is ever at it, so a page full of agents
 *   costs little more than a short list.
 * - Nothing moves while the device has more important things to do (calm.ts).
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
  /** Picks how it stands, so a list isn't all alike. */
  seed?: number
  /** Never moves by itself, as in a grid to choose from. */
  still?: boolean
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

const { smoothstep, lerp, degToRad } = THREE.MathUtils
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
/** Seconds between pictures of a small Pixel. They all share this beat. */
const BEAT = 1 / 15
/** The widest that counts as small, in CSS pixels. */
const SMALL = 48
/** At ease, those on a phone's home page count as small too. */
const SMALL_AT_EASE = 56
/** When frames come late, drawing takes up at most one part in this many. */
const SHARE = 5
/** A round this much later than planned means that something had to wait. */
const LATE = 0.018
/** Sleeps until this long before the next round, so no screen refresh is missed. */
const EARLY = 0.01
/** A figure stops moving this many seconds after something last happened. */
const SETTLES = 20
/** The same with nothing to express: just enough to finish what it was at. */
const SETTLES_AT_EASE = 2.5
const EASY = new Set(["happy", "warm", "bashful", "curious"])
/** The most canvas pixels to use for each CSS pixel. */
const SHARPEST = 4
/** The sheet everything is drawn on, in device pixels. It grows if it has to. */
const SHEET = { width: 512, height: 512 }
/** The shadow of one Pixel and its props: its size, and half its width. */
const TILE = { px: 768, reach: 86.25 }
/** Pixels whose shadows are drawn together, in rows of `ACROSS`. */
const ACROSS = 3
const TOGETHER = ACROSS * ACROSS
/** Quiet seconds after one Pixel's turn and before the next, at least and at most. */
const LULL = idleMode === "busy" ? [0.1, 0.2] : [7, 13]
/** Seconds from one blink of a Pixel to the next. */
const BLINKS = [3, 9]
/** How near somebody has to start on something to be noticed, in CSS pixels. */
const NEAR = 160
const between = ([least, most]: number[]) => lerp(least, most, Math.random())
/** Too small to see it do anything, in CSS pixels. */
const TINY = 30
/** Seconds into a round after which more still ones wait for the next. */
const ENOUGH = 0.012

/** Device pixels for each CSS pixel of a still picture. */
const PICTURE = 3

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
      // Smooth edges come from smooth.ts. Built-in smoothing lets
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

/** A still picture of a Pixel, as a PNG data URL, for outside the page. */
export function picturePixel(wish: PixelWish): string | undefined {
  return house?.picture(wish)
}

class Studio {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 50, 2000)
  private readonly seats = new Set<Seat>()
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
  /** Someone new has no picture yet, so the next round doesn't wait. */
  private newcomer = false
  /** When the next Pixel at ease gets its turn. */
  private turn = 0
  private readonly redrawAll = () => this.redraw()
  private readonly stopCalm: () => void
  /** Turning a phone or moving to another screen can change how it shows. */
  private readonly resized = () => {
    let any = false
    for (const seat of this.seats) any = seat.size() || any
    if (!any) return
    this.newcomer = true
    this.wake()
  }
  private readonly smooth: Smooth

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    onGraphics?: (usable: boolean) => void
  ) {
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.setPixelRatio(1)
    renderer.setSize(SHEET.width, SHEET.height, false)
    renderer.autoClear = false
    this.smooth = new Smooth(renderer)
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
    this.stopCalm = onCalm(this.redrawAll)
    window.addEventListener("resize", this.resized)
    const sheet = renderer.domElement
    sheet.addEventListener("webglcontextlost", () => onGraphics?.(false))
    sheet.addEventListener("webglcontextrestored", () => {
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
    this.stopCalm()
    window.removeEventListener("resize", this.resized)
    this.smooth.dispose()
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
    await this.smooth.compile(this.scene, this.camera)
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
      // Whole lists arrive at once, so they wait to share one sheet.
      this.newcomer = true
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
        else seat.stop()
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
    if (now - this.last < rest && !this.newcomer) return this.wake()
    this.newcomer = false
    if (this.due < Infinity)
      this.late += ((now > this.due + LATE ? 1 : 0) - this.late) * 0.1
    // After a rest there is nothing to go by yet.
    noteLate(this.due < Infinity ? this.late : 0, now)
    this.due = Infinity
    this.last = now
    let next = NEVER
    let stills = 0
    // Out of sight, they still need the one picture they scroll in with.
    const all = [...this.seats]
    const hidden = all.filter((seat) => !seat.visible && seat.blank)
    for (const seat of [...all.filter((seat) => seat.visible), ...hidden]) {
      // A new head takes a while to build, so a grid of them fills in turns.
      if (seat.unseen) {
        if (stills >= TOGETHER && this.now() - now > ENOUGH) {
          next = 0
          continue
        }
        stills++
      }
      const then = seat.step(now)
      if (seat.visible) next = Math.min(next, then)
    }
    // Last, as drawing one can be what puts it at ease.
    next = Math.min(next, this.takeTurns(all, now))
    this.handOver()
    this.cost += (this.now() - now - this.cost) * 0.2
    if (next <= BEAT + EARLY) {
      const rest = Math.max(next, this.pause())
      this.due = now + rest
      this.sleep(now + rest - EARLY - this.now())
    } else if (next < Infinity) this.sleep(next)
  }

  /** Lets the Pixels at ease do something, one at a time, and blink. */
  private takeTurns(all: Seat[], now: number): Next {
    if (isCalm() || idleMode === "off") return NEVER
    const free = all.filter((seat) => seat.atEase)
    if (!free.length) return NEVER
    let next: Next = NEVER
    this.turn ||= now + between(LULL) / 3
    if (free.some((seat) => seat.moving)) this.turn = now + between(LULL)
    else if (now >= this.turn) {
      this.turn = now + between(LULL)
      // Whoever has waited longest is next.
      const seat = free
        .filter((seat) => !seat.covered)
        .sort((a, b) => a.turned - b.turned)[0]
      if (seat) {
        seat.takeTurn(now)
        next = 0
      }
    }
    for (const seat of free) next = Math.min(next, seat.blinks(now))
    return Math.min(next, this.turn - now)
  }

  /** The nearest Pixel at ease looks over at one that starts on something. */
  notice(busy: Seat, now: number) {
    if (isCalm() || idleMode === "off") return
    const middle = ({ canvas }: Seat) => {
      const { x, y, width, height } = canvas.getBoundingClientRect()
      return [x + width / 2, y + height / 2]
    }
    const free = [...this.seats].filter((seat) => seat !== busy && seat.atEase)
    if (!free.length || free.some((seat) => seat.moving)) return
    const [x, y] = middle(busy)
    const [first] = free
      .map((seat) => {
        const at = middle(seat)
        const [dx, dy] = [x - at[0], y - at[1]]
        return { seat, dx, dy, far: Math.hypot(dx, dy) }
      })
      .sort((a, b) => a.far - b.far)
    const { seat, dx, dy, far } = first
    if (!far || far > NEAR || seat.covered) return
    seat.takeTurn(now, glanceAt(dx / far, dy / far))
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
    // A renderer that has yet to draw, or lost its card, clears to solid black.
    renderer.setClearColor(0x000000, 0)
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
      this.smooth.render(scene, camera, x, y, w, h)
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

  /** Draws Pixel at ease straight away. Rounds never leave shots waiting. */
  picture(wish: PixelWish): string | undefined {
    if (this.lost) return undefined
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(wish.width * PICTURE)
    canvas.height = Math.round(wish.height * PICTURE)
    this.rest(wish, canvas)
    this.handOver()
    return this.lost ? undefined : canvas.toDataURL("image/png")
  }

  /** Draws Pixel at ease, or as far as it has got with `now`. */
  rest(wish: PixelWish, canvas: HTMLCanvasElement, now?: AtEase) {
    const { model, stage } = this.extra()
    const at = now?.frame ?? restingFrame(wish)
    model.setLook(wish.path, wish.color, wish.outfit)
    model.setFace(
      faceFor(now?.mood ?? wish.mood, now?.mouth),
      1 - (now?.shut ?? 0),
      canvas.width,
      now?.over && ((ctx) => now.over?.(ctx, 1))
    )
    model.settle()
    stage.frame(undefined, at.x)
    const { scene, t = 0, k } = now?.toy ?? {}
    const shown = stage.play(scene, t, 0, { base: at, from: at, k })
    stage.look(BOLD)
    const { hat } = model
    this.aimSquare(CLOSE + hat, MIDDLE, heightAtEase(at) + hat / 2)
    this.shoot(model, canvas)
    return shown
  }
}

/** One Pixel on the page. */
class Seat {
  visible = true
  stale = true
  /** There is nothing on its canvas yet. */
  blank = true
  private player?: Player
  private body?: Body
  /** Drops the player once Pixel has put its things away. */
  private until = Infinity
  /** When the last picture was drawn, and on which beat. */
  private at = 0
  private beat = -1
  /** What it is up to while at ease, since when, and how it stands. */
  private doing?: { move: Move; since: number; at?: AtEase }
  /** How many turns it has had, and when the last one was. */
  private turns = 0
  turned = Math.random() - 1
  private blinkAt = 0

  constructor(
    private readonly studio: Studio,
    readonly canvas: HTMLCanvasElement,
    private wish: PixelWish
  ) {
    this.size()
    this.set(wish, performance.now() / 1000)
  }

  /** Fits the canvas to the wish and the screen. Returns whether that cleared it. */
  size() {
    const { canvas, wish } = this
    const scale = Math.min(SHARPEST, window.devicePixelRatio || 1)
    const w = Math.round(wish.width * scale)
    const h = Math.round(wish.height * scale)
    if (canvas.width === w && canvas.height === h) return false
    canvas.width = w
    canvas.height = h
    this.blank = true
    this.stale = true
    return true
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
      if (!this.player && !this.blank) this.studio.notice(this, now)
      this.until = Infinity
      this.player ??= new Player(
        this.studio,
        this.doing?.at ?? {
          frame: restingFrame(wish),
          mood: wish.mood,
          shut: 0,
        },
        wish
      )
      this.doing = undefined
      this.player.play(activityById(wish.activity), now)
    } else if (this.player && this.until === Infinity) {
      this.until = now + BLEND
      this.player.play(undefined, now)
    }
  }

  /** Nothing to do, and free to move about. */
  get atEase() {
    const { wish } = this
    return (
      this.visible &&
      !this.blank &&
      !this.player &&
      !this.body &&
      !wish.still &&
      wish.mood === "happy" &&
      wish.width >= TINY
    )
  }
  get moving() {
    return !!this.doing && this.doing.move !== BLINKING
  }
  /** Something is on top of it, such as New agent on a phone. */
  get covered() {
    const box = this.canvas.getBoundingClientRect()
    const top = document
      .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      ?.closest("[role=dialog]")
    return !!top && !top.contains(this.canvas)
  }
  /** Back to how it stands, for when it is next seen. */
  stop() {
    if (!this.doing) return
    this.doing = undefined
    this.stale = true
  }
  takeTurn(now: number, move = moveFor(this.wish.seed ?? 0, this.turns++)) {
    this.doing = { move, since: now }
    this.turned = now
  }

  /** Blinks when it is time to. Returns the seconds until then. */
  blinks(now: number): Next {
    if (this.doing) return NEVER
    this.blinkAt ||= now + between(BLINKS)
    if (now < this.blinkAt) return this.blinkAt - now
    this.blinkAt = now + between(BLINKS)
    this.doing = { move: BLINKING, since: now }
    return 0
  }

  /** Holding still, but yet to be drawn as it should be. */
  get unseen() {
    return this.stale && !this.player && !this.body
  }

  play(motion: ChatEmoteMotion | "squash") {
    this.body?.play(motion)
  }

  /** Draws whatever has changed. */
  step(now: number): Next {
    const { wish, studio, canvas } = this
    // Small ones all move on the same beat, with nothing to draw in between.
    const beat = Math.floor((now + EARLY) / BEAT)
    const left = (beat + 1) * BEAT - now
    const { doing } = this
    const small = this.player
      ? wish.width <= SMALL
      : !!doing && wish.width <= SMALL_AT_EASE
    if (small && !this.stale && beat === this.beat) return left
    this.beat = beat
    this.blank = false
    const dt = Math.min(0.1, now - this.at)
    this.at = now
    if (this.body) return this.body.step(now, dt, canvas, this.refresh())
    if (this.player) {
      if (now < this.until && !(isCalm() && this.until < Infinity)) {
        const next = this.player.step(now, dt, wish, canvas, this.refresh())
        return small ? Math.max(next, left) : next
      }
      this.player.dispose()
      this.player = undefined
      this.until = Infinity
      this.stale = true
    }
    if (doing && this.atEase && !isCalm()) {
      const t = now - doing.since
      if (t < doing.move.seconds) {
        this.refresh()
        const at = moving(doing.move, wish.seed ?? 0, t)
        const frame = studio.rest(wish, canvas, at)
        doing.at = { ...at, frame }
        return small ? left : 0
      }
    }
    if (doing) {
      this.doing = undefined
      // A move ends in a blink of its own.
      this.blinkAt = now + between(BLINKS)
      this.stale = true
    }
    if (this.refresh()) studio.rest(wish, canvas)
    return NEVER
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

/** How Pixel stands with nothing to do, in the mood that was asked for. */
const restingFrame = ({ mood, seed = 0 }: PixelWish): Frame =>
  mood === "happy" ? atEase(seed) : feltAs(mood)
/** How Pixel stands to go with a feeling, so its arms agree with its face. */
function feltAs(mood: string): Frame {
  const arms = armPoseFor(mood, false)
  if (arms === "up") return frame({ la: 34, ra: 34, lf: 0.05, rf: 0.05 })
  if (arms === "droop") {
    const hang = { la: -70, ra: -70, lf: 0.05, rf: 0.05 }
    return frame({ ...hang, lean: -2, nod: 4, squash: 0.04 })
  }
  // A hand to the chin, thinking it over.
  if (arms === "chin") return frame({ ra: -160, rf: 0.7, nod: 2 })
  return frame({})
}

/** Pixel acting something out with its props. */
class Player {
  private readonly model = new PixelModel(512)
  private readonly stage = new Stage(this.model)
  private activity?: Activity
  private began = 0
  private from?: Frame
  private units = CLOSE
  private wasUnits = CLOSE
  /** 0 up close, 1 with room for props. */
  private back = 0
  private wasBack = 0
  private mood = ""
  private nextMood = ""
  private changed = -1
  private last: Frame
  /** What was on its face, which goes as it gets to work. */
  private over: AtEase["over"]

  /** `was` is how Pixel looked just before it got to work. */
  constructor(
    private readonly studio: Studio,
    was: AtEase,
    wish: PixelWish
  ) {
    studio.add(this.model)
    this.last = was.frame
    this.over = was.over
    this.mood = this.nextMood = was.mood
    // It comes from standing at ease.
    this.model.setLook(wish.path, wish.color, wish.outfit)
    this.stage.frame(undefined, was.frame.x)
    const { scene, t = 0, k } = was.toy ?? {}
    this.stage.play(scene, t, 0, { base: was.frame, from: was.frame, k })
  }

  play(activity: Activity | undefined, now: number) {
    if (this.began && activity === this.activity) return
    this.from = this.last
    this.stage.leave()
    this.wasUnits = this.units
    this.wasBack = this.back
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
    const still = isCalm()
    if (still && !stale) return NEVER
    const age = now - this.began
    let t = activity?.kind === "working" ? calmClock(age) : age
    if (still) t = activity?.still ?? activity?.once ?? 1.2
    const k = still ? 1 : smoothstep(age, 0, BLEND)

    // A new expression arrives behind a quick blink, so faces never flick.
    const wants = activity?.mood ?? wish.mood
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
    if (k >= 1) this.over = undefined
    const { over } = this
    model.setFace(
      faceFor(this.mood),
      1 - Math.max(blink, swap),
      canvas.width,
      over && ((ctx) => over(ctx, 1 - k))
    )

    const base = activity?.at(t) ?? restingFrame(wish)
    stage.frame(activity?.scene, base.x, k)
    this.last = stage.play(activity?.scene, t, still ? 0 : dt, {
      live: !still,
      k,
      base,
      from: this.from,
    })
    stage.look(BOLD)
    // Step back to make room for the props, and in again afterwards.
    this.units = lerp(this.wasUnits, activity ? WIDE : CLOSE, k)
    const back = (this.back = lerp(this.wasBack, activity ? 1 : 0, k))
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
  /** Its last picture before it stopped moving is on the page. */
  private settled = false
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
    const still = isCalm()
    const easy = EASY.has(wish.mood)
    const resting = now - this.stirred > (easy ? SETTLES_AT_EASE : SETTLES)
    const stopped = still || (resting && easy)
    const blinkAt = now % 5.3
    const blink = stopped ? 0 : Math.max(0, 1 - Math.abs(blinkAt - 3.1) / 0.09)
    if (stopped && this.settled && !stale) return NEVER
    this.settled = stopped
    // While it feels something, blinks carry on with the rest standing still.
    if (!stopped && resting && !blink && !stale)
      return Math.max(0.05, (3.01 - blinkAt + 5.3) % 5.3)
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
    const input = {
      pose,
      bob: this.clock,
      habits: !figure.yaw && !easy,
      canLook: true,
    }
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
    const { width, height } = wish
    const units = height / figure.scale
    studio.aim(
      units,
      (width / 2 - figure.x) / figure.scale,
      (figure.ground - height / 2) / figure.scale
    )
    studio.aspect(width / height)
    studio.shoot(model, canvas, true)
    return stopped ? NEVER : 0
  }

  dispose() {
    this.studio.remove(this.model)
    this.model.dispose()
  }
}
