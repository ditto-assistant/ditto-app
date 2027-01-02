/**
 * Runs inside the browser: the real vault, on-device store, search index and
 * model against an in-memory relay, with synthetic memories.
 */
import type { SovereignTransport } from "@/api/sovereignMemory"
import { generateRecoveryCode } from "@heyditto/sovereign-memory/crypto"
import { openFactSession } from "@/lib/sovereign/facts"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { enrollSovereignVault } from "@heyditto/sovereign-memory/vault"
import { createMemoryRelay } from "@/test/memoryRelay"
import { roundTrip, server } from "./api"

const WORDS =
  "garden coffee river mountain project budget meeting doctor guitar recipe market window planet camera bicycle ocean teacher station letter library engine bridge summer winter forest kitchen painting train airport museum concert invoice contract design release server database deploy review ticket client partner family sister brother cousin birthday dinner breakfast holiday passport hotel ticket insurance mortgage garage printer keyboard monitor".split(
    " "
  )
function synthetic(count: number) {
  let seed = 7
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff)
  const text = (words: number) =>
    Array.from({ length: words }, () => {
      const word = WORDS[next() % WORDS.length]!
      // A long tail of rare words, as names and numbers give real memories.
      return next() % 9 === 0 ? word + (next() % 5000) : word
    }).join(" ")
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    title: text(6),
    description: text(15),
    prompt: text(40),
    response: text(160),
  }))
}

async function run(options: {
  memories: number
  latency: number
  answerMs: number
  typingMs: number
}) {
  const uid = "synthetic-" + crypto.randomUUID()
  const kgId = "user_memories_" + uid
  server.rows = synthetic(options.memories)
  server.enabled = false
  server.latency = 0
  const relay = createMemoryRelay(uid)
  const transport = Object.fromEntries(
    Object.entries(relay.transport).map(([name, call]) => [
      name,
      (...args: unknown[]) =>
        roundTrip(() =>
          (call as (...a: unknown[]) => Promise<unknown>)(...args)
        ),
    ])
  ) as unknown as SovereignTransport
  const ctx = {
    uid,
    transport,
    platform: "web" as const,
    current: () => true,
  }
  const code = generateRecoveryCode()
  const request = { kind: "recovery" as const, code }
  const enrolling = createBrowserDeviceStore()
  await enrollSovereignVault({
    ...ctx,
    store: enrolling,
    kgId,
    recoveryCode: code,
  })

  const results: Record<
    string,
    { ms: number; calls: number; longest: number; answered?: number }
  > = {}
  async function measure<T>(name: string, work: () => Promise<T>) {
    const calls = server.calls
    let longest = 0
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        longest = Math.max(longest, entry.duration)
    })
    observer.observe({ type: "longtask" })
    const started = performance.now()
    const value = await work()
    const ms = performance.now() - started
    await new Promise((resolve) => setTimeout(resolve, 50))
    observer.disconnect()
    results[name] = {
      ms: Math.round(ms),
      calls: server.calls - calls,
      longest: Math.round(longest),
    }
    return value
  }

  let copying = true
  const first = await openFactSession(
    { ...ctx, store: enrolling, current: () => copying },
    request
  )
  await measure("copy all memories", () => first.recall.migrate(() => {}))
  // Leave at once, so the first question below finds nothing ready.
  copying = false
  server.latency = options.latency
  server.answerMs = options.answerMs
  // Nothing is held in memory from the copy, and this device's own pushes
  // come back to be read once.
  const session = await measure("unlock", () =>
    openFactSession(
      { ...ctx, store: createBrowserDeviceStore({ keepMemories: true }) },
      request
    )
  )
  let { recall } = session
  await measure("open chat", () => recall.history())
  /** The whole step, and how long until the answer could be read. */
  async function question(name: string, text: string) {
    const started = performance.now()
    let shown = 0
    await measure(name, () =>
      recall.ask(text, "main", undefined, undefined, () => {
        shown = performance.now() - started
      })
    )
    results[name]!.answered = Math.round(shown)
  }
  await question("first question", "Where is my passport?")
  await question("next question", "When is the concert?")
  await question("question after that", "Who fixed the garage?")
  await measure("open another chat", () => recall.history("other"))
  // Unlock again: this vault has a conversation, so the search gets ready
  // while the owner types.
  const again = await measure("unlock again", () =>
    openFactSession(
      { ...ctx, store: createBrowserDeviceStore({ keepMemories: true }) },
      request
    )
  )
  await measure("open chat again", () => again.recall.history())
  recall = again.recall
  await new Promise((resolve) => setTimeout(resolve, options.typingMs))
  await question("question after typing", "Where is my passport?")
  await createBrowserDeviceStore().wipe(uid)
  return results
}
Object.assign(window, { runSovereignPerf: run })
