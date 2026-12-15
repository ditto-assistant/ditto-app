// oxlint-disable-next-line import/no-commonjs -- sandboxed Electron preloads use CommonJS
const { ipcRenderer } = require("electron")

window.addEventListener("DOMContentLoaded", () => {
  const screen = location.search === "?pane=screenRecording"
  document.querySelector("h1").textContent = screen
    ? "Screen Recording"
    : "Accessibility"
  const send = (action) => ipcRenderer.send("computer-permission-panel", action)
  const helper = document.getElementById("helper")
  helper.addEventListener("dragstart", (event) => {
    event.preventDefault()
    send("drag")
  })
  helper.addEventListener("click", (event) => {
    if (event.detail === 0) send("finder")
  })
  for (const id of ["close", "done", "finder"]) {
    document.getElementById(id).addEventListener("click", () => send(id))
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") send("close")
  })
})
