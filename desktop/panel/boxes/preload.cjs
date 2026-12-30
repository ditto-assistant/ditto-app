// oxlint-disable-next-line import/no-commonjs -- sandboxed Electron preloads use CommonJS
const { ipcRenderer } = require("electron")

const pick = (index) => ipcRenderer.send("launcher-pick-box", index)

ipcRenderer.on("launcher-boxes", (_event, { boxes, text, pictures }) => {
  const sources = pictures.map(({ type, bytes }) =>
    URL.createObjectURL(new Blob([bytes], { type }))
  )
  const list = document.getElementById("boxes")
  const buttons = boxes.map((box, index) => {
    const button = document.createElement("button")
    button.className = "box"
    button.setAttribute("aria-label", `Put the message in ${box.name}`)
    for (const [side, value] of Object.entries(box.frame))
      button.style[side] = `${value}px`
    const ghost = document.createElement("span")
    ghost.className = "box__ghost"
    if (sources.length) {
      const row = document.createElement("span")
      row.className = "box__pictures"
      row.append(
        ...sources.map((source) => {
          const picture = document.createElement("img")
          picture.src = source
          picture.alt = ""
          return picture
        })
      )
      ghost.append(row)
      // A one-line box is too low to show them, so it grows upwards.
      button.style.minHeight = "104px"
      button.style.top = `${box.frame.top - Math.max(0, 104 - box.frame.height)}px`
    }
    ghost.append(text)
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
