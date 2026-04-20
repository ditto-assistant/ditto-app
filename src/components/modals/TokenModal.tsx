import { CheckCircle, Coins } from "lucide-solid"
import { createEffect, createSignal, For, Show } from "solid-js"
import { CheckoutForm } from "@/components/CheckoutForm"
import PaymentBlockedBanner from "@/components/PaymentBlockedBanner"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { ModalId, useModal } from "@/hooks/useModal"
import { useUser } from "@/hooks/useUser"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { isNativePlatform } from "@/lib/platform"
import { cn } from "@/lib/utils"

const PricingTiers = [
  { price: 5, creditValue: "$5", bonus: "" },
  { price: 10, creditValue: "$11", bonus: "+10%" },
  { price: 25, creditValue: "$30", bonus: "+20%" },
  { price: 75, creditValue: "$100", bonus: "+33%" },
  { price: 100, creditValue: "$150", bonus: "+50%" },
]

export default function TokenModal() {
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.tokenCheckout)
  const user = useUser()
  const [amount, setAmount] = createSignal(10)
  const [showSuccess] = createSignal(
    window.sessionStorage.getItem("token_success") === "true"
  )

  createEffect(() => {
    // Check if we should show the success screen
    if (showSuccess()) {
      // Play success haptic feedback
      triggerHaptic(VibrationPatterns.Success)
      // Clear the flag
      window.sessionStorage.removeItem("token_success")
    }
  })

  const handleAmountChange = (value: number | string) => {
    const newAmount = Math.max(1, Number(value))
    // Provide haptic feedback when selecting a pricing tier
    triggerHaptic(HapticPattern.Light)
    setAmount(newAmount)
  }

  const formattedCreditBalance = () =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(user.data?.billing.creditBalanceUsd ?? 0)

  return (
    <Show
      when={!showSuccess()}
      fallback={
        // Token purchase success view
        <Modal id={ModalId.tokenCheckout} title="Credits Added">
          <div class="flex flex-col items-center text-center p-10 w-full bg-[radial-gradient(circle_at_center,rgba(114,137,218,0.1),transparent_70%)]">
            <div class="mb-5 bg-white/10 rounded-full p-4 shadow-lg animate-in zoom-in-50 duration-300">
              <CheckCircle class="text-[64px] text-green-500" />
            </div>

            <h2 class="text-primary text-2xl font-semibold m-0 mb-4 animate-in slide-in-from-bottom-5 duration-300 delay-100">
              Credits Added
            </h2>

            <p class="text-muted-foreground text-lg m-0 mb-8 animate-in slide-in-from-bottom-5 duration-300 delay-200">
              Your credit balance is ready to use after your free messages run
              out
            </p>

            <div class="flex flex-col gap-4 animate-in slide-in-from-bottom-5 duration-300 delay-300">
              <Button
                onClick={closeModal}
                class="bg-linear-to-r from-primary to-blue-400 hover:bg-linear-to-r hover:from-blue-400 hover:to-primary px-7 py-3 text-lg shadow-md hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 rounded-lg"
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      }
    >
      {/* Regular token purchase view */}
      <Modal
        id={ModalId.tokenCheckout}
        title="Add Credits"
        fullScreen={true}
        icon={
          <div
            class="text-[1.4rem] text-amber-400 flex items-center justify-center drop-shadow-[0_0_6px_rgba(255,215,0,0.6)]"
            style={{ animation: "coinSpin 4s infinite ease-in-out" }}
          >
            <Coins />
          </div>
        }
      >
        <div class="flex flex-col p-0 pb-6 overflow-x-hidden text-foreground w-full">
          <div class="text-center bg-background-darker p-3 w-full animate-in fade-in duration-300">
            <Show
              when={!user.isLoading}
              fallback={
                <div class="flex justify-center">
                  <LoadingSpinner size={45} inline={true} />
                </div>
              }
            >
              <p class="m-0 text-lg text-foreground">
                Balance:{" "}
                <span class="text-primary font-semibold px-0.5">
                  {formattedCreditBalance()}
                </span>
              </p>
            </Show>
          </div>

          <Show
            when={!isNativePlatform()}
            fallback={
              <div class="p-6 w-full">
                <PaymentBlockedBanner />
              </div>
            }
          >
            <div class="p-6 pt-6 text-foreground w-full">
              <div class="flex flex-col gap-2 max-w-[400px] mx-auto p-0 px-2.5 w-full">
                <For each={PricingTiers}>
                  {({ price, creditValue, bonus }, index) => (
                    <div
                      onClick={() => handleAmountChange(price)}
                      class={cn(
                        "grid grid-cols-[80px_1fr_80px] items-center p-4 rounded-lg cursor-pointer bg-background-darker transition-all duration-200 box-border w-full border border-transparent shadow-sm hover:-translate-y-0.5 hover:shadow-md hover:border-primary animate-in slide-in-from-left duration-300",
                        price === amount() &&
                          "bg-linear-to-r from-primary/20 to-blue-400/20 scale-[1.02] shadow-md",
                        { "delay-100": index() === 0 },
                        { "delay-200": index() === 1 },
                        { "delay-300": index() === 2 },
                        { "delay-400": index() === 3 },
                        { "delay-500": index() === 4 }
                      )}
                    >
                      <div class="text-left text-xl font-bold text-foreground">
                        ${price}
                      </div>
                      <div
                        class={cn(
                          "text-center text-primary text-lg font-medium",
                          price === amount() && "text-foreground"
                        )}
                      >
                        {creditValue} credit
                      </div>
                      <div
                        class={cn(
                          "text-right text-sm font-medium text-green-500 bg-green-500/10 py-1 px-2 rounded-full",
                          price === amount() && "text-white bg-green-500/30"
                        )}
                      >
                        {bonus || "Base"}
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>

            <div class="flex flex-col items-center p-6 gap-5 w-full">
              <div class="mt-2 mb-4 w-full max-w-[400px] flex justify-center animate-in slide-in-from-bottom-10 duration-300 delay-600">
                <CheckoutForm
                  usd={amount()}
                  successURL={`${window.location.origin}/?tokenSuccess=true`}
                  cancelURL={window.location.origin}
                />
              </div>
            </div>
          </Show>
        </div>
      </Modal>
    </Show>
  )
}
