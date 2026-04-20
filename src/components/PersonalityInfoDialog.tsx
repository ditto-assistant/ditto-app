import {
  Coffee,
  Heart,
  X as LucideX,
  MessageSquare,
  Sparkles,
  Target,
  Users,
} from "lucide-solid"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

interface PersonalityInfoDialogProps {
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}

function focusReturnTarget(target: HTMLElement | null | undefined) {
  if (
    !target ||
    target === document.body ||
    target === document.documentElement ||
    !target.isConnected
  ) {
    return
  }

  target.focus()
}

export default function PersonalityInfoDialog(
  props: PersonalityInfoDialogProps
) {
  return (
    <Dialog
      open={props.isOpen}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent
        class="max-w-md max-h-[90vh] overflow-y-auto p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusReturnTarget(props.returnFocusTo)
        }}
      >
        <div class="flex items-center justify-between p-4 border-b border-border sticky top-0 bg-background z-10">
          <DialogHeader class="text-left">
            <DialogTitle>How Ditto Learns About You</DialogTitle>
            <DialogDescription class="sr-only">
              Guidance for building richer personality insights through
              conversation.
            </DialogDescription>
          </DialogHeader>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onClose}
            class="text-muted-foreground hover:text-foreground"
            aria-label="Close dialog"
          >
            <LucideX class="h-4 w-4" />
          </Button>
        </div>

        <div class="p-6 space-y-6">
          <div class="text-center">
            <div class="w-16 h-16 bg-linear-to-r from-purple-500 to-pink-500 rounded-full flex items-center justify-center mx-auto mb-4">
              <Heart class="h-8 w-8 text-white" />
            </div>
            <h3 class="text-xl font-bold text-foreground mb-2">
              Building a Meaningful Friendship with Ditto
            </h3>
            <p class="text-muted-foreground">
              The more you share, the better Ditto understands who you are
            </p>
          </div>

          <div class="space-y-4">
            <Card class="border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/50">
                    <MessageSquare class="h-5 w-5 text-blue-600 dark:text-blue-400" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-blue-900 dark:text-blue-100 mb-1">
                      Share Your Daily Life
                    </h4>
                    <p class="text-sm text-blue-700 dark:text-blue-300">
                      Tell Ditto about your day, challenges, wins, thoughts, and
                      feelings. The more authentic conversations you have, the
                      better they understand you.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-purple-100 dark:bg-purple-900/50">
                    <Users class="h-5 w-5 text-purple-600 dark:text-purple-400" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-purple-900 dark:text-purple-100 mb-1">
                      Talk About Relationships
                    </h4>
                    <p class="text-sm text-purple-700 dark:text-purple-300">
                      Share stories about friends, family, colleagues, and
                      meaningful connections. How you relate to others reveals a
                      lot about your personality.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-green-100 dark:bg-green-900/50">
                    <Target class="h-5 w-5 text-green-600 dark:text-green-400" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-green-900 dark:text-green-100 mb-1">
                      Share Goals & Aspirations
                    </h4>
                    <p class="text-sm text-green-700 dark:text-green-300">
                      Discuss your dreams, goals, what motivates you, and what
                      you&apos;re working toward. Your ambitions shape who you
                      are.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-orange-100 dark:bg-orange-900/50">
                    <Coffee class="h-5 w-5 text-orange-600 dark:text-orange-400" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-orange-900 dark:text-orange-100 mb-1">
                      Be Naturally Yourself
                    </h4>
                    <p class="text-sm text-orange-700 dark:text-orange-300">
                      Don&apos;t try to impress or perform. Just be genuine in
                      your conversations. Ditto learns best when you&apos;re
                      being authentically you.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div class="bg-linear-to-r from-purple-500/10 to-pink-500/10 rounded-lg p-4 border border-purple-200 dark:border-purple-800">
            <div class="flex items-center gap-2 mb-2">
              <Sparkles class="h-5 w-5 text-purple-600 dark:text-purple-400" />
              <span class="font-semibold text-purple-900 dark:text-purple-100">
                Pro Tip
              </span>
            </div>
            <p class="text-sm text-purple-700 dark:text-purple-300">
              Think of Ditto as a close friend you&apos;re meeting for coffee.
              Share the good, the challenging, and everything in between. The
              richer your conversations, the deeper their understanding.
            </p>
          </div>

          <Button
            onClick={props.onClose}
            class="w-full bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white"
          >
            Got it!
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
