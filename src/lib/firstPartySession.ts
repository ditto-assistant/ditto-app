import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"

const SESSION_PATH = "/api/v5/auth/session"

export async function syncFirstPartySession(user: User): Promise<void> {
  const token = await user.getIdToken()
  const response = await fetch(`${getAPIBaseURL()}${SESSION_PATH}`, {
    method: "POST",
    credentials: "include",
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    throw new Error(`shared session exchange failed (${response.status})`)
  }
}

export async function clearFirstPartySession(): Promise<void> {
  const response = await fetch(`${getAPIBaseURL()}${SESSION_PATH}`, {
    method: "DELETE",
    credentials: "include",
  })
  if (!response.ok && response.status !== 401) {
    throw new Error(`shared session logout failed (${response.status})`)
  }
}
