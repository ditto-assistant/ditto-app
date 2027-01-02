import {
  createEncryptedRecords,
  createHttpTransport,
} from "@heyditto/sovereign-memory"

const el = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const user = el<HTMLInputElement>("user")
const passphrase = el<HTMLInputElement>("passphrase")
const code = el<HTMLInputElement>("code")
const text = el<HTMLInputElement>("text")

// In a real app, the user ID and a short-lived token come from your server.
user.value =
  new URLSearchParams(location.search).get("user") ?? crypto.randomUUID()
const token = () => `test:${user.value}`

const open = () =>
  createEncryptedRecords({
    userId: user.value,
    transport: createHttpTransport({
      baseUrl: location.origin,
      getToken: token,
    }),
    collection: "chats",
  })

async function show() {
  const records = open()
  const state = await records.state()
  const chats = state === "ready" ? await records.list() : []
  el("state").textContent = state
  el("records").replaceChildren(
    ...chats.map((chat) => {
      const item = document.createElement("li")
      item.textContent = String(chat.value.text)
      return item
    })
  )
}

const on = (id: string, work: () => Promise<string>) =>
  el(id).addEventListener("click", async () => {
    el("message").textContent = "Working…"
    try {
      const done = await work()
      await show()
      el("message").textContent = done
    } catch (error) {
      el("message").textContent = `Failed: ${String(error)}`
    }
  })

on("setup", async () => {
  const made = await open().setUp({ passphrase: passphrase.value })
  code.value = made.recoveryCode
  return "Set up. Keep the recovery code."
})
on("restore", async () => {
  const { restored } = await open().restore(
    code.value ? { recoveryCode: code.value } : { passphrase: passphrase.value }
  )
  return `Restored ${restored}.`
})
on("forget", async () => {
  await open().forgetThisBrowser()
  return "Forgotten here. The encrypted copy stays on the server."
})
on("save", async () => {
  await open().save({
    id: crypto.randomUUID(),
    value: { text: text.value },
  })
  text.value = ""
  return "Saved."
})
on("sync", async () => {
  await open().sync()
  return "Synced."
})
on("stored", async () => {
  const response = await fetch("/test/stored", {
    headers: { Authorization: `Bearer ${token()}` },
  })
  el("held").textContent = JSON.stringify(await response.json(), null, 2)
  return "Shown below."
})
user.addEventListener("change", () => void show())
void show()
