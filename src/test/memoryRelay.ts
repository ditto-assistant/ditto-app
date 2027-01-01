/** The package's in-memory relay, failing as Ditto's HTTP client does. */
import { setRelayError } from "@heyditto/sovereign-memory/testing/relay"
import { DittoBackendError } from "@/types/errors"

setRelayError(
  (status, code) => new DittoBackendError({ status, message: code, code })
)

export * from "@heyditto/sovereign-memory/testing/relay"
