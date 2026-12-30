/**
 * The memory together with the graph it is in, so that acting on it later
 * (delete, feedback) names that graph and not the person's main one.
 *
 * The server's own answer wins; `readFrom` is the graph the read was scoped to.
 * The person's main graph becomes "", as everywhere else in the app.
 */
export function withMemoryGraph<T extends { kgID?: string }>(
  memory: T,
  uid: string,
  readFrom: string | undefined
): T {
  const kgID = memory.kgID || readFrom
  return { ...memory, kgID: kgID === `user_memories_${uid}` ? "" : kgID }
}
