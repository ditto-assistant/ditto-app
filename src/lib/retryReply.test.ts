import { expect, it } from "vitest"
import { onRetryReplyRequest, requestRetryReply } from "./retryReply"

it("reports a composer that threw as unavailable", async () => {
  const stop = onRetryReplyRequest(() => Promise.reject(new Error("boom")))
  await expect(requestRetryReply({ prompt: "Hi" })).resolves.toMatchObject({
    status: "unavailable",
  })
  stop()
})

it("passes the composer's own receipt through", async () => {
  const stop = onRetryReplyRequest(({ prompt }) =>
    Promise.resolve({ status: "failed" as const, reason: prompt })
  )
  await expect(requestRetryReply({ prompt: "Hi" })).resolves.toEqual({
    status: "failed",
    reason: "Hi",
  })
  stop()
})
