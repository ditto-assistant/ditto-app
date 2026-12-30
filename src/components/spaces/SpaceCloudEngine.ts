import {
  type CloudLayout,
  neighbourInDirection,
  PITCH,
  type Point,
  ROW,
} from "./spaceCloudLayout"

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value))

/** Radius of a bubble at zoom 1; matches .space-cloud-face. */
const RADIUS = 36
/** Zooming in past this starts to open the highlighted Space. */
const OPENING_ZOOM = 1.85
const OPEN_ZOOM = 2.6
/** The bubbles start to shrink towards the edge from here (0 middle, 1 edge):
    early when there are more than fit, only at the edge when all of them do. */
const LENS_KNEE = 0.52
const LENS_KNEE_WHOLE = 0.94

interface Bubble {
  id: string
  group: string
  element: HTMLElement
  face: HTMLElement
  label: HTMLElement
  /** Where it is, and where it is going, in the cloud's own coordinates. */
  at: Point
  target: Point
  shown: number
  targetShown: number
  fresh: boolean
  /** Where it was last painted. */
  x: number
  y: number
  radius: number
  labelBox?: [x: number, y: number, width: number, height: number]
}

interface Heading {
  group: string
  element: HTMLElement
  width: number
}

export interface SpaceCloudHost {
  sky: HTMLElement
  canvas: HTMLCanvasElement
  crown: () => HTMLElement | undefined
  phone: () => boolean
  /** No gliding: reduced motion. */
  still: () => boolean
  onHighlight: (id: string) => void
  onOpen: (id: string) => void
  onDragStart: () => void
}

/**
 * Moves, scales and paints the cloud. The dialog owns what exists and what is
 * highlighted; this owns where it is on screen, sixty times a second, so none
 * of that goes through signals.
 */
export class SpaceCloudEngine {
  private bubbles = new Map<string, Bubble>()
  private headings: Heading[] = []
  private visibleHeadings = new Set<string>()
  private places: ReadonlyMap<string, Point> = new Map()
  private lines: [child: string, parent: string][] = []
  private lineStrength = 0
  private clouds = true
  private highlighted: string | undefined
  /** The camera follows the middle: whatever is there is highlighted. */
  private centring = false
  private opening = false
  private camera = { x: 0, y: 0, zoom: 1 }
  private aim = { x: 0, y: 0, zoom: 1 }
  private velocity: Point = [0, 0]
  private bounds: [number, number, number, number] = [0, 0, 0, 0]
  private startZoom = 1
  private minZoom = 0.4
  private fitsWhole = false
  private width = 0
  private height = 0
  private frame = 0
  private frameAt = 0
  private zoomedAt = 0
  private pointers = new Map<number, Point>()
  private press: { at: Point; moved: boolean } | undefined
  private movedAt = 0
  private liftedAt = -Infinity
  private hover: { at: Point; time: number; timer: number } | undefined
  private colors = { cloud: "", line: "" }
  private readonly listeners = new AbortController()

  constructor(private readonly host: SpaceCloudHost) {
    this.listen()
  }

  destroy(): void {
    this.listeners.abort()
    cancelAnimationFrame(this.frame)
    window.clearTimeout(this.hover?.timer)
    this.frame = -1
  }

  /** A click that only echoes a tap or drag handled here. Assistive technology
      clicks without a pointer. */
  get handledClick(): boolean {
    return performance.now() - this.liftedAt < 400
  }

  get aspect(): number {
    return this.height ? clamp(this.width / this.height, 0.6, 1.8) : 1
  }

  measure(): boolean {
    const { sky } = this.host
    const changed =
      this.width !== sky.clientWidth || this.height !== sky.clientHeight
    this.width = sky.clientWidth
    this.height = sky.clientHeight
    return changed
  }

  /** Give the engine the elements on the page and where each belongs. */
  arrange(layout: CloudLayout, options: { clouds: boolean }): void {
    const still = this.host.still()
    this.places = layout.places
    this.clouds = options.clouds
    this.visibleHeadings = new Set(layout.headings)
    const seen = new Set<string>()
    for (const element of this.host.sky.querySelectorAll<HTMLElement>(
      "[data-space-bubble]"
    )) {
      const id = element.dataset.spaceBubble ?? ""
      seen.add(id)
      let bubble = this.bubbles.get(id)
      if (!bubble || bubble.element !== element) {
        const face = element.querySelector<HTMLElement>(".space-cloud-face")
        const label = element.querySelector<HTMLElement>(".space-cloud-name")
        if (!face || !label) continue
        bubble = {
          id,
          group: element.dataset.spaceGroup ?? "",
          element,
          face,
          label,
          at: [0, 0],
          target: [0, 0],
          shown: 0,
          targetShown: 0,
          fresh: true,
          x: 0,
          y: 0,
          radius: 0,
        }
        this.bubbles.set(id, bubble)
      }
      const place = this.places.get(id)
      bubble.targetShown = place ? 1 : 0
      if (place) {
        bubble.target = place
        if (bubble.fresh || still) bubble.at = [...place]
        bubble.fresh = false
      }
      if (still) bubble.shown = bubble.targetShown
    }
    for (const id of this.bubbles.keys())
      if (!seen.has(id)) this.bubbles.delete(id)
    this.headings = [
      ...this.host.sky.querySelectorAll<HTMLElement>("[data-space-heading]"),
    ].map((element) => ({
      group: element.dataset.spaceHeading ?? "",
      element,
      width: element.offsetWidth,
    }))
    this.fit()
    this.wake()
  }

  private fit(): void {
    const points = [...this.places.values()]
    const xs = points.map((point) => point[0])
    const ys = points.map((point) => point[1])
    this.bounds = points.length
      ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      : [0, 0, 0, 0]
    if (!this.width || !this.height) return
    const width = this.bounds[2] - this.bounds[0] + PITCH
    const height = this.bounds[3] - this.bounds[1] + PITCH * 1.3
    // The crown keeps the right edge of a phone to itself.
    const room = this.width - (this.host.phone() ? 44 : 0)
    const fit = (slack: number) =>
      Math.min((room * slack) / width, (this.height * slack) / height)
    this.fitsWhole = fit(1) > 0.8
    this.startZoom = this.fitsWhole
      ? Math.min(1.4, fit(0.98))
      : clamp(fit(1.2), this.host.phone() ? 0.68 : 0.7, 1.4)
    this.minZoom = Math.min(this.startZoom, fit(0.92))
  }

  /** Look at a Space, leaning towards a second one worth seeing. */
  lookAt(id: string | undefined, also?: string): void {
    const place = id ? this.places.get(id) : undefined
    this.velocity = [0, 0]
    if (!place || this.fitsWhole || !this.clouds) {
      this.aim = {
        x: (this.bounds[0] + this.bounds[2]) / 2,
        y: (this.bounds[1] + this.bounds[3]) / 2 + 8,
        zoom: this.startZoom,
      }
    } else {
      this.aim = { x: place[0], y: place[1], zoom: this.startZoom }
      const other = also ? this.places.get(also) : undefined
      if (other) {
        this.aim.x += (other[0] - place[0]) * 0.5
        this.aim.y += (other[1] - place[1]) * 0.5
      }
    }
    if (this.host.still()) this.camera = { ...this.aim }
    this.wake()
  }

  /** Start close to a Space and pull back, as if leaving it. */
  pullBackFrom(id: string | undefined): void {
    const place = id ? this.places.get(id) : undefined
    for (const bubble of this.bubbles.values()) {
      bubble.at = [...bubble.target]
      bubble.shown = bubble.targetShown
    }
    this.camera = place
      ? { x: place[0], y: place[1], zoom: 3.2 }
      : { ...this.aim }
    this.wake()
  }

  jumpToAim(): void {
    this.camera = { ...this.aim }
    for (const bubble of this.bubbles.values()) {
      bubble.at = [...bubble.target]
      bubble.shown = bubble.targetShown
    }
    this.wake()
  }

  highlight(
    id: string | undefined,
    lines: [child: string, parent: string][]
  ): void {
    if (id !== this.highlighted) this.lineStrength = this.host.still() ? 1 : 0
    this.highlighted = id
    this.lines = lines
    this.wake()
  }

  /** Bring a Space found without the pointer into comfortable view. */
  reveal(id: string): void {
    this.centring = false
    const place = this.places.get(id)
    if (!place) return
    const x =
      ((place[0] - this.aim.x) * this.aim.zoom) / Math.max(1, this.width / 2)
    const y =
      ((place[1] - this.aim.y) * this.aim.zoom) / Math.max(1, this.height / 2)
    if (Math.hypot(x, y) > 0.5) {
      this.aim.x = place[0]
      this.aim.y = place[1]
      this.velocity = [0, 0]
      if (this.host.still()) this.camera = { ...this.aim }
    }
    this.wake()
  }

  neighbour(id: string, dx: number, dy: number): string | undefined {
    return neighbourInDirection(this.places, id, dx, dy)
  }

  stopCentring(): void {
    this.centring = false
  }

  /** Where a bubble is on the page, for the colour that opens from it. */
  bubbleOnPage(
    id: string
  ): { x: number; y: number; radius: number } | undefined {
    const bubble = this.bubbles.get(id)
    if (!bubble || bubble.shown < 0.5 || !this.width) return undefined
    const box = this.host.sky.getBoundingClientRect()
    return {
      x: box.left + bubble.x,
      y: box.top + bubble.y,
      radius: bubble.radius,
    }
  }

  /** The switch was held back (an unsaved draft): let go of the bubble. */
  release(): void {
    this.opening = false
    this.aim.zoom = Math.min(this.aim.zoom, OPENING_ZOOM - 0.05)
    this.wake()
  }

  zoomBy(factor: number, towards?: string): void {
    if (this.opening) return
    const aim = this.aim
    // The last stretch, which opens a Space, takes a deliberate pull.
    const pull = aim.zoom > OPENING_ZOOM && factor > 1 ? factor ** 0.55 : factor
    this.zoomedAt = performance.now()
    this.velocity = [0, 0]
    const zoom = clamp(aim.zoom * pull, this.minZoom, 2.7)
    const change = zoom / aim.zoom
    if (change > 1) {
      const id = towards ?? this.highlighted ?? this.nearest()?.id
      const place = id ? this.places.get(id) : undefined
      if (id && place) {
        if (id !== this.highlighted) this.host.onHighlight(id)
        const share = Math.min(1, (1 - 1 / change) * 1.7)
        aim.x += (place[0] - aim.x) * share
        aim.y += (place[1] - aim.y) * share
      }
    } else if (change < 1) {
      const share = 1 - change
      aim.x += ((this.bounds[0] + this.bounds[2]) / 2 - aim.x) * share
      aim.y += ((this.bounds[1] + this.bounds[3]) / 2 - aim.y) * share
    }
    aim.zoom = zoom
    if (zoom >= OPEN_ZOOM && this.highlighted) {
      this.open(this.highlighted)
      return
    }
    this.wake()
  }

  /** One step of the crown from the keyboard. It never opens a Space. */
  stepZoom(factor: number): void {
    this.zoomBy(Math.min(factor, (OPENING_ZOOM - 0.01) / this.aim.zoom))
  }

  private open(id: string): void {
    if (this.opening) return
    this.opening = true
    this.host.onOpen(id)
  }

  private wake(): void {
    if (this.frame || !this.width) return
    this.colors = {
      cloud: getComputedStyle(this.host.canvas).color,
      line: getComputedStyle(this.host.sky).color,
    }
    this.frameAt = performance.now()
    this.frame = requestAnimationFrame(this.tick)
  }

  private readonly tick = (now: number): void => {
    const elapsed = clamp((now - this.frameAt) / 1000, 0, 0.04)
    this.frameAt = now
    this.frame = 0
    const still = this.host.still()
    const { camera, aim } = this
    const glide = still ? 1 : 1 - Math.exp(-elapsed * 13)
    const settle = still ? 1 : 1 - Math.exp(-elapsed * 11)
    let moving = false
    const apart = (a: number, b: number, tolerance: number) => {
      if (Math.abs(a - b) > tolerance) moving = true
    }
    if (!this.pointers.size) {
      if (this.velocity[0] || this.velocity[1]) {
        aim.x -= (this.velocity[0] * elapsed) / camera.zoom
        aim.y -= (this.velocity[1] * elapsed) / camera.zoom
        const drag = Math.exp(-elapsed * 4.5)
        const slow = (speed: number) =>
          Math.abs(speed * drag) < 8 ? 0 : speed * drag
        this.velocity = [slow(this.velocity[0]), slow(this.velocity[1])]
        moving = true
      }
      aim.x = clamp(aim.x, this.bounds[0], this.bounds[2])
      aim.y = clamp(aim.y, this.bounds[1], this.bounds[3])
      // Let go before it opened: spring back.
      if (aim.zoom > OPENING_ZOOM && !this.opening && now - this.zoomedAt > 420)
        aim.zoom = OPENING_ZOOM
    }
    camera.x += (aim.x - camera.x) * glide
    camera.y += (aim.y - camera.y) * glide
    camera.zoom *= (aim.zoom / camera.zoom) ** glide
    apart(camera.x, aim.x, 0.2)
    apart(camera.y, aim.y, 0.2)
    apart(camera.zoom, aim.zoom, 0.001)
    if (aim.zoom > OPENING_ZOOM && !this.opening) moving = true
    for (const bubble of this.bubbles.values()) {
      bubble.at[0] += (bubble.target[0] - bubble.at[0]) * settle
      bubble.at[1] += (bubble.target[1] - bubble.at[1]) * settle
      bubble.shown += (bubble.targetShown - bubble.shown) * settle
      apart(bubble.at[0], bubble.target[0], 0.2)
      apart(bubble.at[1], bubble.target[1], 0.2)
      apart(bubble.shown, bubble.targetShown, 0.01)
    }
    this.lineStrength = still ? 1 : Math.min(1, this.lineStrength + elapsed * 7)
    if (this.lines.length && this.lineStrength < 1) moving = true
    this.paint()
    if (this.centring) {
      const middle = this.nearest()
      if (middle && middle.id !== this.highlighted)
        this.host.onHighlight(middle.id)
    }
    if (moving && !this.frame) this.frame = requestAnimationFrame(this.tick)
  }

  /** Cloud coordinates to the screen, squeezed towards the edges so far away
      Spaces stay in sight, small. */
  private project(point: Point): [x: number, y: number, scale: number] {
    const { zoom } = this.camera
    const x = (point[0] - this.camera.x) * zoom
    const y = (point[1] - this.camera.y) * zoom
    const far = Math.hypot(
      x / Math.max(40, this.width / 2 - 26),
      y / Math.max(40, this.height / 2 - 30)
    )
    const knee = this.fitsWhole ? LENS_KNEE_WHOLE : LENS_KNEE
    if (far <= knee) return [this.width / 2 + x, this.height / 2 + y, 1]
    const past = (far - knee) / (1 - knee)
    const squeeze = (knee + ((1 - knee) * past) / (1 + past)) / far
    return [
      this.width / 2 + x * squeeze,
      this.height / 2 + y * squeeze,
      Math.max(0.22, (1 + past) ** -1.25),
    ]
  }

  private paint(): void {
    const { zoom } = this.camera
    const progress = clamp(
      (zoom - OPENING_ZOOM) / (OPEN_ZOOM - OPENING_ZOOM),
      0,
      1
    )
    for (const bubble of this.bubbles.values()) {
      const [x, y, lens] = this.project(bubble.at)
      const scale =
        (zoom < 1 ? zoom : zoom ** 0.86) * lens * (0.4 + 0.6 * bubble.shown)
      const lit = bubble.id === this.highlighted
      bubble.x = x
      bubble.y = y
      bubble.radius = scale * RADIUS
      const { element, face, label } = bubble
      element.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`
      element.style.opacity = String(bubble.shown)
      element.style.visibility = bubble.shown < 0.02 ? "hidden" : ""
      element.style.zIndex = lit ? "99" : String(Math.round(lens * 50))
      face.style.transform = `scale(${scale.toFixed(3)})`
      face.style.setProperty(
        "--space-cloud-progress",
        lit && progress > 0 ? `${progress * 100}%` : "100%"
      )
      const width = clamp(PITCH * zoom * lens * 0.97, 72, 150)
      const room = ROW * zoom * lens - bubble.radius * 2
      const legible = lit
        ? clamp((bubble.radius - 10) / 4, 0, 1)
        : clamp((room - 24) / 5, 0, 1)
      bubble.labelBox =
        legible > 0.1 && bubble.targetShown
          ? [
              x - width * 0.42,
              y - bubble.radius,
              width * 0.84,
              bubble.radius * 2 + 34,
            ]
          : undefined
      label.style.width = `${width}px`
      label.style.opacity = String(legible)
      label.style.transform = `translate(${-width / 2}px,${
        bubble.radius * (lit ? 1.2 : 1) + 4
      }px)`
    }
    this.paintHeadings()
    this.paintSky()
    const crown = this.host.crown()
    if (crown) {
      crown.style.setProperty(
        "--space-cloud-crown",
        `${(Math.log(zoom) * 60) % 7}px`
      )
      const turn =
        Math.log(zoom / this.minZoom) / Math.log(OPENING_ZOOM / this.minZoom)
      crown.setAttribute(
        "aria-valuenow",
        String(Math.round(clamp(turn, 0, 1) * 100))
      )
    }
  }

  /** A heading sits over its cloud, and steps aside where it would cover a
      name or another heading. */
  private paintHeadings(): void {
    const drawn: [x: number, y: number, width: number][] = []
    for (const heading of this.headings) {
      let count = 0
      let sum = 0
      let top = Infinity
      if (this.visibleHeadings.has(heading.group))
        for (const bubble of this.bubbles.values())
          if (bubble.group === heading.group) {
            count++
            sum += bubble.x
            top = Math.min(top, bubble.y - bubble.radius * 1.25)
          }
      heading.width ||= heading.element.offsetWidth
      const { width } = heading
      const right = this.host.phone() ? 34 : 10
      const x = clamp(
        sum / count - width / 2,
        10,
        Math.max(10, this.width - width - right)
      )
      const y = clamp(top - 22, 4, this.height - 24)
      const covers = [...this.bubbles.values()].some(
        ({ group, labelBox: box }) =>
          box &&
          group !== heading.group &&
          y + 18 > box[1] &&
          y < box[1] + box[3] &&
          x + width > box[0] &&
          x < box[0] + box[2]
      )
      const collides = drawn.some(
        ([otherX, otherY, otherWidth]) =>
          Math.abs(otherY - y) < 20 &&
          x < otherX + otherWidth + 8 &&
          otherX < x + width + 8
      )
      const visible = count > 0 && !covers && !collides
      if (visible) drawn.push([x, y, width])
      heading.element.style.opacity = visible ? "1" : "0"
      if (count) heading.element.style.transform = `translate(${x}px,${y}px)`
    }
  }

  /** The soft shape under each group, and the lines of the highlighted one. */
  private paintSky(): void {
    const { canvas } = this.host
    const context = canvas.getContext("2d")
    if (!context) return
    // Sized here, because a window moved to another display changes the density
    // without resizing anything.
    const density = window.devicePixelRatio || 1
    const width = Math.round(this.width * density)
    const height = Math.round(this.height * density)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    context.setTransform(density, 0, 0, density, 0, 0)
    context.clearRect(0, 0, this.width, this.height)
    if (!this.clouds) return
    context.fillStyle = this.colors.cloud
    for (const bubble of this.bubbles.values()) {
      context.beginPath()
      context.arc(
        bubble.x,
        bubble.y + bubble.radius * 0.22,
        bubble.radius * 1.98,
        0,
        Math.PI * 2
      )
      context.fill()
    }
    if (!this.lines.length) return
    context.strokeStyle = this.colors.line
    context.globalAlpha = this.lineStrength
    context.lineWidth = 2
    context.lineCap = "round"
    for (const [child, parent] of this.lines) {
      const from = this.bubbles.get(child)
      const to = this.bubbles.get(parent)
      if (!from || !to) continue
      context.beginPath()
      context.moveTo(from.x, from.y)
      const bend = this.bendAround(from, to)
      if (bend) context.quadraticCurveTo(bend[0], bend[1], to.x, to.y)
      else context.lineTo(to.x, to.y)
      context.stroke()
    }
    context.globalAlpha = 1
  }

  /** A straight line through a third Space would look like a link to it. The
      point to curve by instead, or undefined when the way is clear. */
  private bendAround(from: Bubble, to: Bubble): Point | undefined {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const length = Math.hypot(dx, dy)
    if (length < 1) return undefined
    let inTheWay = 0
    for (const bubble of this.bubbles.values()) {
      if (bubble === from || bubble === to || !bubble.targetShown) continue
      const along =
        ((bubble.x - from.x) * dx + (bubble.y - from.y) * dy) / length
      const aside =
        Math.abs((bubble.x - from.x) * dy - (bubble.y - from.y) * dx) / length
      if (along > 0 && along < length && aside < bubble.radius)
        inTheWay = Math.max(inTheWay, bubble.radius)
    }
    if (!inTheWay) return undefined
    // Upwards: names hang below the bubbles.
    const reach = inTheWay * (dx < 0 ? -2.9 : 2.9)
    return [
      from.x + dx / 2 + (dy / length) * reach,
      from.y + dy / 2 - (dx / length) * reach,
    ]
  }

  private nearest(x = this.width / 2, y = this.height / 2): Bubble | undefined {
    let best: Bubble | undefined
    let least = Infinity
    for (const bubble of this.bubbles.values()) {
      if (!bubble.targetShown) continue
      const away = Math.hypot(bubble.x - x, bubble.y - y)
      if (away < least) {
        least = away
        best = bubble
      }
    }
    return best
  }

  private bubbleAt([x, y]: Point): Bubble | undefined {
    const bubble = this.nearest(x, y)
    return bubble &&
      Math.hypot(bubble.x - x, bubble.y - y) < Math.max(bubble.radius + 6, 20)
      ? bubble
      : undefined
  }

  private listen(): void {
    const { sky } = this.host
    const { signal } = this.listeners
    const on = <Name extends keyof HTMLElementEventMap>(
      name: Name,
      handler: (event: HTMLElementEventMap[Name]) => void,
      passive = true
    ) => sky.addEventListener(name, handler, { signal, passive })
    const pointOf = (event: MouseEvent): Point => {
      const box = sky.getBoundingClientRect()
      return [event.clientX - box.left, event.clientY - box.top]
    }
    const onControl = (event: Event) =>
      event.target instanceof Element &&
      event.target.closest("button, [role='slider']") !== null

    on("pointerdown", (event) => {
      if (onControl(event) || event.button) return
      sky.setPointerCapture(event.pointerId)
      const at = pointOf(event)
      this.pointers.set(event.pointerId, at)
      this.velocity = [0, 0]
      this.aim.x = this.camera.x
      this.aim.y = this.camera.y
      this.press = { at, moved: this.pointers.size > 1 }
      this.movedAt = event.timeStamp
    })
    on("pointermove", (event) => {
      const at = pointOf(event)
      const before = this.pointers.get(event.pointerId)
      if (!before) {
        if (event.pointerType === "mouse" && !onControl(event))
          this.hoverAt(at, event.timeStamp)
        return
      }
      this.pointers.set(event.pointerId, at)
      if (this.pointers.size > 1) {
        const other = [...this.pointers].find(
          ([id]) => id !== event.pointerId
        )?.[1]
        if (other)
          this.zoomBy(
            Math.hypot(at[0] - other[0], at[1] - other[1]) /
              Math.max(
                20,
                Math.hypot(before[0] - other[0], before[1] - other[1])
              )
          )
        return
      }
      if (!this.press) return
      if (!this.press.moved) {
        const { at: start } = this.press
        if (Math.hypot(at[0] - start[0], at[1] - start[1]) < 7) return
        this.press.moved = true
        this.centring = true
        sky.dataset.dragging = ""
        this.host.onDragStart()
      }
      const dx = at[0] - before[0]
      const dy = at[1] - before[1]
      const elapsed = Math.max(8, event.timeStamp - this.movedAt) / 1000
      this.movedAt = event.timeStamp
      this.velocity = [
        this.velocity[0] * 0.5 + (dx / elapsed) * 0.5,
        this.velocity[1] * 0.5 + (dy / elapsed) * 0.5,
      ]
      const resist = (value: number, low: number, high: number) =>
        value < low || value > high ? 0.35 : 1
      const { aim, bounds, camera } = this
      aim.x -= (dx / camera.zoom) * resist(aim.x, bounds[0], bounds[2])
      aim.y -= (dy / camera.zoom) * resist(aim.y, bounds[1], bounds[3])
      camera.x = aim.x
      camera.y = aim.y
      this.wake()
    })
    const lift = (event: PointerEvent) => {
      if (!this.pointers.delete(event.pointerId)) return
      delete sky.dataset.dragging
      this.liftedAt = performance.now()
      if (this.pointers.size) {
        if (this.press) this.press.moved = true
        return
      }
      if (event.timeStamp - this.movedAt > 90 || this.host.still())
        this.velocity = [0, 0]
      if (event.type === "pointerup" && this.press && !this.press.moved) {
        const bubble = this.bubbleAt(pointOf(event))
        if (bubble) {
          // Too small to be sure on a touch screen: bring it closer first.
          if (event.pointerType !== "mouse" && bubble.radius < 17) {
            this.host.onHighlight(bubble.id)
            this.reveal(bubble.id)
          } else this.open(bubble.id)
        }
      }
      this.press = undefined
      this.wake()
    }
    on("pointerup", lift)
    on("pointercancel", lift)
    on("pointerleave", () => window.clearTimeout(this.hover?.timer))
    on(
      "wheel",
      (event) => {
        event.preventDefault()
        const bubble = this.bubbleAt(pointOf(event))
        const turn = clamp(event.deltaY * (event.deltaMode ? 16 : 1), -80, 80)
        this.zoomBy(
          Math.exp(-turn * (event.ctrlKey ? 0.01 : 0.0028)),
          turn < 0 && this.aim.zoom < 1.2 ? bubble?.id : undefined
        )
      },
      false
    )
  }

  /** A pointer on its way to a button below crosses other Spaces. Only one it
      slows down over is meant. */
  private hoverAt(at: Point, time: number): void {
    const last = this.hover
    window.clearTimeout(last?.timer)
    const choose = () => {
      const bubble = this.bubbleAt(at)
      if (!bubble || bubble.id === this.highlighted || this.opening) return
      this.centring = false
      this.host.onHighlight(bubble.id)
    }
    const speed = last
      ? Math.hypot(at[0] - last.at[0], at[1] - last.at[1]) /
        Math.max(1, time - last.time)
      : 0
    this.hover = { at, time, timer: window.setTimeout(choose, 70) }
    if (speed < 0.35) choose()
  }

  /** The crown: up is closer. */
  turnCrown(pixels: number): void {
    this.centring = true
    this.zoomBy(Math.exp(pixels * 0.011))
  }
}
