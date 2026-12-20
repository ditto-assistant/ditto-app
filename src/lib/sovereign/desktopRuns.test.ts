import { expect, it, vi } from "vitest"
import { AutomationRunSchema, ProposedActionSchema } from "@/api/automations"
import { desktopPoll, readChannel, readScope } from "./desktopRuns"
import { desktopJob, desktopOwner, setJobs } from "./desktopOwner"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
const start = Date.now() + 60000
const at = new Date(start + 1000).toISOString()
const template = ProposedActionSchema.parse({
  id: "previous",
  userId: "owner",
  automationId: "job",
  runId: "previousRun",
  toolName: "search_memories",
  summary: "Waiting for a trusted device · search_memories",
  status: "applied",
  args: { queries: ["house"] },
  createdAt: at,
})
const run = AutomationRunSchema.parse({
  id: "run",
  automationId: "job",
  userId: "owner",
  status: "awaiting_approval",
  trigger: "scheduled",
  startedAt: at,
  createdAt: at,
  pendingActionsCount: 1,
})
const action = {
  ...template,
  status: "pending" as const,
  id: "next",
  runId: run.id,
}
const args = {
  account_id: "111111111111111111",
  channel_id: "222222222222222222",
  limit: 4,
  source: "live" as const,
}
const discord = {
  ...action,
  toolName: "discord_read_messages",
  summary: "Waiting for a trusted device · discord_read_messages",
  args,
}
function fixture() {
  const runs = vi.fn(async () => ({ ok: { runs: [run] } }))
  const detail = vi.fn(async () => ({
    ok: { run, actions: [action], events: [] },
  }))
  const execute = vi.fn(async () => ["private"])
  return { runs, detail, execute, current: () => true }
}
it("keeps running across distinct scheduled runs and skips replay and overlapping ticks", async () => {
  const gate = fixture()
  const poll = desktopPoll(template, gate)
  await Promise.all([poll(), poll()])
  await poll()
  expect(gate.execute).toHaveBeenCalledOnce()
  const second = { ...run, id: "two" }
  gate.runs.mockResolvedValue({ ok: { runs: [second] } })
  gate.detail.mockResolvedValue({
    ok: {
      run: second,
      actions: [{ ...action, id: "other", runId: "two" }],
      events: [],
    },
  })
  expect(await poll()).toEqual(["private"])
  expect(gate.execute).toHaveBeenCalledTimes(2)
})
it("drops a poll if its owner leaves while fetching detail", async () => {
  const gate = fixture()
  gate.detail.mockImplementation(async () => {
    gate.current = () => false
    return { ok: { run, actions: [action], events: [] } }
  })
  await desktopPoll(template, gate)()
  expect(gate.execute).not.toHaveBeenCalled()
})
it("retains a grant across visibility changes and clears on shell disposal", () => {
  const leave = desktopOwner(() => "owner")
  const stop = vi.fn(() => setJobs([]))
  setJobs([{ key: "job", stop }])
  document.dispatchEvent(new Event("visibilitychange"))
  expect(desktopJob("job")).toBeDefined()
  leave()
  expect(stop).toHaveBeenCalledOnce()
  expect(desktopJob("job")).toBeUndefined()
})
it.each([
  { source: "mirror" },
  { limit: 21 },
  { channel_id: "" },
  { account_id: "auto" },
  { cursor: "unsafe" },
])("rejects ambiguous reads %j", (patch) => {
  expect(readScope({ ...discord, args: { ...args, ...patch } })).toBeUndefined()
})
it("rejects changed Discord channel on confirmation", async () => {
  const gate = fixture()
  gate.detail.mockResolvedValue({
    ok: {
      run,
      actions: [
        { ...discord, args: { ...args, channel_id: "444444444444444444" } },
      ],
      events: [],
    },
  })
  await expect(desktopPoll(discord, gate)()).rejects.toThrow()
  expect(gate.execute).not.toHaveBeenCalled()
})
it("reads only the selected local account and rejects mixed results", async () => {
  const channelMessages = vi.fn(async () => [
    {
      accountId: args.account_id,
      channelId: args.channel_id,
      content: "local only",
    },
  ])
  const bridge = {
    channelAccounts: async () => [
      { connected: true, accountId: args.account_id },
    ],
    channelMessages,
  } as unknown as DesktopChannelBridge
  await expect(readChannel(bridge, args, () => true)).resolves.toEqual([
    "local only",
  ])
  expect(channelMessages).toHaveBeenCalledWith(
    "discord",
    args.channel_id,
    4,
    undefined,
    args.account_id
  )
  channelMessages.mockResolvedValue([
    { accountId: "other", channelId: args.channel_id, content: "private" },
  ])
  await expect(readChannel(bridge, args, () => true)).rejects.toThrow()
  await expect(readChannel(bridge, args, () => false)).rejects.toThrow()
  expect(channelMessages).toHaveBeenCalledTimes(2)
})
