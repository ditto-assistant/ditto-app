#!/usr/bin/env bash
set -euo pipefail
node node_modules/vitest/vitest.mjs run \
  src/components/modals/Settings/NativeRevenueCatBillingCard{,.v5}.test.tsx \
  src/components/modals/Settings/NativeBillingLink.test.tsx \
  src/api/billingResources.test.ts src/lib/testFlightBilling.test.ts \
  src/components/chat-message/MessageAction{s,Sheet}.test.tsx \
  src/lib/mobileLongPress.test.ts
