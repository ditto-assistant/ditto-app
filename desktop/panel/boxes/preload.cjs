// oxlint-disable-next-line import/no-commonjs -- sandboxed Electron preloads use CommonJS
const { ipcRenderer } = require("electron")

const pick = (index) => ipcRenderer.send("launcher-pick-box", index)

ipcRenderer.on("launcher-boxes", (_event, { boxes, text }) => {
  const list = document.getElementById("boxes")
  const buttons = boxes.map((box, index) => {
    const button = document.createElement("button")
    button.className = "box"
    button.setAttribute("aria-label", `Put the message in ${box.name}`)
    for (const [side, value] of Object.entries(box.frame))
      button.style[side] = `${value}px`
    const ghost = document.createElement("span")
    ghost.className = "box__ghost"
    ghost.textContent = text
    button.append(ghost)
    // Pointing at a box and moving to it with the keys are the same thing.
    button.addEventListener("pointermove", () => button.focus())
    button.addEventListener("click", (event) => {
      event.stopPropagation()
      pick(index)
    })
    return button
  })
  list.replaceChildren(...buttons)
  document.addEventListener("click", () => pick(null))
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") return pick(null)
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
      event.key
    ]
    if (!step) return
    event.preventDefault()
    const at = buttons.indexOf(document.activeElement)
    buttons[(at + step + buttons.length) % buttons.length].focus()
  })
  // Enter alone should already have somewhere to go.
  buttons[0].focus()
})
