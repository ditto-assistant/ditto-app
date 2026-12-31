/**
 * Two choices let a signed-out chat use more of what is on this computer:
 * reading past Codex and Cursor chats, and sending excerpts to an engine that
 * runs elsewhere. The renderer may ask for either, but only the person can say
 * yes, in a native dialog that page code cannot answer. Turning them off never
 * asks.
 */
export type ConsentQuestion = {
  title: string
  message: string
  detail: string
  confirm: string
}
type Ask = (question: ConsentQuestion) => Promise<boolean>
type Call = (method: string, ...args: unknown[]) => Promise<unknown>

const codingChats: ConsentQuestion = {
  title: "Index coding chats",
  message: "Let Ditto read your past Codex and Cursor chats?",
  detail:
    "Ditto indexes them on this computer so local chat can search them. You can remove them again at any time.",
  confirm: "Index Chats",
}
const excerpts = (engine: string): ConsentQuestion => ({
  title: "Include excerpts",
  message: `Let Ditto send excerpts from this computer to ${engine}?`,
  detail:
    "Up to 4 matching excerpts from your indexed files, chats and saved memories go with each message to the provider this engine uses, and earlier replies that used them can be sent too. You can turn this off at any time.",
  confirm: "Include Excerpts",
})

export function createLocalChatConsent(ask: Ask) {
  let asking = false
  async function confirmed(question: ConsentQuestion) {
    // One dialog at a time, so a page cannot stack them.
    if (asking) return false
    asking = true
    try {
      return await ask(question)
    } finally {
      asking = false
    }
  }
  return {
    /** Resolves to whether the chats are being indexed. */
    async addCodingChats(call: Call) {
      if (!(await confirmed(codingChats))) return false
      await call("memory.add-coding-chats")
      return true
    },
    /** Resolves to the engines that may be given excerpts afterwards. */
    async setExcerpts(
      call: Call,
      request: unknown,
      label: (engineId: unknown) => string | null
    ) {
      const { engineId, allowed } = (request ?? {}) as Record<string, unknown>
      const engine = label(engineId)
      if (!engine) throw new Error("This engine cannot be given excerpts.")
      const yes = allowed === true && (await confirmed(excerpts(engine)))
      if (allowed === true && !yes) return null
      return call("localChat.set-excerpts", { engineId, allowed: yes })
    },
  }
}
