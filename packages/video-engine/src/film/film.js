/**
 * Launch-film runtime: turns a page of `<section data-scene>` elements into a
 * film whose every frame is a pure function of time. film.ts loads the page,
 * reads the mounted film's `plan`, then calls `seek(t)` once per frame.
 *
 * Scene attributes
 *   data-scene="ask"      name; must match video.json's scenes, in order
 *   data-beats="6"        length in beats of video.json's film.bpm
 *   data-in="iris"        entrance: cut | iris | push | wipe | fade. An iris
 *                         opens from the previous scene's last click
 *   data-drift="1.03"     push-in over the scene (1 turns it off)
 * Element attributes (times are seconds from the scene's start)
 *   h1[data-at]           lines (split on <br>) rise 0.1 s apart
 *   data-rise data-at     rise and fade in
 *   data-pan="0,-900"     move from one translateY to another, from data-at
 *                         over data-dur seconds
 *   data-lift="card"      a real UI element captured by lift.ts; data-width in
 *                         px, data-tilt in degrees, data-pad in px;
 *                         data-bands="row1,row2" fills it in part by part;
 *                         data-type="0.3,1.8" plays captured typing states;
 *                         data-then="card-done@2.6" swaps to another capture
 *   data-cursor="card.send"  a cursor clicks that lift's part. data-at is the
 *                         click (default: just before the cut), data-name the tag
 *   data-bleed            this lift runs off the frame on purpose
 *   data-plate            a pre-rendered <video data-plate src="..."> plate
 *                         stepped deterministically frame-by-frame via currentTime;
 *                         optional data-at (start in scene, s), data-offset (trim-in, s),
 *                         data-rate (speed multiplier, default 1), data-loop
 *   data-event="success"  a sound event at data-at (see the skill's sfx list)
 */
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const easeOut = (x) => 1 - (1 - clamp(x)) ** 4
export const easeInOut = (x) => {
  const k = clamp(x)
  return k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2
}
const IN = 0.5 // scene transition, s
const RISE = 0.55 // element entrance, s

/** Scene starts and lengths, on the beat. */
export function schedule(scenes, bpm) {
  let start = 0
  return scenes.map(({ name, beats }) => {
    const dur = (beats * 60) / bpm
    const row = { name, start, dur }
    start += dur
    return row
  })
}

/** Deterministic media timestamp (seconds) for a <video data-plate> at scene time `t`. */
export function plateTime(
  sceneTime,
  { at = 0, offset = 0, rate = 1, loop = false, duration = Infinity } = {}
) {
  const elapsed = Math.max(0, sceneTime - at) * rate
  const raw = Math.max(0, offset + elapsed)
  if (!Number.isFinite(duration) || duration <= 0) return raw
  if (loop) return raw % duration
  // Stay 1 ms before exact EOF so decoders hold the final visible frame instead of blanking.
  const lastFrame = Math.max(0, duration - 1e-3)
  return Math.min(raw, lastFrame)
}

/** Waits until a <video data-plate> has decoded its first frame and metadata. */
function readyPlate(video) {
  video.muted = true
  video.playsInline = true
  video.autoplay = false
  video.loop = false
  video.preload = "auto"
  video.pause()
  if (video.readyState >= 2) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const src = video.getAttribute("src") ?? video.currentSrc ?? ""
    const cleanup = () => {
      video.removeEventListener("loadeddata", onReady)
      video.removeEventListener("canplay", onReady)
      video.removeEventListener("error", onError)
    }
    const onReady = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error(`video plate "${src}" failed to load`))
    }
    video.addEventListener("loadeddata", onReady, { once: true })
    video.addEventListener("canplay", onReady, { once: true })
    video.addEventListener("error", onError, { once: true })
    if (video.readyState === 0) video.load()
  })
}

/** Deterministically seeks a paused <video> to `target` seconds and resolves once decoded. */
export async function seekVideoElement(video, target) {
  video.pause()
  if (Math.abs(video.currentTime - target) <= 1e-4 && video.readyState >= 2) {
    return false
  }
  await new Promise((resolve, reject) => {
    const src = video.getAttribute("src") ?? video.currentSrc ?? ""
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked)
      video.removeEventListener("error", onError)
    }
    const onSeeked = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(
        new Error(
          `video plate "${src}" failed while seeking to ${target.toFixed(3)}s`
        )
      )
    }
    video.addEventListener("seeked", onSeeked, { once: true })
    video.addEventListener("error", onError, { once: true })
    video.currentTime = target
    // If the media element clamped target to its existing frame without starting a seek,
    // no `seeked` event will fire — resolve immediately.
    if (!video.seeking && video.readyState >= 2) {
      cleanup()
      resolve()
    }
  })
  return true
}

const num = (el, key, fallback) => {
  const v = el.dataset[key]
  if (v === undefined || v === "") return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`data-${key}="${v}" is not a number`)
  return n
}
const pair = (el, key) => {
  const v = (el.dataset[key] ?? "").split(",").map(Number)
  if (v.length !== 2 || v.some((n) => !Number.isFinite(n)))
    throw new Error(`data-${key} needs two numbers`)
  return v
}

async function picture(src) {
  const img = new Image()
  img.decoding = "sync"
  img.src = src
  await img.decode()
  return img
}

/** Builds a lift's DOM; returns its per-frame update. */
async function buildLift(el, lifts) {
  const load = async (name) => {
    const res = await fetch(`${lifts}/${name}.json`)
    if (!res.ok) throw new Error(`no lift "${name}"; run lift.ts first`)
    return { name, ...(await res.json()) }
  }
  const main = await load(el.dataset.lift)
  const pad = num(el, "pad", 0)
  const width = num(el, "width", main.w)
  const k = (width - 2 * pad) / main.w
  el.classList.add("film-lift")
  Object.assign(el.style, {
    width: `${width}px`,
    height: `${main.h * k + 2 * pad}px`,
    background: main.bg,
    borderRadius: `${Math.max(main.radius * k, pad ? 36 : 0)}px`,
  })
  el.film = { k, pad, parts: main.parts }

  const place = (img, lift, dy = 0) => {
    Object.assign(img.style, {
      left: `${pad}px`,
      top: `${dy}px`,
      width: `${lift.w * k}px`,
      height: `${lift.h * k}px`,
    })
    return img
  }
  const at = num(el, "at", 0.2)
  const updates = []

  if (el.dataset.type) {
    const [from, dur] = pair(el, "type")
    const n = main.states
    if (!n) throw new Error(`lift "${main.name}" has no typing states`)
    const states = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        picture(`${lifts}/${main.name}.${i}.png`)
      )
    )
    for (const s of states) el.append(place(s, main, pad))
    updates.push((t) => {
      const on = Math.round(clamp((t - from) / dur) * (n - 1))
      states.forEach(
        (s, i) => (s.style.visibility = i === on ? "inherit" : "hidden")
      )
    })
  } else {
    const cuts = (el.dataset.bands ?? "")
      .split(",")
      .filter(Boolean)
      .map((p) => {
        const part = main.parts[p]
        if (!part) throw new Error(`lift "${main.name}" has no part "${p}"`)
        return part.y * k
      })
    const edges = [0, ...cuts, main.h * k]
    for (let i = 0; i < edges.length - 1; i++) {
      const band = document.createElement("div")
      band.className = "film-band"
      band.style.top = `${pad + edges[i]}px`
      band.style.height = `${Math.max(0, edges[i + 1] - edges[i])}px`
      band.append(
        place(await picture(`${lifts}/${main.name}.png`), main, -edges[i])
      )
      el.append(band)
      if (i) updates.push((t) => rise(band, t - at - 0.25 - 0.16 * i, 24))
    }
  }
  if (el.dataset.then) {
    const [name, when] = el.dataset.then.split("@")
    const next = await load(name)
    const layer = document.createElement("div")
    Object.assign(layer.style, {
      position: "absolute",
      inset: "0",
      background: next.bg,
    })
    layer.append(place(await picture(`${lifts}/${name}.png`), next, pad))
    el.append(layer)
    updates.push(
      (t) => (layer.style.opacity = easeOut((t - Number(when)) / 0.2))
    )
  }
  const tilt = num(el, "tilt", 0)
  return (t) => {
    const e = easeOut((t - at) / 0.7)
    el.style.opacity = clamp((t - at) / 0.18)
    el.style.translate = `0 ${(1 - e) * 130}px`
    el.style.rotate = `${tilt * (2 - e)}deg`
    for (const u of updates) u(t)
  }
}

function rise(el, t, by = 44) {
  const e = easeOut(t / RISE)
  el.style.opacity = clamp(t / 0.3)
  el.style.translate = `0 ${(1 - e) * by}px`
}

function buildCursor(name) {
  const c = document.createElement("div")
  c.className = "film-cursor"
  c.innerHTML =
    '<div class="film-ring"></div><svg viewBox="0 0 24 24"><path d="M3 2.5 20.5 10l-7.6 2.6L10 20.5z" fill="var(--film-cursor, #0e7490)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  if (name) {
    const tag = document.createElement("b")
    tag.textContent = name
    c.append(tag)
  }
  return c
}

export async function mount(root, { bpm, lifts = "/work/lifts" }) {
  await document.fonts.ready
  const sections = [...root.querySelectorAll("[data-scene]")]
  const rows = schedule(
    sections.map((s) => ({ name: s.dataset.scene, beats: num(s, "beats", 6) })),
    bpm
  )
  const scenes = []
  for (const [i, el] of sections.entries()) {
    const { dur } = rows[i]
    // The drift wraps the content, so an iris stays anchored to the frame.
    const inner = document.createElement("div")
    inner.className = "film-drift"
    inner.append(...el.childNodes)
    el.append(inner)
    const scene = {
      ...rows[i],
      el,
      inner,
      events: [],
      updates: [],
      plates: [],
      click: null,
    }
    scenes.push(scene)
    const kind = el.dataset.in ?? (i ? "push" : "cut")
    if (!["cut", "iris", "push", "wipe", "fade"].includes(kind))
      throw new Error(`scene "${scene.name}": unknown data-in "${kind}"`)
    scene.kind = kind
    const drift = num(el, "drift", 1.03)
    scene.updates.push(
      (t) => (inner.style.scale = 1 + (drift - 1) * clamp(t / (dur + IN)))
    )

    for (const h of inner.querySelectorAll("h1")) {
      const lines = h.innerHTML.split(/<br\s*\/?>/i)
      h.innerHTML = lines
        .map((l) => `<span class="film-line">${l}</span>`)
        .join("")
      const at = num(h, "at", 0.1)
      ;[...h.children].forEach((line, n) =>
        scene.updates.push((t) => rise(line, t - at - 0.1 * n, 56))
      )
    }
    for (const r of inner.querySelectorAll("[data-rise]")) {
      const at = num(r, "at", 0.4)
      scene.updates.push((t) => rise(r, t - at))
    }
    for (const p of inner.querySelectorAll("[data-pan]")) {
      const [from, to] = pair(p, "pan")
      const at = num(p, "at", 0)
      const len = num(p, "dur", dur)
      scene.updates.push(
        (t) =>
          (p.style.translate = `0 ${from + (to - from) * easeInOut((t - at) / len)}px`)
      )
    }
    for (const l of inner.querySelectorAll("[data-lift]"))
      scene.updates.push(await buildLift(l, lifts))
    for (const v of inner.querySelectorAll("video[data-plate]")) {
      v.classList.add("film-plate")
      const at = num(v, "at", 0)
      const offset = num(v, "offset", 0)
      const rate = num(v, "rate", 1)
      if (!(rate > 0))
        throw new Error(`scene "${scene.name}": data-rate must be > 0`)
      await readyPlate(v)
      scene.plates.push({
        el: v,
        at,
        offset,
        rate,
        loop: "loop" in v.dataset,
      })
    }
    for (const e of inner.querySelectorAll("[data-event]"))
      scene.events.push({ t: num(e, "at", 0), type: e.dataset.event })
  }

  let duration = 0
  for (const s of scenes) duration = s.start + s.dur

  function seek(time, { syncOnly = false } = {}) {
    const activePlates = []
    scenes.forEach((s, i) => {
      const t = time - s.start
      const next = scenes[i + 1]
      const leaving = next && next.kind !== "cut" ? IN : 0
      const last = i === scenes.length - 1
      const on = t >= -1e-6 && (last || t < s.dur + leaving - 1e-6)
      s.el.style.visibility = on ? "visible" : "hidden"
      if (!on) return
      for (const u of s.updates) u(t)
      if (!syncOnly && s.plates.length) {
        for (const p of s.plates) {
          activePlates.push([
            p.el,
            plateTime(t, { ...p, duration: p.el.duration }),
          ])
        }
      }
      const e = i ? easeInOut(t / IN) : 1
      s.el.style.clipPath = ""
      s.el.style.translate = ""
      s.el.style.opacity = ""
      if (s.kind === "push") s.el.style.translate = `0 ${(1 - e) * 1080}px`
      if (s.kind === "wipe")
        s.el.style.clipPath = `inset(0 0 0 ${(1 - e) * 100}%)`
      if (s.kind === "fade") s.el.style.opacity = e
      if (s.kind === "iris" && e < 1) {
        const [x, y] = scenes[i - 1]?.click ?? [960, 540]
        const r = Math.hypot(Math.max(x, 1920 - x), Math.max(y, 1080 - y))
        s.el.style.clipPath = `circle(${r * e}px at ${x}px ${y}px)`
      }
      if (next?.kind === "push" && t > s.dur)
        s.el.style.translate = `0 ${-easeInOut((t - s.dur) / IN) * 360}px`
    })
    if (syncOnly || !activePlates.length) return Promise.resolve()
    return Promise.all(
      activePlates.map(([el, target]) => seekVideoElement(el, target))
    ).then((moved) => {
      if (moved.some(Boolean) && typeof requestAnimationFrame === "function") {
        return new Promise((resolve) => requestAnimationFrame(() => resolve()))
      }
    })
  }

  // Cursors last: a target's position is measured at its own click time.
  for (const s of scenes) {
    for (const mark of s.inner.querySelectorAll("[data-cursor]")) {
      const [id, part] = mark.dataset.cursor.split(".")
      const at = num(mark, "at", s.dur - 0.12)
      const lift = s.inner.querySelector(`[data-lift="${CSS.escape(id)}"]`)
      const rect = lift?.film.parts[part]
      if (!rect)
        throw new Error(`scene "${s.name}": no part "${mark.dataset.cursor}"`)
      const probe = document.createElement("i")
      const { k, pad } = lift.film
      Object.assign(probe.style, {
        position: "absolute",
        left: `${pad + (rect.x + rect.w / 2) * k}px`,
        top: `${pad + (rect.y + rect.h / 2) * k}px`,
        width: "0",
        height: "0",
      })
      lift.append(probe)
      seek(s.start + at, { syncOnly: true })
      const base = root.getBoundingClientRect()
      const place = () => {
        const box = probe.getBoundingClientRect()
        return [box.left - base.left, box.top - base.top]
      }
      const seen = place()
      // The cursor lives in the scene, so a push already moves it.
      s.el.style.translate = ""
      const to = place()
      probe.remove()
      if (seen[0] < 0 || seen[0] > 1920 || seen[1] < 0 || seen[1] > 1080)
        throw new Error(
          `scene "${s.name}": "${mark.dataset.cursor}" is off screen at its click`
        )
      const cursor = buildCursor(mark.dataset.name)
      s.el.append(cursor)
      const ring = cursor.querySelector(".film-ring")
      s.updates.push((t) => {
        const e = easeInOut((t - at + 0.95) / 0.8)
        const x = to[0] + (1 - e) * 300
        const y = to[1] + (1 - e) * 240
        const press = clamp(1 - Math.abs(t - at) / 0.1)
        cursor.style.transform = `translate(${x}px, ${y}px) scale(${1 - 0.14 * press})`
        cursor.style.opacity = clamp((t - at + 0.95) / 0.2)
        const r = (t - at) / 0.35
        ring.style.opacity = r < 0 ? 0 : 1 - clamp(r)
        ring.style.scale = 0.3 + easeOut(r) * 1.1
      })
      s.click = to
      s.events.push({ t: at, type: "click" })
    }
    s.events.sort((a, b) => a.t - b.t)
  }

  /** Text that runs off the frame, or into the area captions cover. */
  function check() {
    const issues = []
    for (const s of scenes) {
      seek(s.start + s.dur - 0.13, { syncOnly: true })
      // Text is measured by its glyphs: a centred headline's box spans the frame.
      for (const el of s.inner.querySelectorAll(".film-line, p, [data-lift]")) {
        if ("bleed" in el.dataset) continue
        const range = document.createRange()
        range.selectNodeContents(el)
        const r = (el.dataset.lift ? el : range).getBoundingClientRect()
        const what = el.dataset.lift
          ? `lift "${el.dataset.lift}"`
          : `"${el.textContent.trim()}"`
        if (r.left < 0 || r.right > 1920 || r.top < 0 || r.bottom > 1080)
          issues.push(`${s.name}: ${what} runs off the frame`)
        else if (!el.dataset.lift && r.bottom > 864)
          issues.push(
            `${s.name}: ${what} sits where captions go (below 864 px)`
          )
      }
    }
    seek(0, { syncOnly: true })
    return issues
  }
  await seek(0)
  return {
    seek,
    check,
    duration,
    plan: scenes.map(({ name, start, dur, events }) => ({
      name,
      start,
      dur,
      events,
    })),
  }
}
