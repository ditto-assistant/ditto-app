import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const FlyConnectionSchema = z.object({
  userId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type FlyConnection = z.infer<typeof FlyConnectionSchema>

const FlyStatusSchema = z.object({
  connected: z.boolean(),
  connection: FlyConnectionSchema.nullable().optional(),
})

export type FlyStatus = z.infer<typeof FlyStatusSchema>

export async function getFlyStatus(userId: string): Promise<FlyStatus> {
  if (import.meta.env.VITE_SIMULATOR) {
    return { connected: false, connection: null }
  }

  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/fly/status`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get Fly.io status: ${res.status}`)
  }
  const data = await res.json()
  return FlyStatusSchema.parse(data)
}

export async function saveFlyToken(
  userId: string,
  token: string
): Promise<FlyStatus> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/fly/token`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to save Fly.io token: ${res.status}`)
  }
  const data = await res.json()
  return FlyStatusSchema.parse(data)
}

export async function disconnectFly(userId: string): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/fly`,
    { method: "DELETE" }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to disconnect Fly.io: ${res.status}`)
  }
}
