import * as THREE from "three"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { type Frame, frame, mixFrames } from "./frames"
import type { PixelModel, Touch } from "./model"

/**
 * Things for Pixel to do in real 3D. A scene is a few solid objects standing
 * in the same space as Pixel, with true depth and shadows. Its paws are placed
 * at points on those objects, and an object only moves because a paw moves it.
 *
 * Pixel stands at the origin facing +z. "r" is the paw on the +x side.
 */
type Act = {
  body?: Partial<Frame>
  l?: Touch
  r?: Touch
  /** Slides the painted face toward what Pixel is looking at. */
  gaze?: [x: number, y: number]
}
type View = {
  /** Degrees Pixel's whole world is turned, and tipped toward us. */
  turn: number
  tilt: number
  /** The middle of the picture, and how much fits across it. */
  focus: [number, number, number]
  units: number
}
/** What fits across the picture. The same everywhere, so Pixel never changes size. */
export const STEADY = 172
export type Scene = {
  group: THREE.Group
  view: View
  /** Everything as it is `t` seconds in. Any moment can be drawn by itself. */
  at: (t: number, dt: number) => Act
  /**
   * Scenes with the same main prop, and the icon that tells them apart. The
   * prop stays where it is when one follows the other; only the icon changes.
   */
  kit?: { id: string; icons: THREE.Object3D[] }
  /** Other Pixels in the scene, which need the same settings as the first. */
  others?: PixelModel[]
}
export type SceneMaker = (m: PixelModel) => Scene

// ── Building blocks ──────────────────────────────────────────────────────
/** One small set of colours for every object. Only SUNNY means "needs you". */
export const TINT = {
  wood: "#f2c894",
  shell: "#fff1dc",
  paper: "#fffaf0",
  coral: "#ff8a73",
  red: "#ff6f61",
  indigo: "#7c8bd9",
  haze: "#c9d0f5",
  lilac: "#c3b1fb",
  green: "#3fc48a",
  gold: "#ffc98a",
  sunny: "#ffc83d",
  sky: "#8fc9ff",
  ink: "#14213a",
}

export const v3 = (x: number, y: number, z: number) =>
  new THREE.Vector3(x, y, z)
export const box = (w: number, h: number, d: number, r = 2) =>
  new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2.05, h / 2.05, d / 2.05))
export const rod = (r: number, len: number) =>
  new THREE.CapsuleGeometry(r, len, 8, 20)
export const ball = (r: number) => new THREE.SphereGeometry(r, 28, 20)
export const put = <T extends THREE.Object3D>(
  o: T,
  x: number,
  y: number,
  z: number
) => {
  o.position.set(x, y, z)
  return o
}

/** Something in the air, which would only smudge the head with its shadow. */
export function airborne<T extends THREE.Object3D>(o: T) {
  o.traverse((part) => (part.castShadow = false))
  return o
}

/** Narrows a shape toward its top, the way a keycap or a stand is moulded. */
export function taper(geo: THREE.BufferGeometry, amount: number) {
  geo.computeBoundingBox()
  const { min, max } = geo.boundingBox!
  const pos = geo.getAttribute("position")
  for (let i = 0; i < pos.count; i++) {
    const up = (pos.getY(i) - min.y) / (max.y - min.y)
    const k = 1 - amount * up
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k)
  }
  geo.computeVertexNormals()
  return geo
}

/** A plump cushion of a box. Higher `n` is squarer. */
export function plump(w: number, h: number, d: number, n = 3) {
  const geo = new THREE.SphereGeometry(1, 56, 36)
  const pos = geo.getAttribute("position")
  for (let i = 0; i < pos.count; i++) {
    const p = [pos.getX(i), pos.getY(i), pos.getZ(i)]
    const size = p.reduce((sum, v) => sum + Math.abs(v) ** n, 0) ** (1 / n)
    pos.setXYZ(
      i,
      (p[0] / size / 2) * w,
      (p[1] / size / 2) * h,
      (p[2] / size / 2) * d
    )
  }
  geo.computeVertexNormals()
  return geo
}

/** A thick cut-out with rounded edges. */
export function cutout(shape: THREE.Shape, depth: number, edge = 2) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth - edge * 2,
    bevelEnabled: true,
    bevelSize: edge,
    bevelThickness: edge,
    bevelSegments: 5,
    curveSegments: 20,
  })
  geo.translate(0, 0, edge - depth / 2)
  return geo
}

/** A round bar between two points. */
export function strut(
  m: PixelModel,
  from: THREE.Vector3,
  to: THREE.Vector3,
  r: number,
  color: string,
  outlined = true
) {
  const geo = rod(r, from.distanceTo(to))
  const o = outlined ? m.softPart(geo, color) : m.propPart(geo, color, false)
  o.position.copy(from).add(to).multiplyScalar(0.5)
  o.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize())
  return o
}
const UP = new THREE.Vector3(0, 1, 0)

/** The soft patch of shade under something standing on the ground. */
export function shade(x: number, z: number, rx: number, rz: number) {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshBasicMaterial({
      color: "#000",
      opacity: 0.2,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    })
  )
  mesh.userData.own = true
  mesh.rotation.x = -Math.PI / 2
  mesh.renderOrder = -1
  mesh.scale.set(rx, rz, 1)
  return put(mesh, x, 0.05, z)
}

/** Ink on a flat surface, drawn on as something moves across it. */
export function inkSheet(w: number, h: number) {
  const canvas = document.createElement("canvas")
  const px = 6
  canvas.width = w * px
  canvas.height = h * px
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })
  )
  mesh.userData.own = true
  const ctx = canvas.getContext("2d")!
  return {
    mesh,
    /** Clears the sheet and draws again, measured from its middle, y up. */
    draw(paint: (ctx: CanvasRenderingContext2D) => void) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(px, 0, 0, -px, canvas.width / 2, canvas.height / 2)
      ctx.lineCap = "round"
      ctx.lineJoin = "round"
      // Whatever the drawing clips to must not carry over to the next one.
      ctx.save()
      paint(ctx)
      ctx.restore()
      map.needsUpdate = true
    },
  }
}

// ── Paws ─────────────────────────────────────────────────────────────────
type Aim = [number, number, number]
/** The tip of a paw resting on a point. `aim` is the way the forearm points. */
export const touch = (
  at: THREE.Vector3,
  [x, y, z]: Aim,
  more: Omit<Touch, "at" | "along"> = {}
): Touch => ({ at: at.clone(), along: v3(x, y, z).normalize(), ...more })
/**
 * A paw pressing down on a point with its underside, the way a hand rests on a
 * key. The arm stays above whatever it is pressing.
 */
export const press = (
  at: THREE.Vector3,
  aim: Aim,
  more?: Omit<Touch, "at" | "along">
) => {
  const t = touch(at, aim, more)
  t.at.y += 5 + 2.4 * Math.hypot(t.along.x, t.along.z)
  t.at.addScaledVector(t.along, 5)
  return t
}
/** A paw closed around a point, so what it holds passes through the paw. */
export const grip = (
  at: THREE.Vector3,
  aim: Aim,
  more?: Omit<Touch, "at" | "along">
) => {
  const t = touch(at, aim, more)
  t.at.addScaledVector(t.along, 6)
  return t
}
/** Part-way from one paw position to another, lifting `hop` on the way. */
export const between = (a: Touch, b: Touch, k: number, hop = 0): Touch => ({
  at: a.at
    .clone()
    .lerp(b.at, k)
    .setY(
      THREE.MathUtils.lerp(a.at.y, b.at.y, k) + hop * Math.sin(Math.PI * k)
    ),
  along: a.along.clone().lerp(b.along, k).normalize(),
  w: THREE.MathUtils.lerp(a.w ?? 1, b.w ?? 1, k),
})

// ── Stage ────────────────────────────────────────────────────────────────
const PLAIN_VIEW: View = {
  turn: 0,
  tilt: 0,
  focus: [0, 54, 0],
  units: STEADY,
}
/** The gallery's cameras show this many units, centred here. */
const SHOT = { units: 146, x: 3, y: 54 }

/** Runs one Pixel through any number of scenes, building each when needed. */
export class Stage {
  private readonly scenes = new Map<SceneMaker, Scene>()
  /** Where things belong while they grow in. */
  private readonly places = new Map<THREE.Object3D, THREE.Vector3>()

  /** Things put out of sight while another scene has the same ones. */
  private readonly hidden: THREE.Object3D[] = []
  /** Where Pixel's world stands: tilt, turn, scale and position. */
  private place?: number[]
  /** What the last scene was up to, for as long as it takes to put away. */
  private now?: { scene?: Scene; l?: Touch; r?: Touch; grown: number }
  private old?: Stage["now"] & { place?: number[] }

  constructor(readonly model: PixelModel) {}

  /** Call before something else is played, so this one ends smoothly. */
  leave() {
    this.old = this.now && { ...this.now, place: this.place }
  }

  /** Shrinks or grows a scene, each thing where it belongs. */
  private grow({ group }: Scene, size: number) {
    const grown = Math.max(0.001, size)
    group.visible = true
    group.scale.setScalar(grown)
    if (grown === 1) return
    for (const o of group.children) {
      this.places.set(o, o.position.clone())
      o.position.divideScalar(grown)
    }
  }

  scene(make: SceneMaker) {
    let s = this.scenes.get(make)
    if (!s) {
      s = make(this.model)
      this.scenes.set(make, s)
      this.model.root.add(s.group)
    }
    return s
  }

  /**
   * Draws a moment. `k` brings a scene in: things grow as the paws reach out,
   * once those of the scene it left are being put away.
   * Returns the body's frame, to blend the next pose from.
   */
  play(
    make: SceneMaker | undefined,
    t: number,
    dt: number,
    {
      live = false,
      k = 1,
      base = {} as Partial<Frame>,
      from = undefined as Frame | undefined,
    }
  ) {
    const { model } = this
    const scene = make && this.scene(make)
    for (const s of this.scenes.values()) s.group.visible = false
    for (const [o, at] of this.places) o.position.copy(at)
    this.places.clear()
    for (const o of this.hidden) o.visible = true
    this.hidden.length = 0
    const act: Act = scene?.at(t, dt) ?? {}
    const old = k < 1 ? this.old : undefined
    const before = old?.scene !== scene ? old?.scene : undefined
    const { smoothstep } = THREE.MathUtils
    const grown = before ? smoothstep(k, 0.35, 1) : k
    const same = !!scene?.kit && scene.kit.id === before?.kit?.id
    if (before && same)
      for (const o of before.group.children)
        if (o.visible && !before.kit!.icons.includes(o)) {
          o.visible = false
          this.hidden.push(o)
        }
    if (before) this.grow(before, old!.grown * (1 - smoothstep(k, 0, 0.6)))
    if (scene) this.grow(scene, same ? old!.grown : grown)
    if (same)
      for (const icon of scene!.kit!.icons)
        icon.scale.multiplyScalar(Math.max(0.001, smoothstep(k, 0.35, 1)))
    let f = frame({ ...base, ...act.body })
    if (act.gaze) [f.gx, f.gy] = act.gaze
    if (from && k < 1) f = mixFrames(from, f, k)
    const ease = (to?: Touch) => to && { ...to, w: (to.w ?? 1) * k }
    const drop = (to?: Touch) => to && { ...to, w: (to.w ?? 1) * (1 - k) }
    const held = (...all: (Touch | undefined)[]) => all.filter((to) => !!to)
    const [l, r] = [ease(act.l), ease(act.r)]
    this.now = { scene, l, r, grown: same ? old!.grown : grown }
    model.setGaze(f.gx, f.gy)
    model.pose(
      {
        l: { a: f.la, f: f.lf, b: f.lb },
        r: { a: f.ra, f: f.rf, b: f.rb },
        fl: f.fl,
        fr: f.fr,
        body: {
          jump: f.jump,
          squash: f.squash + (live ? 0.008 * Math.sin(t * 1.6) : 0),
          lean: f.lean,
          shift: f.shift,
          look: 0,
        },
      },
      {
        yaw: f.turn,
        nod: f.nod,
        roll: 0,
        dt,
        time: live && !scene ? t : 0,
        reach: { l: f.lh, r: f.rh },
        touch: { l: held(drop(old?.l), l), r: held(drop(old?.r), r) },
        sit: f.sit,
      }
    )
    return f
  }

  /**
   * Arranges Pixel's world to suit the gallery's fixed cameras, coming from
   * where the scene it left was seen by `k`.
   */
  frame(make: SceneMaker | undefined, x = 0, k = 1) {
    const { root } = this.model
    const view = make ? this.scene(make).view : PLAIN_VIEW
    const scale = SHOT.units / view.units
    const { degToRad, lerp } = THREE.MathUtils
    const was = k < 1 ? this.old?.place : undefined
    const place = [view.tilt, view.turn, scale, ...view.focus, x].map((to, i) =>
      was ? lerp(was[i], to, k) : to
    )
    this.place = place
    const [tilt, turn, size, fx, fy, fz, dx] = place
    root.rotation.set(degToRad(tilt), degToRad(turn), 0)
    root.scale.setScalar(size)
    root.position.set(fx, fy, fz).multiplyScalar(-size)
    root.position.applyEuler(root.rotation)
    root.position.x += SHOT.x + dx * size
    root.position.y += SHOT.y
  }

  /**
   * Outline width as it should look in the picture, whatever the scale. A
   * `tinted` one takes after what it goes round, and needs no help on dark.
   */
  look(line: number, dark: boolean, tinted = false) {
    const others = [...this.scenes.values()].flatMap((s) => s.others ?? [])
    for (const m of [this.model, ...others]) {
      m.setLine(line / this.model.root.scale.x)
      m.setDark(dark && !tinted)
      m.setTinted(tinted)
    }
  }

  dispose() {
    for (const { group, others } of this.scenes.values()) {
      for (const o of others ?? []) o.dispose()
      group.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return
        o.geometry.dispose()
        if (!o.userData.own) return
        const skin = o.material as THREE.MeshBasicMaterial
        skin.map?.dispose()
        skin.dispose()
      })
    }
    this.model.dispose()
  }
}
