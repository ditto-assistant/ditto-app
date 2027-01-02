import { beforeEach, expect, it, vi } from "vitest"
import { PUSH_CATEGORIES } from "@/lib/pushCategories"
import { createAndroidNotificationChannels } from "./androidNotificationChannels"

const mocks = vi.hoisted(() => ({
  listChannels: vi.fn(),
  createChannel: vi.fn(),
}))
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: mocks,
  Importance: { Default: 3, High: 4 },
  Visibility: { Private: 0 },
}))

const t = ((text: string) => text) as never
const created = () =>
  Object.fromEntries(
    mocks.createChannel.mock.calls.map(([channel]) => [channel.id, channel])
  )

beforeEach(() => {
  mocks.listChannels.mockReset().mockResolvedValue({ channels: [] })
  mocks.createChannel.mockReset().mockResolvedValue(undefined)
})

it("creates a channel for every category on a new install", async () => {
  await createAndroidNotificationChannels(t)
  const channels = created()
  expect(Object.keys(channels)).toEqual(PUSH_CATEGORIES.map(({ id }) => id))
  expect(channels.ditto_approvals.importance).toBe(4)
  expect(channels.ditto_problems.importance).toBe(4)
  expect(channels.ditto_replies.importance).toBe(3)
  expect(channels.ditto_replies.vibration).toBe(true)
})

it("keeps what someone turned off or silenced in the two old channels", async () => {
  mocks.listChannels.mockResolvedValue({
    channels: [
      { id: "ditto_attention", importance: 2, vibration: false },
      { id: "ditto_updates", importance: 0, vibration: true },
    ],
  })
  await createAndroidNotificationChannels(t)
  const channels = created()
  expect(channels.ditto_approvals).toMatchObject({
    importance: 2,
    vibration: false,
  })
  for (const { id, urgent } of PUSH_CATEGORIES) {
    expect(channels[id].importance, id).toBe(urgent ? 2 : 0)
  }
})

it("does not touch a category that was already changed by itself", async () => {
  mocks.listChannels.mockResolvedValue({
    channels: [
      { id: "ditto_updates", importance: 0 },
      { id: "ditto_replies", importance: 4 },
    ],
  })
  await createAndroidNotificationChannels(t)
  expect(created().ditto_replies.importance).toBe(4)
})

it("creates nothing when the old channels can't be read", async () => {
  mocks.listChannels.mockRejectedValue(new Error("unavailable"))
  await expect(createAndroidNotificationChannels(t)).rejects.toThrow()
  expect(mocks.createChannel).not.toHaveBeenCalled()
})
