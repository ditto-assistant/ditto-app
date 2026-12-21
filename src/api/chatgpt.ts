import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const ChatGPTUserSchema = z.object({
  accountId: z.string(),
  email: z.string().optional(),
  name: z.string().optional(),
  plan: z.string().optional(),
})

export const ChatGPTDeviceLoginSchema = z.object({
  status: z.literal("pending"),
  userCode: z.string(),
  verificationUrl: z.string(),
  verificationUriComplete: z.string().optional(),
  interval: z.number(),
  expiresAt: z.string(),
})

export const ChatGPTSessionSchema = z.object({
  status: z.enum(["unauthenticated", "pending", "authenticated", "expired"]),
  user: ChatGPTUserSchema.optional(),
  device: ChatGPTDeviceLoginSchema.optional(),
  tokenExpiresAt: z.string().optional(),
})

export type ChatGPTDeviceLogin = z.infer<typeof ChatGPTDeviceLoginSchema>
export type ChatGPTSession = z.infer<typeof ChatGPTSessionSchema>

export function startChatGPTLogin(): Promise<Result<ChatGPTDeviceLogin>> {
  return fetchDittoAPI("/api/v5/chatgpt/login", ChatGPTDeviceLoginSchema, {
    method: "POST",
  })
}

export function getChatGPTStatus(): Promise<Result<ChatGPTSession>> {
  return fetchDittoAPI("/api/v5/chatgpt/status", ChatGPTSessionSchema)
}

export function logoutChatGPT(): Promise<Result<ChatGPTSession>> {
  return fetchDittoAPI("/api/v5/chatgpt/logout", ChatGPTSessionSchema, {
    method: "POST",
  })
}
