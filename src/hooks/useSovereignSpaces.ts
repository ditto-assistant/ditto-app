import { useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  type AppResponse,
  createSovereignGraph,
  GraphsListResponseSchema,
} from "@/api/appStore"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { useAuth } from "@/hooks/useAuth"
import {
  SOVEREIGN_STATUS_KEY,
  sovereignDeviceStore,
} from "@/hooks/useSovereignMemory"
import { SPACE_INFO_ID } from "@/lib/sovereign/agents"
import { zeroize } from "@/lib/sovereign/bytes"
import { withDeviceLock } from "@/lib/sovereign/deviceLock"
import {
  type AgentApproval,
  approveSpaceAgent,
  listSpaceAgents,
  removeSpaceAgent,
  type SpaceContext,
  startSovereignSpace,
} from "@/lib/sovereign/spaces"
import { type UnlockRequest, withVaultFactor } from "@/lib/sovereign/unlock"
import {
  loadVerifiedRoster,
  pullAndMerge,
  pushMemories,
  unlockRoot,
} from "@/lib/sovereign/vault"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useSecretMutation } from "@/lib/useSecretMutation"

const SPACES_KEY = "sovereignSpaces"
const SPACE_KEY = "sovereignSpace"
const MEMORY_PREFIX = "memory:"

/** A sovereign space is always its owner's, so this id is known here. */
const spaceKgId = (appID: string, uid: string) => `app_${appID}_${uid}`

const contextFor = (uid: string, appID: string): SpaceContext => ({
  uid,
  transport: sovereignHttpTransport,
  store: sovereignDeviceStore(),
  kgId: spaceKgId(appID, uid),
})

/** The person's own spaces. Callers keep the ones marked `sovereign`. */
export function useSovereignSpaces(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: SPACES_KEY,
    url: "/api/v5/graphs",
    schema: GraphsListResponseSchema,
    enabled,
    staleTime: 30_000,
  })
}

export interface SpaceMemory {
  id: string
  text: string
  updatedAt: number
  /** The agent that wrote it, or null for one of the person's devices. */
  agentId: string | null
}

export interface SpaceContent {
  /** False until this space has keys: an earlier setup did not finish. */
  ready: boolean
  memories: SpaceMemory[]
  agents: { agentId: string }[]
}

/** The space as this device decrypts it. Never written to the saved cache. */
export function useSovereignSpace(appID: Accessor<string>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: [SPACE_KEY, user()?.uid ?? "", appID()],
    enabled: !!user()?.uid && !!appID(),
    staleTime: 10_000,
    gcTime: 0,
    // An agent can write at any time.
    refetchInterval: 30_000,
    retry: false,
    queryFn: async (): Promise<SpaceContent> => {
      const uid = user()?.uid ?? ""
      const space = contextFor(uid, appID())
      return withDeviceLock(uid, async () => {
        await pullAndMerge(space)
        const state = await space.store.loadState(uid)
        const ns = state.namespaces[space.kgId]
        if (!ns) return { ready: false, memories: [], agents: [] }
        const agents = await listSpaceAgents(space)
        const device = await space.store.loadDevice(uid)
        const { devices } = await loadVerifiedRoster(
          await space.transport.keybag(),
          uid,
          device?.identityPub
        )
        const memories = (await space.store.readMemories(uid)).flatMap(
          (memory): SpaceMemory[] => {
            const text = memory.value?.text
            return memory.namespaceId === ns &&
              !memory.deleted &&
              memory.id !== SPACE_INFO_ID &&
              typeof text === "string"
              ? [
                  {
                    id: memory.id,
                    text,
                    updatedAt: memory.updatedAt,
                    agentId: devices.has(memory.deviceId)
                      ? null
                      : memory.deviceId,
                  },
                ]
              : []
          }
        )
        return {
          ready: true,
          memories: memories.sort((a, b) => b.updatedAt - a.updatedAt),
          agents: agents.map(({ agentId }) => ({ agentId })),
        }
      })
    },
  }))
}

function useRefresh() {
  const client = useQueryClient()
  return () =>
    Promise.all(
      [
        SPACES_KEY,
        SPACE_KEY,
        SOVEREIGN_STATUS_KEY,
        "accessibleKnowledgeGraphs",
      ].map((key) => client.invalidateQueries({ queryKey: [key] }))
    )
}

function useSignedInUid() {
  const { user } = useAuth()
  return () => {
    const uid = user()?.uid
    if (!uid) throw new Error("not signed in")
    return uid
  }
}

/**
 * Make a space and its keys. With `appID` it finishes a space whose keys were
 * never made. The unlock is checked before anything is created.
 */
export function useStartSovereignSpace() {
  const signedInUid = useSignedInUid()
  const refresh = useRefresh()
  return useSecretMutation(() => ({
    mutationFn: async (
      vars: { unlock: UnlockRequest } & ({ name: string } | { appID: string })
    ): Promise<string> => {
      const uid = signedInUid()
      const keybag = await sovereignHttpTransport.keybag()
      return withVaultFactor(keybag, vars.unlock, async (factor) => {
        const { lfrk, root } = await unlockRoot(keybag, uid, factor)
        zeroize(lfrk, root.metaKey)
        const created: Pick<AppResponse, "appID"> =
          "appID" in vars ? vars : await createSovereignGraph(vars.name, uid)
        await withDeviceLock(uid, () =>
          startSovereignSpace(contextFor(uid, created.appID), factor)
        )
        return created.appID
      })
    },
    onSettled: () => refresh(),
  }))
}

/** Add a memory, change one, or delete it with `text: null`. */
export function useWriteSpaceMemory(appID: Accessor<string>) {
  const signedInUid = useSignedInUid()
  const refresh = useRefresh()
  return useSecretMutation(() => ({
    mutationFn: async (vars: { id?: string; text: string | null }) => {
      const uid = signedInUid()
      const space = contextFor(uid, appID())
      await withDeviceLock(uid, async () => {
        // First what others wrote, so that this edit is the newest one.
        await pullAndMerge(space)
        await pushMemories({
          ...space,
          ops: [
            {
              id: vars.id ?? MEMORY_PREFIX + crypto.randomUUID(),
              ...(vars.text === null
                ? { value: null, deleted: true }
                : { value: { text: vars.text } }),
            },
          ],
        })
      })
    },
    onSettled: () => refresh(),
  }))
}

export function useApproveSpaceAgent(appID: Accessor<string>) {
  const signedInUid = useSignedInUid()
  const refresh = useRefresh()
  return useSecretMutation(() => ({
    mutationFn: async (connectCode: string): Promise<AgentApproval> => {
      const uid = signedInUid()
      return withDeviceLock(uid, () =>
        approveSpaceAgent(contextFor(uid, appID()), connectCode)
      )
    },
    onSettled: () => refresh(),
  }))
}

export function useRemoveSpaceAgent(appID: Accessor<string>) {
  const signedInUid = useSignedInUid()
  const refresh = useRefresh()
  return useSecretMutation(() => ({
    mutationFn: async (agentId: string) => {
      const uid = signedInUid()
      return withDeviceLock(uid, () =>
        removeSpaceAgent(contextFor(uid, appID()), agentId)
      )
    },
    onSettled: () => refresh(),
  }))
}
