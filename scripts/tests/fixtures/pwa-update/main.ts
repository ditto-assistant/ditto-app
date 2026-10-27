import {
  applyUpdate,
  getUpdateState,
  initUpdateService,
  markAppBooted,
  updateApplyError,
  updateApplying,
} from "../../../../src/lib/updateService"
document.querySelector("#build")!.textContent =
  import.meta.env.VITE_PROBE_BUILD ?? "unnamed"
const draft = document.querySelector("textarea")!
draft.value = localStorage.getItem("probe-draft") ?? ""
draft.oninput = () => localStorage.setItem("probe-draft", draft.value)
document
  .querySelector("#check")!
  .addEventListener("click", async () =>
    (await navigator.serviceWorker.getRegistration())?.update()
  )
document.querySelector("#apply")!.addEventListener("click", applyUpdate)
setInterval(
  () =>
    (document.querySelector("#state")!.textContent = JSON.stringify({
      ...getUpdateState(),
      applying: updateApplying(),
      error: updateApplyError(),
    })),
  100
)
markAppBooted()
initUpdateService()
