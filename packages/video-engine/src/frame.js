// Draws frame.html for render-chrome.ts. Every value from the manifest is set as
// text or as a checked color, never as markup.
const SVG = "http://www.w3.org/2000/svg"
const DISCORD =
  "M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.211.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.249.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.331c-1.182 0-2.157-1.085-2.157-2.419 0-1.333.956-2.418 2.157-2.418 1.21 0 2.176 1.094 2.157 2.418 0 1.334-.956 2.419-2.157 2.419zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.418 2.157-2.418 1.21 0 2.176 1.094 2.157 2.418 0 1.334-.946 2.419-2.157 2.419z"

/** An element with attributes (or SVG attributes) and children; strings become text. */
function el(tag, attributes = {}, ...children) {
  const node =
    "viewBox" in attributes || ["path", "rect"].includes(tag)
      ? document.createElementNS(SVG, tag)
      : document.createElement(tag)
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value)
  node.append(...children)
  return node
}

const ICONS = {
  ditto: () => el("img", { src: "../assets/ditto-favicon-64.png" }),
  discord: () =>
    el(
      "svg",
      { class: "fav", viewBox: "0 0 24 24" },
      el("rect", { width: 24, height: 24, rx: 5, fill: "#5865F2" }),
      el("path", {
        fill: "#fff",
        transform: "translate(3.6 3.6) scale(.7)",
        d: DISCORD,
      })
    ),
}

function tabIcon(icon) {
  if (Object.hasOwn(ICONS, icon)) return [ICONS[icon]()]
  // An inline image: as an <img> it runs no script and loads nothing else.
  return /^data:image\//.test(icon) ? [el("img", { src: icon })] : []
}

const byId = (id) => document.getElementById(id)

function drawApp(title) {
  const bar = document.querySelector(".chrome")
  bar.classList.add("app")
  bar.querySelector(".icons").remove()
  byId("url").remove()
  byId("tabs").replaceWith(el("div", { class: "apptitle" }, String(title)))
}

function drawBrowser(v) {
  const tabs = v.tabs ?? []
  byId("tabs").replaceChildren(
    ...tabs.map((t, i) =>
      el(
        "div",
        { class: i === v.active ? "tab on" : "tab" },
        ...tabIcon(t.icon),
        el("span", {}, String(t.title ?? "")),
        el("b", {}, "×")
      )
    )
  )
  const url = byId("url")
  url.style.left = `${88 + tabs.length * 242 + 20}px`
  const address = String(v.url ?? "")
  const slash = address.indexOf("/")
  const host = slash < 0 ? address : address.slice(0, slash)
  const path = slash < 0 ? "" : address.slice(slash)
  if (v.profile) {
    const name = String(v.profile.name ?? "")
    const initial = el("i", {}, name.slice(0, 1))
    initial.style.backgroundColor = v.profile.color ?? "#5f6368"
    const profile = byId("profile")
    profile.style.display = "flex"
    profile.replaceChildren(initial, name)
    // The chip replaces the star; the menu dots stay.
    document.querySelector(".icons svg").style.display = "none"
    url.style.right = `${profile.offsetWidth + 66}px`
  }
  url.replaceChildren(
    el(
      "svg",
      {
        width: 14,
        height: 14,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "#9aa0a6",
        "stroke-width": 2.2,
      },
      el("rect", { x: 5, y: 11, width: 14, height: 10, rx: 2 }),
      el("path", { d: "M8 11V8a4 4 0 0 1 8 0v3" })
    ),
    el("span", {}, el("span", {}, host), el("span", { class: "path" }, path))
  )
}

function drawLowerThird(label) {
  // A bare label ("Beta", "Coming soon") is the badge alone; a longer line
  // gets a Beta badge in front of it.
  const text = String(label || "Beta").trim()
  const bare = /^(beta|coming soon|preview)$/i.test(text)
  document.body.replaceChildren(
    el(
      "div",
      { class: "lt" },
      el("b", {}, bare ? text : "Beta"),
      ...(bare ? [] : [el("span", {}, text)])
    )
  )
}

globalThis.renderFrame = async (mode, value) => {
  // First, because the address bar is placed by the width of drawn text.
  await Promise.all([...document.fonts].map((font) => font.load()))
  if (mode === "bg") byId("win").style.display = "none"
  if (mode === "lowerthird") drawLowerThird(value)
  if (mode === "mask") {
    document.body.replaceChildren(el("div", { class: "mask" }))
    document.body.style.background = "#000"
  }
  if (mode === "chrome") {
    byId("bg").style.display = "none"
    if (value.app) drawApp(value.app)
    else drawBrowser(value)
  }
  await Promise.all(
    [...document.images].map((image) => image.decode().catch(() => {}))
  )
}
