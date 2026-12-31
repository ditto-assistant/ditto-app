/**
 * The one take behind "One shortcut": a desk, the real launcher bar (pictures
 * from record.ts) and a keyboard that lights each key as it is pressed. Every
 * frame is a function of the film time, like the rest of the film.
 */
const BEAT = 0.5
const film = document.getElementById("film")
const stage = document.getElementById("stage")
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const out = (x) => 1 - (1 - clamp(x)) ** 4
const inOut = (x) => {
  const k = clamp(x)
  return k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2
}
const mix = (a, b, k) => a + (b - a) * k
const el = (parent, className, html = "") => {
  const node = document.createElement("div")
  node.className = className
  node.innerHTML = html
  parent.append(node)
  return node
}

/** Where each scene starts, from the page's own beats. */
const at = {}
let end = 0
for (const s of film.querySelectorAll("[data-scene]")) {
  at[s.dataset.scene] = end
  end += Number(s.dataset.beats) * BEAT
}

// ---- The script -----------------------------------------------------------
const presses = [] // { t, keys, long }
const shown = [] // { t, name }: which picture of the bar is up
const open = [] // { from, to }: when the bar is on screen
const sounds = [] // { t, type }
const press = (t, keys, sound = "key", hold = 0.09) => {
  presses.push({ t, keys, hold })
  sounds.push({ t, type: sound })
}
const summon = (t, name) => {
  press(t, ["alt", "space"], "click", 0.2)
  shown.push({ t, name })
}
/** Presses each letter's keys, and returns when each one went down. */
const typing = (t, dur, name, text) => {
  const special = { " ": ["space"], "%": ["shift", "5"] }
  return [...text].map((letter, i) => {
    const when = t + (dur * i) / (text.length - 1)
    press(
      when,
      special[letter] ??
        (/[A-Z]/.test(letter) ? ["shift", letter.toLowerCase()] : [letter])
    )
    if (name) shown.push({ t: when, name: `${name}-${i + 1}` })
    return when
  })
}
const NOTES = "Doors open at six.\nCake arrives at five.\n"
const LAST = "Music starts when the cake does."

const A = at.app
const S = at.sum
const J = at.job
const M = at.menu
const K = at.keys
const E = at.end
summon(1, "home")
typing(A + 0.4, 0.45, "app", "cal")
press(A + 2, ["enter"], "tab", 0.16)
open.push({ from: 1, to: A + 2.02 })
summon(S - 0.25, "home")
typing(S + 0.25, 0.85, "sum", "18% of 240")
press(S + 2.25, ["enter"], "tab", 0.16)
open.push({ from: S - 0.25, to: S + 2.27 })
summon(J, "home")
typing(J + 0.3, 2, "job", "Draft a reply to the venue about Friday")
press(J + 3, ["enter"], "send", 0.16)
open.push({ from: J, to: J + 3.02 })
// Back to their own notes while the agent works.
const lastTyped = typing(J + 3.25, 1.1, null, LAST)
summon(J + 4.5, "done")
open.push({ from: J + 4.5, to: M - 0.1 })
const FILE = M + 2.1
const CHOOSE = M + 3.1
sounds.push({ t: FILE, type: "click" }, { t: CHOOSE, type: "click" })
shown.push({ t: CHOOSE, name: "setup" })
open.push({ from: CHOOSE, to: E - 0.1 })
press(K + 0.5, ["enter"], "tab", 0.16)
shown.push({ t: K + 0.5, name: "options" })
press(K + 1.15, ["down"])
shown.push({ t: K + 1.15, name: "option" })
press(K + 1.75, ["enter"], "success", 0.16)
shown.push({ t: K + 1.75, name: "on" })
press(K + 2.5, ["alt", "space"], "click", 0.3)
press(E + 0.5, ["alt", "space"], "click", 9)
shown.sort((a, b) => a.t - b.t)

// Sound cues belong to the scene they fall in.
const scenes = [...film.querySelectorAll("[data-scene]")]
for (const { t, type } of sounds) {
  const scene = scenes.findLast((s) => at[s.dataset.scene] <= t + 1e-6)
  const cue = document.createElement("i")
  cue.dataset.event = type
  cue.dataset.at = (t - at[scene.dataset.scene]).toFixed(3)
  scene.append(cue)
}

// ---- The set ----------------------------------------------------------------
const world = el(stage, "world")
const win = (x, html) => {
  const node = el(world, "win", html)
  node.style.left = `${x}px`
  return node
}
const PLAN = "Friday’s launch party"
const doc = win(240, `<h2>${PLAN}</h2><div class="notes"></div>`)
win(
  2160,
  `<h2>This week</h2><div class="days">${["Mon", "Tue", "Wed", "Thu", "Fri"]
    .map((d) => `<div>${d}${d === "Fri" ? "<b>Launch party, 6 PM</b>" : ""}</div>`)
    .join("")}</div>`
)
const sheet = win(
  4080,
  `<h2>Party budget</h2><div class="cells"><div>Dinner</div><div>240</div><div>Tip, 18%</div><div class="tip"></div><div>Cake</div><div>35</div></div>`
)
const notes = doc.querySelector(".notes")
const tip = sheet.querySelector(".tip")

const barTop = el(
  stage,
  "bar-top",
  `<span style="left:40px"><b>Ditto</b></span><span class="file" style="left:220px">File</span><span style="left:365px">Edit</span><span style="left:510px">View</span><span style="left:670px">Window</span><span style="left:895px">Help</span>`
)
const menu = el(
  stage,
  "menu",
  `<div>New Chat<em>⌘N</em></div><div class="pick">Open Launcher</div><hr><div>Close Window<em>⌘W</em></div>`
)
const panel = el(stage, "panel")
const pointer = el(
  stage,
  "pointer",
  '<svg viewBox="0 0 24 24"><path d="M3 2.5 20.5 10l-7.6 2.6L10 20.5z" fill="#001128" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
)

const U = 160
const board = el(el(stage, "deck"), "board")
const ROWS = [
  "`:1 1:1 2:1 3:1 4:1 5:1 6:1 7:1 8:1 9:1 0:1 -:1 =:1 delete:1.5:⌫",
  "tab:1.5:⇥ q:1 w:1 e:1 r:1 t:1 y:1 u:1 i:1 o:1 p:1 [:1 ]:1 \\:1",
  "caps:1.75:⇪ a:1 s:1 d:1 f:1 g:1 h:1 j:1 k:1 l:1 ;:1 ':1 enter:1.75:↵",
  "shift:2.25:⇧ z:1 x:1 c:1 v:1 b:1 n:1 m:1 ,:1 .:1 /:1 rshift:2.25:⇧",
  "fn:1:fn ctrl:1:⌃ alt:1:⌥ cmd:1.25:⌘ space:5:Space rcmd:1.25:⌘ ralt:1:⌥ left:1:← down:1:↓ right:1:→",
]
const keys = {}
ROWS.forEach((row, y) => {
  let x = 0
  for (const spec of row.split(" ")) {
    const [id, size, label] = spec.split(":")
    const node = el(board, `key${label ? " sym" : ""}`, "<i></i><i></i><span></span>")
    Object.assign(node.style, {
      left: `${20 + x * U}px`,
      top: `${20 + y * U}px`,
      width: `${Number(size) * U}px`,
      height: `${U}px`,
    })
    const text = node.querySelector("span")
    text.textContent = label ?? id.toUpperCase()
    keys[id] = { node, glow: node.children[1], text, far: y < 4 }
    x += Number(size)
  }
})

const pictures = {}
window.filmReady = (async () => {
  const names = await (await fetch("/work/panel/shots.json")).json()
  await Promise.all(
    names.map(async (name) => {
      const img = new Image()
      img.decoding = "sync"
      img.src = `/work/panel/${name}.png`
      await img.decode()
      pictures[name] = img
      panel.append(img)
    })
  )
  for (const { name } of shown)
    if (!pictures[name]) throw new Error(`no picture "${name}"; run record.ts`)
})()

// ---- The camera ---------------------------------------------------------------
/** Eased moves of one number: [[from time, seconds, value], …]. */
const track = (start, moves) => (t) =>
  moves.reduce((v, [from, dur, to]) => mix(v, to, inOut((t - from) / dur)), start)

// Close on Option and Space, back to the whole keyboard, and close again.
const near = track(1, [
  [1.05, 1.1, 0],
  [E - 0.15, 1.1, 1],
])
const desk = track(0, [
  [A + 1.95, 0.55, 1920],
  [S - 0.1, 0.7, 3840],
  [J + 0.1, 0.8, 0],
])
const menuUp = track(0, [
  [M - 0.05, 0.6, 1],
  [CHOOSE + 0.1, 0.5, 0],
])
const PANEL = { x: 168, y: 246, k: 2.2 }

function draw(t) {
  // The desk
  const isOpen = open.reduce(
    (v, { from, to }) =>
      Math.max(v, Math.min(out((t - from) / 0.32), 1 - out((t - to) / 0.22))),
    0
  )
  const wide = 1 - near(t)
  world.style.transform = `translate(${-desk(t)}px, ${(1 - wide) * 340}px)`
  world.style.opacity = wide * mix(1, 0.32, Math.max(isOpen, menuUp(t))) * clamp(1 - (t - M) / 0.4)
  world.style.filter = isOpen > 0.01 ? `blur(${isOpen * 7}px)` : ""
  tip.textContent = t > S + 2.6 ? "43.2" : ""
  // The person goes back to their notes once the job is handed off.
  notes.textContent =
    NOTES + LAST.slice(0, lastTyped.filter((when) => when <= t).length)

  // The bar
  const now = shown.findLast((s) => s.t <= t + 1e-6)
  for (const [name, img] of Object.entries(pictures))
    img.style.visibility = now?.name === name ? "visible" : "hidden"
  panel.style.opacity = clamp(isOpen * 1.6)
  const lift = (1 - isOpen) * 90
  const grow = PANEL.k * mix(0.94, 1, isOpen)
  panel.style.transform = `translate(${960 - 360 * grow}px, ${PANEL.y + lift}px) scale(${grow})`

  // The menu bar and its pointer
  const m = menuUp(t)
  barTop.style.transform = `translateY(${(m - 1) * 110}px)`
  const dropped = t >= FILE && t < CHOOSE + 0.12
  menu.style.visibility = dropped ? "visible" : "hidden"
  menu.style.transform = `translate(206px, 112px)`
  barTop.querySelector(".file").classList.toggle("on", dropped)
  const go = inOut((t - FILE + 0.95) / 0.85)
  const down = inOut((t - FILE - 0.3) / 0.55)
  const px = mix(mix(900, 268, go), 420, down)
  const py = mix(mix(520, 52, go), 262, down)
  menu.querySelector(".pick").classList.toggle("on", down > 0.8)
  const tap = Math.max(
    clamp(1 - Math.abs(t - FILE) / 0.1),
    clamp(1 - Math.abs(t - CHOOSE) / 0.1)
  )
  pointer.style.opacity = clamp((t - FILE + 1) / 0.2) * clamp(1 - (t - CHOOSE - 0.1) / 0.2)
  pointer.style.transform = `translate(${px}px, ${py}px) scale(${1 - 0.15 * tap})`

  // The keyboard. Up close it frames Option, Command and Space.
  const n = near(t)
  const k = mix(0.69, 1.3, n)
  const cx = mix(1180, 930, n)
  board.style.transform = `translate3d(${960 - cx * k}px, ${mix(800, -170, n)}px, 0) rotateX(${mix(57, 18, n)}deg) scale(${k}, ${mix(0.345, 1.3, n)})`
  const heat = {}
  for (const p of presses) {
    const rel = t - p.t
    if (rel < -0.05) continue
    const v = Math.min(clamp((rel + 0.05) / 0.05), 1 - clamp((rel - p.hold) / 0.35))
    for (const id of p.keys) heat[id] = Math.max(heat[id] ?? 0, v)
  }
  // Before the first press the two keys wait, half lit, for the thumbnail.
  if (t < 1) for (const id of ["alt", "space"]) heat[id] = Math.max(heat[id] ?? 0, 0.62 + 0.1 * Math.sin(t * Math.PI * 2))
  for (const [id, key] of Object.entries(keys)) {
    const v = heat[id] ?? 0
    key.glow.style.opacity = v
    key.node.style.opacity = key.far ? 1 - 0.97 * n : 1
    key.text.style.color = v > 0.45 ? "#001128" : ""
    key.node.style.zIndex = v > 0.05 ? 1 : ""
    key.node.style.transform = `translateY(${v * 7}px)`
  }

  // Headlines leave before the next one lands.
  for (const s of scenes) {
    const h1 = s.querySelector("h1")
    if (!h1) continue
    const next = scenes[scenes.indexOf(s) + 1]
    // The menu's headline makes way for the bar it opens.
    const until =
      s.dataset.scene === "menu" ? CHOOSE + 0.2 : next ? at[next.dataset.scene] : end
    const go = clamp((t - until + 0.2) / 0.18)
    h1.style.opacity = 1 - go
    h1.style.translate = `0 ${-go * 26}px`
  }
}
film.addEventListener("film:seek", (e) => draw(e.detail))
