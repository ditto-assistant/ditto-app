import modelUrls from "counterparts-model-potion/model.safetensors?parts"
import vocabUrl from "counterparts-model-potion/vocab.txt?url"
import { createEmbedder } from "./embedding"

async function download(url: string) {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw new Error("Model unavailable")
  return response.arrayBuffer()
}
// The digest covers the joined file, so a missing or reordered part fails.
async function asset(urls: string[], expected: string) {
  const data = await new Blob(
    await Promise.all(urls.map(download))
  ).arrayBuffer()
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0")
  ).join("")
  if (digest !== expected) throw new Error("Model integrity check failed")
  return data
}
let pending: Promise<ReturnType<typeof createEmbedder>> | undefined
// Only the static, content-addressed model is shared across accounts.
export function loadEmbedder() {
  pending ??= Promise.all([
    asset(
      modelUrls,
      "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2"
    ),
    asset(
      [vocabUrl],
      "1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c"
    ),
  ])
    .then(([data, vocab]) =>
      createEmbedder(data, new TextDecoder().decode(vocab))
    )
    .catch((err: unknown) => {
      pending = undefined
      throw err
    })
  return pending
}
