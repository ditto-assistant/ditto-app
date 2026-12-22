import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// A tab can disappear between the POST and its acknowledgement. Keep only
// an opaque id. Never persist the prompt, values or permission to act.
const pending = new Map<string, string>()
export function deliveryReceipt(uid: string, thread: string) {
  const scope = "ditto:vault-delivery:" + JSON.stringify([uid, thread])
  function read() {
    try {
      return sessionStorage.getItem(scope) ?? pending.get(scope)
    } catch {
      return pending.get(scope)
    }
  }
  function start(id: string) {
    if (read()) throw new Error("Check the previous request first")
    pending.set(scope, id)
    try {
      sessionStorage.setItem(scope, id)
    } catch {
      /* in-memory only */
    }
  }
  function finish(id: string) {
    if (read() !== id) return
    pending.delete(scope)
    try {
      sessionStorage.removeItem(scope)
    } catch {
      /* storage unavailable */
    }
  }
  async function check(id: string, signal: AbortSignal) {
    const result = await fetchDittoAPIOrThrow(
      "/api/v5/agents/" + encodeURIComponent(thread) + "/chat/messages?kg=",
      z.object({
        items: z.array(
          z.object({
            clientMessageID: z.string().optional(),
            status: z.string().optional(),
          })
        ),
      }),
      { expectedUserID: uid, signal, cache: "no-store" }
    )
    const row = result.items.find((item) => item.clientMessageID === id)
    if (row?.status === "completed")
      return {
        waiting: false,
        message:
          "The agent completed the previous message. Check Vault for any changes. Nothing was sent again.",
      }
    if (row?.status === "failed" || row?.status === "canceled")
      return {
        waiting: false,
        message:
          "The previous message did not finish. Check this chat before starting another task.",
      }
    if (row?.status === "queued" || row?.status === "running")
      return {
        waiting: true,
        message:
          "The previous message is queued or running. Check again before starting another task.",
      }
    return {
      waiting: false,
      message:
        "Delivery is unconfirmed. Check this chat and Vault before starting another task.",
    }
  }
  return { read, start, finish, check }
}
