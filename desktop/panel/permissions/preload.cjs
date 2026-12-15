// oxlint-disable-next-line import/no-commonjs -- sandboxed Electron preloads use CommonJS
const { ipcRenderer } = require("electron")

window.addEventListener("DOMContentLoaded", () => {
  const screen = location.search === "?pane=screenRecording"
  document.querySelector("h1").textContent = screen
    ? "Screen Recording"
    : "Accessibility"
  const send = (action) => ipcRenderer.send("computer-permission-panel", action)
  const helper = document.getElementById("helper")
  // Cancelling the browser drag for Electron can still produce a pointer click.
  let dragged = false
  helper.addEventListener("pointerdown", () => {
    dragged = false
  })
  helper.addEventListener("dragstart", (event) => {
    dragged = true
    event.preventDefault()
    send("drag")
  })
  helper.addEventListener("click", (event) => {
    if (!dragged || event.detail === 0) send("finder")
  })
  document
    .getElementById("close")
    .addEventListener("click", () => send("close"))
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") send("close")
  })
})
