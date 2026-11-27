import { ipcRenderer } from "electron"

document.addEventListener("DOMContentLoaded", () => {
  const query = document.getElementById("query") as HTMLInputElement
  const status = document.getElementById("status")!
  const previous = document.getElementById("previous") as HTMLButtonElement
  const next = document.getElementById("next") as HTMLButtonElement
  const update = (forward = true, advance = false) => {
    status.textContent = query.value ? "Searching…" : ""
    void ipcRenderer
      .invoke("desktop:find-update", query.value, forward, advance)
      .then((result) => {
        if (!result?.ok) status.textContent = "Couldn't search this page."
      })
      .catch(() => {
        status.textContent = "Couldn't search this page."
      })
  }
  ipcRenderer.on("desktop:find-init", (_event, value: string) => {
    query.value = value
    query.focus()
    query.select()
    if (value) update()
  })
  ipcRenderer.on("desktop:command", (_event, command) => {
    if (command === "find-in-page") {
      query.focus()
      query.select()
    } else {
      void ipcRenderer.invoke("desktop:find-command", command)
    }
  })
  ipcRenderer.on(
    "desktop:find-result",
    (_event, result: { matches: number; ordinal: number; query: string }) => {
      if (result.query !== query.value) return
      status.textContent = !query.value
        ? ""
        : result.matches
          ? `${result.ordinal} / ${result.matches}`
          : "No matches"
      previous.disabled = next.disabled = !query.value || result.matches === 0
    }
  )
  query.addEventListener("input", () => update())
  previous.addEventListener("click", () => update(false, true))
  next.addEventListener("click", () => update(true, true))
  const close = () => {
    void ipcRenderer.invoke("desktop:close-find-in-page")
  }
  document.getElementById("close")!.addEventListener("click", close)
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault()
      close()
    } else if (event.key === "Enter" && event.target === query) {
      event.preventDefault()
      update(!event.shiftKey, true)
    }
  })
})
