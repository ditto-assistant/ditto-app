// Earlier Desktop versions only persisted the generic X error code and text.
// Only a known rejection is safe to hand off. Never treat a timeout as one.
export function isRecoverableXReplyError(error: unknown): error is string {
  return (
    typeof error === "string" &&
    (error.startsWith("Ditto Browser stopped before sending. ") ||
      /^X rejected the request: HTTP 404( \[POST api\.x\.com\/graphql (CreateTweet|createTweetNoteTweetMutation), attempt [12], (empty|JSON|markup|text)(, X code \d{1,5})?\])?$/.test(
        error
      ))
  )
}
