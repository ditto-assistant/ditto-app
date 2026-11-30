"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawn } = require("node:child_process")
const policy = require("./security-key-policy.cjs")

function resolveHelperBinary({ appPath, resourcesPath, platform = process.platform }) {
  const binaryName =
    platform === "win32" ? "ditto-security-key.exe" : "ditto-security-key"
  const candidates = []
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, "channel-sidecars", binaryName))
  }
  if (appPath) {
    candidates.push(
      path.join(appPath, "desktop/runtime/native/bin", binaryName)
    )
  }
  candidates.push(path.resolve(__dirname, "../native/bin", binaryName))
  for (const candidate of candidates) {
    try {
      const st = fs.statSync(candidate)
      if (st.isFile()) return candidate
    } catch {
      // continue
    }
  }
  return null
}

function runNativeHelper({
  binary,
  request,
  timeoutMs,
  signal,
  onProgress = () => {},
}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({
        ok: false,
        errorName: "AbortError",
        errorCode: "cancelled",
        error: "Security key request was cancelled.",
      })
      return
    }

    let settled = false
    let timer = null
    let killTimer = null
    let pendingStopResult = null
    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      if (killTimer !== null) clearTimeout(killTimer)
      if (signal) signal.removeEventListener("abort", onAbort)
      resolve(result)
    }

    const child = spawn(binary, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })

    // Prevent unhandled EPIPE crashes if the helper exits before stdin finishes writing.
    child.stdin.on("error", () => {})

    // Wait for the helper process to actually close (releasing exclusive HID access)
    // before resolving an abort/timeout, force-killing after a short grace period.
    const stopHelper = (stopResult) => {
      if (settled || pendingStopResult) return
      pendingStopResult = stopResult
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      try {
        child.kill("SIGTERM")
      } catch {
        finish(stopResult)
        return
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
        finish(stopResult)
      }, 1500)
      killTimer.unref?.()
    }

    const onAbort = () => {
      stopHelper({
        ok: false,
        errorName: "AbortError",
        errorCode: "cancelled",
        error: "Security key request was cancelled.",
      })
    }
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true })
    }

    timer = setTimeout(() => {
      stopHelper({
        ok: false,
        errorName: "NotAllowedError",
        errorCode: "timeout",
        error: "Timed out waiting for your hardware security key.",
      })
    }, Math.max(5_000, Math.min(timeoutMs || 90_000, 120_000)))
    timer.unref?.()

    let stdoutBuf = ""
    let finalResp = null
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8")
      let nl
      while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (!line) continue
        try {
          const parsed = JSON.parse(line)
          if (parsed?.event === "touch_required" || parsed?.event === "pin_required") {
            onProgress(parsed.event)
          } else {
            finalResp = parsed
          }
        } catch {
          // ignore non-JSON diagnostic line
        }
      }
    })

    child.on("error", () => {
      if (pendingStopResult) {
        finish(pendingStopResult)
        return
      }
      finish({
        ok: false,
        errorName: "NotAllowedError",
        errorCode: "helper_unavailable",
        error: "Hardware security key helper could not start.",
      })
    })

    child.on("close", () => {
      if (pendingStopResult) {
        finish(pendingStopResult)
        return
      }
      if (finalResp && typeof finalResp === "object") {
        finish(finalResp)
        return
      }
      if (stdoutBuf.trim()) {
        try {
          finish(JSON.parse(stdoutBuf.trim()))
          return
        } catch {
          // fall through
        }
      }
      finish({
        ok: false,
        errorName: "NotAllowedError",
        errorCode: "no_key_response",
        error: "No hardware security key responded. Make sure your security key is plugged in and touch it when prompted.",
      })
    })

    try {
      child.stdin.end(`${JSON.stringify(request)}\n`)
    } catch {
      // close handler finishes cleanly
    }
  })
}

function createHardwareKeyAuthenticator({
  platform = process.platform,
  appPath,
  resourcesPath,
  helperBinary,
} = {}) {
  const resolveBinary = () =>
    helperBinary || resolveHelperBinary({ appPath, resourcesPath, platform })
  return {
    supported: policy.isPlatformSupported(platform),
    platform: policy.platformName(platform),
    helperAvailable: () => Boolean(resolveBinary()),
    async execute({ request, pin, parentHwnd, signal, onProgress }) {
      if (!policy.isPlatformSupported(platform)) {
        return {
          ok: false,
          errorName: "NotSupportedError",
          errorCode: "unsupported_platform",
          error:
            "Hardware security keys are currently supported on macOS and Windows only.",
        }
      }

      const clientData = policy.buildClientDataJSON({
        operation: request.operation,
        challenge: request.challenge,
        origin: request.origin,
        crossOrigin: request.crossOrigin,
        topOrigin: request.topOrigin,
      })

      const binary = resolveBinary()
      if (!binary) {
        return {
          ok: false,
          errorName: "NotAllowedError",
          errorCode: "helper_not_installed",
          error:
            "Hardware security key helper is not built in this Ditto Desktop package.",
        }
      }

      const authSel =
        request.authenticatorSelection &&
        typeof request.authenticatorSelection === "object"
          ? request.authenticatorSelection
          : undefined
      const residentKey =
        typeof request.residentKey === "string" && request.residentKey
          ? request.residentKey
          : typeof authSel?.residentKey === "string" && authSel.residentKey
            ? authSel.residentKey
            : authSel?.requireResidentKey === true
              ? "required"
              : undefined
      const attestation =
        typeof request.attestation === "string" && request.attestation
          ? request.attestation
          : undefined
      const userVerification =
        typeof request.userVerification === "string" && request.userVerification
          ? request.userVerification
          : typeof authSel?.userVerification === "string" &&
              authSel.userVerification
            ? authSel.userVerification
            : undefined

      const helperReq = {
        operation: request.operation,
        rpId: request.rpId,
        rpName: request.rpName,
        origin: request.origin,
        clientDataJSON: clientData.clientDataJSONBase64URL,
        clientDataHash: clientData.clientDataHashBase64URL,
        allowCredentials: request.allowCredentials,
        excludeCredentials: request.excludeCredentials,
        user: request.user,
        pubKeyCredParams: request.pubKeyCredParams,
        ...(parentHwnd ? { parentHwnd: String(parentHwnd) } : {}),
        userVerification,
        residentKey,
        attestation,
        authenticatorSelection: authSel,
        timeoutMs: request.timeoutMs,
        ...(typeof pin === "string" && pin.length > 0 ? { pin } : {}),
      }

      const res = await runNativeHelper({
        binary,
        request: helperReq,
        timeoutMs: request.timeoutMs,
        signal,
        onProgress,
      })

      if (!res?.ok || !res.credential) {
        return {
          ok: false,
          errorName: res?.errorName || "NotAllowedError",
          errorCode: res?.errorCode || "authenticator_failed",
          error: res?.error || "Hardware security key request failed.",
        }
      }

      // Always stamp Desktop's locally constructed clientDataJSON so the helper
      // cannot drift from the approved origin.
      return {
        ok: true,
        credential: {
          ...res.credential,
          type: "public-key",
          authenticatorAttachment: "cross-platform",
          clientDataJSON: clientData.clientDataJSONBase64URL,
        },
      }
    },
  }
}

module.exports = {
  createHardwareKeyAuthenticator,
  resolveHelperBinary,
}
