import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_PREFERENCES } from "@/constants"
import type { AgentModel } from "@/api/agentModel"
import type { LLMModel } from "@/api/services"
import type { BillingResources } from "@/api/billingResources"
import { resourcesFixture } from "./Settings/resourceBilling.test.fixtures"

const mocks = vi.hoisted(() => ({
  billing: undefined as BillingResources | undefined,
  savedKeys: undefined as
    | {
        provider: string
        label: string
        enabled: boolean
        configured: boolean
      }[]
    | undefined,
  graph: {
    ready: true,
    canWrite: true,
    companyID: undefined as string | undefined,
    kgID: "main",
  },
  billingError: false,
  // Whether the setup chat can draw the provider keys (agreed, on screen).
  keysInSetup: false,
  // Feature flags by key; every flag is off unless a test turns it on.
  flags: {} as Record<string, boolean>,
  fusionEnabled: false,
  fusionCanPersist: true,
  fusionToggle: vi.fn(),
  fusionSetEnabled: vi.fn(),
  toastError: vi.fn(),
  billingRefetch: vi.fn(),
  autoOnly: undefined as undefined | (() => boolean),
  promptModels: [] as LLMModel[],
  updatePreferences: vi.fn(),
  hasNextPromptModels: false,
  fetchNextPromptModels: vi.fn(),
  maybeWarnBeforeModelSelect: vi.fn((_model: LLMModel, select: () => void) =>
    select()
  ),
  track: vi.fn(),
  triggerHaptic: vi.fn(),
  showConfirmationDialog: vi.fn(),
  platformInfo: {
    isMobile: false,
    isTablet: false,
  },
  preferences: {
    mainModel: "openrouter/current-model",
    reasoningEffort: "",
  },
  preferencesLoading: false,
  preferencesError: false,
  // The model of the agent whose chat the picker was opened from.
  agentView: undefined as AgentModel | undefined,
  agentLoading: false,
  agentError: false as boolean | (() => boolean),
  agentRefetch: vi.fn(),
  saveAgentModel: vi.fn(),
  servicesOptions: undefined as
    | { teeOnly?: () => boolean; enabled?: () => boolean }
    | undefined,
}))
vi.mock("@/components/onboarding/conversationalOnboardingState", () => ({
  useProviderKeysInSetup: () => () => mocks.keysInSetup,
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.billing,
    query: {
      get isError() {
        return mocks.billingError
      },
      refetch: mocks.billingRefetch,
    },
  }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => mocks.savedKeys,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph,
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    CircleAlert: Icon,
    Info: Icon,
    Layers: Icon,
    Loader2: Icon,
    Lock: Icon,
    RefreshCw: Icon,
    Search: Icon,
    Star: Icon,
    X: Icon,
  }
})

vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  featuresQueryKey: (uid: string | undefined) => ["features", uid],
  useFeature: (key: string) => () => mocks.flags[key] === true,
  useFeaturesAnswer: () => () => "current",
}))

vi.mock("@/components/model-preferences/AutoModelControl", () => ({
  AutoModelControl: (props: {
    level: string | undefined
    lockedToAuto?: boolean
    disabled?: boolean
    onChange: (level: string) => void
    onPick?: () => void
  }) => (
    <div
      data-testid="auto-model-control"
      data-level={props.level ?? "off"}
      data-locked={String(!!props.lockedToAuto)}
      data-disabled={String(!!props.disabled)}
    >
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => {
          props.onChange("balanced")
          props.onPick?.()
        }}
      >
        auto balanced
      </button>
    </div>
  ),
}))

vi.mock("@/components/model-preferences/ModelDetails", () => ({
  ModelDetails: () => null,
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => (
    <button {...props}>{props.children}</button>
  ),
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { children: JSX.Element }) => (
    <div data-testid="model-picker-dialog">{props.children}</div>
  ),
  DialogContent: (props: {
    children: JSX.Element
    class?: string
    ref?: (element: HTMLDivElement) => void
  }) => (
    <div ref={props.ref} class={props.class}>
      {props.children}
    </div>
  ),
  DialogHeader: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
  DialogTitle: (props: { children: JSX.Element; class?: string }) => (
    <h2 class={props.class}>{props.children}</h2>
  ),
}))

vi.mock("@/components/ui/input", () => ({
  Input: (props: JSX.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: (props: { children: JSX.Element }) => (
    <div>{props.children}</div>
  ),
  TooltipTrigger: (props: { children: JSX.Element }) => <>{props.children}</>,
}))

vi.mock("@/components/model-preferences/ModelBillingSource", () => ({
  ModelBillingSource: (props: { provider: string }) => (
    <div data-testid="billing-source" data-provider={props.provider} />
  ),
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: (options?: {
    teeOnly?: () => boolean
    enabled?: () => boolean
  }) => {
    mocks.servicesOptions = options
    return {
      promptModels: () =>
        options?.enabled && !options.enabled() ? [] : mocks.promptModels,
      isLoadingPromptModels: () => false,
      isErrorPromptModels: () => false,
      refetchPromptModels: vi.fn(),
      hasNextPromptModels: () => mocks.hasNextPromptModels,
      isFetchingNextPromptModels: () => false,
      fetchNextPromptModels: mocks.fetchNextPromptModels,
    }
  },
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: (_graph: unknown, autoOnly?: () => boolean) => {
    mocks.autoOnly = autoOnly
    return {
      preferences: mocks.preferences,
      updatePreferences: mocks.updatePreferences,
      get isLoading() {
        return mocks.preferencesLoading
      },
      get isError() {
        return mocks.preferencesError
      },
      isPending: false,
      pendingModel: undefined,
    }
  },
}))

vi.mock("@/hooks/useAgentModel", () => ({
  useAgentModel: (target: () => unknown) => {
    const view = () => (target() ? mocks.agentView : undefined)
    return {
      view,
      ownModel: () =>
        view()?.source === "agent" ? mocks.agentView?.model : undefined,
      isLoading: () => !!target() && mocks.agentLoading,
      isError: () =>
        !!target() &&
        (typeof mocks.agentError === "function"
          ? mocks.agentError()
          : mocks.agentError),
      refetch: mocks.agentRefetch,
    }
  },
  useSaveAgentModel: () => mocks.saveAgentModel,
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => mocks.fusionEnabled,
    canPersist: () => mocks.fusionCanPersist,
    count: () => 0,
    setEnabled: mocks.fusionSetEnabled,
    toggleModel: mocks.fusionToggle,
    isModelInFusion: () => false,
  }),
}))

vi.mock("@/hooks/useModelCuration", () => ({
  useModelCuration: () => ({
    isPending: false,
    data: { starredModelIds: [], dittoPicks: [] },
  }),
  useStarModel: () => ({ mutate: vi.fn() }),
  useUnstarModel: () => ({ mutate: vi.fn() }),
}))

vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({
    maybeWarnBeforeModelSelect: mocks.maybeWarnBeforeModelSelect,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isPending: false, data: { planTier: 2 } }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => false,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

// Its own tests cover it (TrajectoryControl.test.tsx); it reads the signed-in
// account, which this file does not provide.
vi.mock("@/components/model-preferences/TrajectoryControl", () => ({
  TrajectoryControl: () => null,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: mocks.triggerHaptic,
  VibrationPatterns: { Success: [10], Warning: [20] },
  HapticPattern: { Medium: 15 },
}))

vi.mock("@/lib/modal-accessibility", () => ({
  restoreFocusAfterModalClose: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mocks.platformInfo,
}))

vi.mock("@/lib/vendor-utils", () => ({
  VENDOR_COLORS: { openai: "var(--muted)" },
  getModelIcon: () => <span data-testid="model-icon" />,
}))

import { ModelSwitchModal } from "./ModelSwitchModal"
import type { ComponentProps, JSX } from "@solidjs/web"
import { requestSettings } from "@/hooks/useHomeScreen"
import { setSettingsHeld } from "@/lib/settingsHold"

function model(
  name: string,
  displayName: string,
  releaseTimestamp: number
): LLMModel {
  return {
    name: `openrouter/${name}`,
    openrouterName: `openrouter/${name}`,
    displayName,
    description: `${displayName} description`,
    version: "OpenRouter",
    provider: "openai",
    modelFamily: "openai",
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 5,
    maxReasoningLevel: 0,
    releaseTimestamp,
  }
}

function highlightedRow(container: HTMLElement) {
  return container.querySelector('[data-keyboard-highlighted="true"]')
}

describe("ModelSwitchModal keyboard search navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(mocks.graph, {
      ready: true,
      canWrite: true,
      companyID: undefined,
      kgID: "main",
    })
    mocks.billingError = false
    mocks.keysInSetup = false
    mocks.flags = {}
    mocks.autoOnly = undefined
    mocks.agentView = undefined
    mocks.agentLoading = false
    mocks.agentError = false
    mocks.saveAgentModel.mockReset().mockResolvedValue(undefined)
    mocks.fusionEnabled = false
    mocks.fusionCanPersist = true
    mocks.fusionSetEnabled.mockReset()
    mocks.fusionToggle.mockReset().mockReturnValue(true)
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.savedKeys = undefined
    mocks.hasNextPromptModels = false
    Object.assign(mocks.platformInfo, { isMobile: false, isTablet: false })
    Object.assign(mocks.preferences, {
      mainModel: "openrouter/current-model",
      reasoningEffort: "",
    })
    mocks.promptModels = [
      model("model-alpha", "Model Alpha", 2),
      model("model-beta", "Model Beta", 1),
    ]
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
  })

  it("explains read-only Fusion access after billing has resolved", () => {
    Object.assign(mocks.graph, {
      companyID: "org",
      ready: true,
      canWrite: false,
    })
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(screen.getByText("Read-only workspace")).toBeTruthy()
    expect(
      screen.getByRole("switch", { name: "Toggle Fusion mode" })
    ).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(screen.getByRole("switch", { name: "Toggle Fusion mode" }))
    flush()
    expect(mocks.fusionToggle).not.toHaveBeenCalled()
    expect(screen.queryByText("Checking model access…")).toBeNull()
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const agent = { threadId: "agent-1", kgId: "" }
  const agentView = (
    agentModel: string,
    extra: Partial<AgentModel> = {}
  ): AgentModel => ({
    model: agentModel || "ditto/auto",
    accountModel: "ditto/auto",
    agentModel,
    source: agentModel ? "agent" : "account",
    agentModelUnavailable: false,
    agentId: "agent-1",
    kgId: "",
    ...extra,
  })
  const level = () =>
    screen.getByTestId("auto-model-control").getAttribute("data-level")

  it("shows and changes the agent's own model, not the account's", () => {
    Object.assign(mocks.preferences, { mainModel: "ditto/auto" })
    mocks.agentView = agentView("ditto/auto-thorough")
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(level()).toBe("thorough")
    expect(screen.getByTestId("model-picker-scope")).toHaveTextContent(
      "Set for this agent. Account default: Auto · Quick"
    )

    fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
    flush()
    expect(mocks.saveAgentModel).toHaveBeenLastCalledWith("ditto/auto-balanced")
    fireEvent.click(screen.getByRole("button", { name: "Select Model Alpha" }))
    flush()
    expect(mocks.saveAgentModel).toHaveBeenLastCalledWith(
      "openrouter/model-alpha"
    )
    fireEvent.click(screen.getByRole("button", { name: "Use account default" }))
    flush()
    expect(mocks.saveAgentModel).toHaveBeenLastCalledWith("")
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
  })

  it("leaves Fusion out while the agent has its own model", () => {
    mocks.fusionEnabled = true
    mocks.agentView = agentView("openrouter/model-beta")
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(
      screen.queryByRole("switch", { name: "Toggle Fusion mode" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Select Model Alpha" }))
    flush()
    expect(mocks.fusionToggle).not.toHaveBeenCalled()
    expect(mocks.saveAgentModel).toHaveBeenCalledWith("openrouter/model-alpha")
  })

  it("says it changes the account default for an agent without its own model", () => {
    Object.assign(mocks.preferences, { mainModel: "ditto/auto" })
    mocks.agentView = agentView("")
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(level()).toBe("quick")
    expect(screen.getByTestId("model-picker-scope")).toHaveTextContent(
      "This is your account default."
    )
    fireEvent.click(screen.getByRole("button", { name: "Select Model Alpha" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenCalled()
    expect(mocks.saveAgentModel).not.toHaveBeenCalled()
  })

  it("explains an agent model the plan can't use", () => {
    mocks.agentView = agentView("openrouter/model-beta", {
      model: "ditto/auto",
      source: "account",
      agentModelUnavailable: true,
    })
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(screen.getByText(/This agent is set to/).textContent).toContain(
      "Model Beta"
    )
  })

  it("offers nothing to change until the agent's model is known", () => {
    mocks.agentLoading = true
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(screen.getByText("Loading this agent's model…")).toBeTruthy()
    expect(screen.queryByTestId("auto-model-control")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Select Model Alpha" }))
    flush()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
  })

  it("offers Retry, and changes nothing, when the agent's model can't be loaded", () => {
    mocks.agentError = true
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load this agent's model."
    )
    expect(screen.queryByText(/This is your account default/)).toBeNull()
    expect(screen.queryByTestId("auto-model-control")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Select Model Alpha" }))
    flush()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
    expect(mocks.saveAgentModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(mocks.agentRefetch).toHaveBeenCalled()
  })

  it.each(["success", "failure", "moved"])(
    "keeps model retry focus safe on %s",
    async (outcome) => {
      const [error, setError] = createSignal(true)
      mocks.agentError = error
      const pending = Promise.withResolvers<void>()
      mocks.agentRefetch.mockImplementationOnce(() => {
        setError(false)
        return pending.promise
      })
      render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
      const retry = screen.getByRole("button", { name: "Retry" })
      const scope = screen.getByTestId("model-picker-scope")
      retry.focus()
      await fireEvent.click(retry)
      flush()
      expect.soft(scope).toHaveFocus()
      const search = screen.getByPlaceholderText("Search models")
      if (outcome === "moved") search.focus()
      setError(outcome !== "success")
      flush()
      pending.resolve()
      await pending.promise
      await new Promise((resolve) => requestAnimationFrame(resolve))
      if (outcome === "failure") {
        const again = screen.getByRole("button", { name: "Retry" })
        expect.soft(again).toHaveFocus()
        expect(
          await fireEvent.keyDown(again, { key: "Enter", repeat: true })
        ).toBe(false)
        expect(
          await fireEvent.keyDown(again, {
            key: "Enter",
            repeat: true,
            isComposing: true,
          })
        ).toBe(true)
      } else expect(outcome === "moved" ? search : scope).toHaveFocus()
    }
  )

  it("shows a failed save in the picker", async () => {
    mocks.agentView = agentView("ditto/auto-thorough")
    mocks.saveAgentModel.mockRejectedValue(new Error("down"))
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} agent={agent} />)
    fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't change this agent's model"
    )
  })

  it("falls back to the current Ditto Picks when the API returns none", () => {
    const pick = (id: string, displayName: string): LLMModel => ({
      ...model(id, displayName, 1),
      name: id,
      openrouterName: id,
    })
    mocks.promptModels = [
      model("model-alpha", "Model Alpha", 2),
      pick("anthropic/claude-opus-5.6", "Claude Opus 5.6"),
      pick("google/gemini-helium", "Gemini Helium"),
      pick("anthropic/claude-haiku-5.5", "Claude Haiku 5.5"),
    ]
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)

    const names = screen
      .getAllByRole("button", { name: /^Select / })
      .map((row) => row.getAttribute("aria-label"))
    expect(screen.getByText("Ditto Picks")).toBeTruthy()
    expect(names).toEqual([
      "Select Claude Haiku 5.5",
      "Select Gemini Helium",
      "Select Claude Opus 5.6",
      "Select Model Alpha",
    ])
    expect(screen.getAllByText("Recommended")).toHaveLength(1)
  })

  it("blocks Auto and model writes in an entitled read-only company workspace", () => {
    Object.assign(mocks.graph, {
      companyID: "org",
      kgID: "org-kg",
      canWrite: false,
    })
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
      "data-disabled",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
    flush()
    const modelButton = screen.getByRole("button", {
      name: "Select Model Alpha",
    })
    expect(modelButton).toBeDisabled()
    expect(
      screen.getByRole("switch", { name: "Toggle Fusion mode" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByText("Read-only workspace")).toBeTruthy()
    fireEvent.click(modelButton)
    flush()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
    expect(mocks.maybeWarnBeforeModelSelect).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "explains a rejected Fusion toggle (canPersist=%s)",
    (canPersist) => {
      mocks.fusionEnabled = true
      mocks.fusionCanPersist = canPersist
      mocks.fusionToggle.mockReturnValue(false)
      render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Add Model Alpha to fusion" })
      )
      flush()
      expect(mocks.fusionToggle).toHaveBeenCalledOnce()
      expect(mocks.toastError).toHaveBeenCalledWith(
        canPersist
          ? "You can fuse up to 5 models"
          : "Sign in or switch to a writable workspace to use Fusion"
      )
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
    }
  )
  it("keeps manual models unavailable until billing entitlements resolve", () => {
    mocks.billing = undefined
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByText("Model Alpha")).toBeNull()
    expect(screen.queryByText(/Your plan uses Auto/)).toBeNull()
    expect(screen.getByText("Checking model access…")).toBeTruthy()
    expect(screen.queryByTestId("auto-model-control")).toBeNull()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
  })
  it("keeps unresolved entitlements fail closed and offers a retry on fetch failure", () => {
    mocks.billing = undefined
    mocks.billingError = true
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(
      screen.getByText("Could not check model access. Please try again.")
    ).toBeTruthy()
    expect(screen.queryByText(/Your plan uses Auto/)).toBeNull()
    expect(screen.queryByText("Model Alpha")).toBeNull()
    expect(screen.queryByTestId("auto-model-control")).toBeNull()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    expect(mocks.billingRefetch).toHaveBeenCalledOnce()
  })
  describe("Auto", () => {
    const open = () =>
      render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    it.each(["free", "payg", "solo"])(
      "keeps flexible %s on Auto and offers an upgrade instead of manual models",
      (planKey) => {
        mocks.billing = resourcesFixture({
          planKey,
          billingModel: "flexible_credits",
          features: {
            review: true,
            customDomains: false,
            remoteControl: true,
            manualModels: false,
            paidChatConnections: true,
          },
        })
        open()
        expect(screen.getByText(/Your plan uses Auto/)).toBeTruthy()
        expect(mocks.autoOnly?.()).toBe(true)
        expect(screen.queryByPlaceholderText("Search models")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
        flush()
        expect(mocks.updatePreferences).toHaveBeenCalledExactlyOnceWith({
          mainModel: "ditto/auto-balanced",
          reasoningEffort: "",
        })
      }
    )

    it("offers a provider key in the setup chat instead of plans during setup (DITTO-2778)", () => {
      mocks.billing = resourcesFixture({
        planKey: "free",
        billingModel: "flexible_credits",
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      })
      // Control: outside setup the picker offers plans, in Settings.
      const first = open()
      expect(screen.getByRole("button", { name: "Compare plans" })).toBeTruthy()
      expect(
        screen.queryByRole("button", { name: "Add a provider key" })
      ).toBeNull()
      first.unmount()

      setSettingsHeld(true)
      // The setup chat and its keys card ship behind inbox_first_setup.
      mocks.flags.inbox_first_setup = true
      mocks.keysInSetup = true
      try {
        const onClose = vi.fn()
        render(() => <ModelSwitchModal isOpen onClose={onClose} />)
        expect(
          screen.queryByRole("button", { name: "Compare plans" })
        ).toBeNull()
        fireEvent.click(
          screen.getByRole("button", { name: "Add a provider key" })
        )
        expect(onClose).toHaveBeenCalledOnce()
        // The held request the setup chat answers with its keys card.
        expect(requestSettings).toHaveBeenCalledExactlyOnceWith("models")
      } finally {
        setSettingsHeld(false)
      }
    })

    it("offers no action during setup while the setup chat cannot draw the keys (before consent, say)", () => {
      mocks.billing = resourcesFixture({
        planKey: "free",
        billingModel: "flexible_credits",
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      })
      setSettingsHeld(true)
      mocks.flags.inbox_first_setup = true
      mocks.keysInSetup = false
      try {
        render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
        // The plan line stays; neither Settings nor a dead keys button.
        expect(screen.getByText(/Your plan uses Auto/)).toBeTruthy()
        expect(
          screen.queryByRole("button", { name: "Add a provider key" })
        ).toBeNull()
        expect(
          screen.queryByRole("button", { name: "Compare plans" })
        ).toBeNull()
        expect(requestSettings).not.toHaveBeenCalled()
      } finally {
        setSettingsHeld(false)
      }
    })

    it("offers no action during setup while the holdout's arm is unknown (DITTO-2989)", () => {
      mocks.billing = resourcesFixture({
        planKey: "free",
        billingModel: "flexible_credits",
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      })
      setSettingsHeld(true)
      mocks.flags.inbox_first_setup = true
      mocks.flags.inbox_first_setup_holdout = true
      mocks.keysInSetup = true
      try {
        render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
        expect(
          screen.queryByRole("button", { name: "Add a provider key" })
        ).toBeNull()
        expect(
          screen.queryByRole("button", { name: "Compare plans" })
        ).toBeNull()
      } finally {
        mocks.flags.inbox_first_setup_holdout = false
        setSettingsHeld(false)
      }
    })

    it("keeps offering plans during setup while the setup chat is off", () => {
      mocks.billing = resourcesFixture({
        planKey: "free",
        billingModel: "flexible_credits",
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      })
      setSettingsHeld(true)
      // Even where the chat could draw the keys, the flag keeps main's route.
      mocks.keysInSetup = true
      try {
        const onClose = vi.fn()
        render(() => <ModelSwitchModal isOpen onClose={onClose} />)
        // Exactly as before the setup chat: no keys route to a card that is
        // not drawn; Compare plans asks for Settings, which setup answers
        // with its notice.
        expect(
          screen.queryByRole("button", { name: "Add a provider key" })
        ).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
        expect(onClose).toHaveBeenCalledOnce()
        expect(requestSettings).toHaveBeenCalledExactlyOnceWith()
      } finally {
        setSettingsHeld(false)
      }
    })

    it("lets Plus pick the models its own key runs, without Fusion", () => {
      mocks.billing = resourcesFixture({
        planKey: "solo",
        billingModel: "flexible_credits",
        features: {
          review: true,
          customDomains: false,
          remoteControl: true,
          manualModels: false,
          paidChatConnections: true,
        },
      })
      mocks.savedKeys = [
        { provider: "openrouter", label: "", enabled: true, configured: true },
      ]
      open()
      expect(screen.queryByText(/Your plan uses Auto/)).toBeNull()
      expect(screen.getByText(/your own provider keys run/)).toBeTruthy()
      expect(mocks.autoOnly?.()).toBe(false)
      expect(screen.getByPlaceholderText("Search models")).toBeTruthy()
      expect(screen.getByText("Fusion requires Pro")).toBeTruthy()
      fireEvent.click(
        screen.getByRole("switch", { name: "Toggle Fusion mode" })
      )
      flush()
      expect(mocks.fusionToggle).not.toHaveBeenCalled()
    })

    it("hides manual models and Fusion while model access is loading", () => {
      mocks.billing = undefined
      open()
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking model access"
      )
      expect(screen.queryByPlaceholderText("Search models")).toBeNull()
      expect(screen.queryByTestId("fusion-mode-control")).toBeNull()
      expect(screen.queryByTestId("auto-model-control")).toBeNull()
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
    })

    it("is offered to everyone, and is off until chosen", () => {
      open()

      expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
        "data-level",
        "off"
      )
    })

    it("stores the chosen level as the model and clears the replaced model's thinking effort", () => {
      open()

      expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
        "data-level",
        "off"
      )
      fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
      flush()

      // Auto picks the effort per message; none is left over from before.
      expect(mocks.updatePreferences).toHaveBeenCalledExactlyOnceWith({
        mainModel: "ditto/auto-balanced",
        reasoningEffort: "",
      })
    })

    it("uses a supported manual reasoning default when selecting a model from Auto", () => {
      Object.assign(mocks.preferences, {
        mainModel: "ditto/auto",
        reasoningEffort: "",
      })
      mocks.promptModels[0] = {
        ...mocks.promptModels[0],
        maxReasoningLevel: 3,
        reasoningEfforts: ["low", "medium", "high"],
      }
      open()
      fireEvent.click(
        screen.getByRole("button", { name: "Select Model Alpha" })
      )
      flush()
      expect(mocks.updatePreferences).toHaveBeenCalledExactlyOnceWith({
        mainModel: "openrouter/model-alpha",
        reasoningEffort: "medium",
      })
    })

    it("shows Auto and balanced on a fresh account and preserves an explicit quick choice", () => {
      Object.assign(mocks.preferences, {
        mainModel: DEFAULT_PREFERENCES.mainModel,
        reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
      })
      const fresh = open()
      expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
        "data-level",
        "balanced"
      )
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
      fresh.unmount()

      Object.assign(mocks.preferences, { mainModel: "ditto/auto" })
      open()
      expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
        "data-level",
        "quick"
      )
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
    })

    it.each(["dialog", "drawer"] as const)(
      "is picked with one tap, which closes the %s",
      (presentation) => {
        const onClose = vi.fn()
        render(() => (
          <ModelSwitchModal
            isOpen
            onClose={onClose}
            presentation={presentation}
          />
        ))
        fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
        flush()
        expect(mocks.updatePreferences).toHaveBeenCalledExactlyOnceWith({
          mainModel: "ditto/auto-balanced",
          reasoningEffort: "",
        })
        expect(onClose).toHaveBeenCalledOnce()
      }
    )

    it("replaces Fusion, which would otherwise answer in its place", () => {
      mocks.fusionEnabled = true
      Object.assign(mocks.preferences, { mainModel: "ditto/auto" })
      open()
      expect(screen.getByTestId("auto-model-control")).toHaveAttribute(
        "data-level",
        "off"
      )
      fireEvent.click(screen.getByRole("button", { name: "auto balanced" }))
      flush()
      expect(mocks.fusionSetEnabled).toHaveBeenCalledExactlyOnceWith(false)
      expect(mocks.updatePreferences).toHaveBeenCalledOnce()
    })
  })

  it.each(["dialog", "drawer"] as const)(
    "keeps the %s payment source tied to the provider being browsed",
    (presentation) => {
      mocks.promptModels.push({
        ...model("claude-direct", "Claude Direct", 3),
        name: "anthropic/claude-direct",
        catalogProvider: "anthropic",
        provider: "anthropic",
      })
      render(() => (
        <ModelSwitchModal
          isOpen
          onClose={vi.fn()}
          presentation={presentation}
        />
      ))
      expect(screen.getByTestId("billing-source")).toHaveAttribute(
        "data-provider",
        "openrouter"
      )
      fireEvent.click(
        screen.getByRole("button", { name: /^Payment and Fusion/ })
      )
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }))
      flush()
      expect(screen.getByTestId("billing-source")).toHaveAttribute(
        "data-provider",
        "anthropic"
      )
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
    }
  )

  it("keeps the full drawer inline without taking focus or managing its closing presence", async () => {
    mocks.platformInfo.isMobile = true
    const triggerView = render(() => <button>Open models</button>)
    const trigger = triggerView.getByRole("button", { name: "Open models" })
    trigger.focus()
    const [isOpen, setIsOpen] = createSignal(true)
    const onClose = vi.fn()
    const { container } = render(() => (
      <div data-testid="composer-drawer">
        <ModelSwitchModal
          isOpen={isOpen()}
          onClose={onClose}
          presentation="drawer"
        />
      </div>
    ))
    const picker = within(container).getByRole("region", { name: "Models" })
    const input = within(picker).getByPlaceholderText("Search models")
    expect(screen.getByTestId("composer-drawer")).toContainElement(picker)
    expect(screen.queryByTestId("model-picker-dialog")).not.toBeInTheDocument()
    // Payment and Fusion wait behind one quiet row, so the first model is in
    // view; expanding it reveals both.
    const paymentToggle = within(picker).getByRole("button", {
      name: /^Payment and Fusion/,
    })
    expect(paymentToggle).toHaveAttribute("aria-expanded", "false")
    expect(within(picker).getByTestId("billing-source")).not.toBeVisible()
    expect(
      within(picker).queryByRole("switch", { name: "Toggle Fusion mode" })
    ).not.toBeInTheDocument()
    fireEvent.click(paymentToggle)
    flush()
    expect(paymentToggle).toHaveAttribute("aria-expanded", "true")
    expect(within(picker).getByTestId("billing-source")).toBeVisible()
    expect(
      within(picker).getByRole("switch", { name: "Toggle Fusion mode" })
    ).toBeInTheDocument()
    expect(
      within(picker).getByRole("button", { name: "Select Model Alpha" })
    ).toBeInTheDocument()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(trigger).toHaveFocus()
    expect(input).not.toHaveAttribute("autofocus")

    fireEvent.click(
      within(picker).getByRole("button", { name: "Close model picker" })
    )
    flush()
    expect(onClose).toHaveBeenCalledOnce()
    setIsOpen(false)
    flush()
    expect(within(container).getByRole("region", { name: "Models" })).toBe(
      picker
    )
    expect(within(picker).getByPlaceholderText("Search models")).toBe(input)
  })

  it("searches and selects from the inline mobile catalog through existing safeguards", () => {
    mocks.platformInfo.isMobile = true
    const onClose = vi.fn()
    render(() => (
      <ModelSwitchModal isOpen onClose={onClose} presentation="drawer" />
    ))
    const picker = screen.getByRole("region", { name: "Models" })
    const input = within(picker).getByPlaceholderText("Search models")
    fireEvent.input(input, { target: { value: "Beta" } })
    flush()
    expect(
      within(picker).queryByRole("button", { name: "Select Model Alpha" })
    ).not.toBeInTheDocument()
    fireEvent.click(
      within(picker).getByRole("button", { name: "Select Model Beta" })
    )
    flush()
    expect(mocks.maybeWarnBeforeModelSelect).toHaveBeenCalledWith(
      mocks.promptModels[1],
      expect.any(Function),
      { inUse: false }
    )
    expect(mocks.updatePreferences).toHaveBeenCalledWith({
      mainModel: "openrouter/model-beta",
      reasoningEffort: "",
    })
    // Picking a model ends the errand: the sheet gets out of the draft's way.
    expect(onClose).toHaveBeenCalledOnce()
    expect(within(picker).getByPlaceholderText("Search models")).toBe(input)
    expect(input).toHaveValue("Beta")
  })

  it("keeps the mobile sheet open until a deferred data-policy warning confirms", () => {
    mocks.platformInfo.isMobile = true
    let confirm: (() => void) | undefined
    mocks.maybeWarnBeforeModelSelect.mockImplementationOnce(
      (_model: LLMModel, select: () => void) => {
        confirm = select
      }
    )
    const onClose = vi.fn()
    render(() => (
      <ModelSwitchModal isOpen onClose={onClose} presentation="drawer" />
    ))
    const picker = screen.getByRole("region", { name: "Models" })
    fireEvent.click(
      within(picker).getByRole("button", { name: "Select Model Beta" })
    )
    flush()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    confirm?.()
    flush()
    expect(mocks.updatePreferences).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("keeps the mobile sheet open when a confirmed pick turns out to change nothing", () => {
    mocks.platformInfo.isMobile = true
    let confirm: (() => void) | undefined
    mocks.maybeWarnBeforeModelSelect.mockImplementationOnce(
      (_model: LLMModel, select: () => void) => {
        confirm = select
      }
    )
    const onClose = vi.fn()
    render(() => (
      <ModelSwitchModal isOpen onClose={onClose} presentation="drawer" />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Select Model Beta" }))
    flush()
    // Another surface switched to the same model while the warning was up.
    mocks.preferences.mainModel = "openrouter/model-beta"
    confirm?.()
    flush()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("keeps the mobile sheet open when adjusting the family already in use", () => {
    mocks.platformInfo.isMobile = true
    mocks.preferences.mainModel = "openrouter/model-beta"
    const onClose = vi.fn()
    render(() => (
      <ModelSwitchModal isOpen onClose={onClose} presentation="drawer" />
    ))
    const picker = screen.getByRole("region", { name: "Models" })
    fireEvent.click(
      within(picker).getByRole("button", { name: "Select Model Beta" })
    )
    flush()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("keeps the mobile sheet's pinned search fail closed until entitlements resolve, as the dialog does", () => {
    mocks.platformInfo.isMobile = true
    mocks.billing = undefined
    render(() => (
      <ModelSwitchModal isOpen onClose={vi.fn()} presentation="drawer" />
    ))
    const picker = screen.getByRole("region", { name: "Models" })
    expect(within(picker).queryByPlaceholderText("Search models")).toBeNull()
    expect(within(picker).getByText("Checking model access…")).toBeTruthy()
  })

  it("pins payment and Fusion open in the mobile sheet while Fusion is on", () => {
    mocks.platformInfo.isMobile = true
    mocks.fusionEnabled = true
    render(() => (
      <ModelSwitchModal isOpen onClose={vi.fn()} presentation="drawer" />
    ))
    const toggle = screen.getByRole("button", {
      name: /^Payment and Fusion · Fusion is on/,
    })
    expect(toggle).toHaveAttribute("aria-disabled", "true")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
  })

  it("closes the desktop dialog after a selection", () => {
    const onClose = vi.fn()
    render(() => <ModelSwitchModal isOpen onClose={onClose} />)
    fireEvent.click(screen.getByRole("button", { name: "Select Model Beta" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("paginates from the drawer's outer scroll area", () => {
    mocks.platformInfo.isMobile = true
    mocks.hasNextPromptModels = true
    render(() => (
      <ModelSwitchModal isOpen onClose={vi.fn()} presentation="drawer" />
    ))
    mocks.fetchNextPromptModels.mockClear()
    const picker = screen.getByRole("region", { name: "Models" })
    Object.defineProperties(picker, {
      scrollHeight: { configurable: true, value: 900 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, value: 480 },
    })
    fireEvent.scroll(picker)
    flush()
    expect(mocks.fetchNextPromptModels).toHaveBeenCalledOnce()
    fireEvent.scroll(picker)
    flush()
    expect(mocks.fetchNextPromptModels).toHaveBeenCalledOnce()
  })

  it("moves the highlight with arrow keys without moving input focus and selects with Enter", () => {
    const { container } = render(() => (
      <ModelSwitchModal isOpen onClose={vi.fn()} />
    ))
    const input = screen.getByPlaceholderText("Search models")
    input.focus()
    fireEvent.input(input, { target: { value: "Model" } })
    flush()

    expect(document.activeElement).toBe(input)
    expect(highlightedRow(container)).toHaveTextContent("Model Alpha")
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      "model-picker-keyboard-family-0"
    )

    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()

    expect(document.activeElement).toBe(input)
    expect(highlightedRow(container)).toHaveTextContent("Model Beta")
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      "model-picker-keyboard-family-1"
    )

    fireEvent.keyDown(input, { key: "ArrowUp" })
    flush()
    expect(document.activeElement).toBe(input)
    expect(highlightedRow(container)).toHaveTextContent("Model Alpha")

    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(mocks.updatePreferences).toHaveBeenCalledWith({
      mainModel: "openrouter/model-beta",
      reasoningEffort: "",
    })
  })

  it.each([
    ["phone", { isMobile: true, isTablet: false }],
    ["tablet", { isMobile: false, isTablet: true }],
  ])("does not enable keyboard result navigation on %s", (_, platform) => {
    Object.assign(mocks.platformInfo, platform)
    const { container } = render(() => (
      <ModelSwitchModal isOpen onClose={vi.fn()} />
    ))
    const input = screen.getByPlaceholderText("Search models")
    input.focus()
    fireEvent.input(input, { target: { value: "Model" } })
    flush()
    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    fireEvent.keyDown(input, { key: "Enter" })
    flush()

    expect(document.activeElement).toBe(input)
    expect(highlightedRow(container)).not.toBeInTheDocument()
    expect(mocks.updatePreferences).not.toHaveBeenCalled()
  })

  it("keeps the model catalog disabled when model preferences fail to load", () => {
    mocks.preferencesError = true
    try {
      render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
      expect(mocks.servicesOptions?.enabled?.()).toBe(false)
      expect(
        screen.queryByRole("button", { name: "Select Model Alpha" })
      ).not.toBeInTheDocument()
    } finally {
      mocks.preferencesError = false
    }
  })
})
