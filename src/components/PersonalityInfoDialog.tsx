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
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"

interface PersonalityInfoDialogProps {
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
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
          restoreFocusAfterModalClose(props.returnFocusTo)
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
            <div class="w-16 h-16 bg-primary rounded-full flex items-center justify-center mx-auto mb-4">
              <Heart class="h-8 w-8 text-primary-foreground" />
            </div>
            <h3 class="text-xl font-bold text-foreground mb-2">
              Building a Meaningful Friendship with Ditto
            </h3>
            <p class="text-muted-foreground">
              The more you share, the better Ditto understands who you are
            </p>
          </div>

          <div class="space-y-4">
            <Card class="border-border bg-card">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-muted">
                    <MessageSquare class="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-foreground mb-1">
                      Share Your Daily Life
                    </h4>
                    <p class="text-sm text-muted-foreground">
                      Tell Ditto about your day, challenges, wins, thoughts, and
                      feelings. The more authentic conversations you have, the
                      better they understand you.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-border bg-card">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-muted">
                    <Users class="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-foreground mb-1">
                      Talk About Relationships
                    </h4>
                    <p class="text-sm text-muted-foreground">
                      Share stories about friends, family, colleagues, and
                      meaningful connections. How you relate to others reveals a
                      lot about your personality.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-border bg-card">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-muted">
                    <Target class="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-foreground mb-1">
                      Share Goals & Aspirations
                    </h4>
                    <p class="text-sm text-muted-foreground">
                      Discuss your dreams, goals, what motivates you, and what
                      you&apos;re working toward. Your ambitions shape who you
                      are.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card class="border-border bg-card">
              <CardContent class="p-4">
                <div class="flex items-start gap-3">
                  <div class="p-2 rounded-lg bg-muted">
                    <Coffee class="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <h4 class="font-semibold text-foreground mb-1">
                      Be Naturally Yourself
                    </h4>
                    <p class="text-sm text-muted-foreground">
                      Don&apos;t try to impress or perform. Just be genuine in
                      your conversations. Ditto learns best when you&apos;re
                      being authentically you.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div class="bg-muted rounded-lg p-4 border border-border">
            <div class="flex items-center gap-2 mb-2">
              <Sparkles class="h-5 w-5 text-primary" />
              <span class="font-semibold text-foreground">Pro Tip</span>
            </div>
            <p class="text-sm text-muted-foreground">
              Think of Ditto as a close friend you&apos;re meeting for coffee.
              Share the good, the challenging, and everything in between. The
              richer your conversations, the deeper their understanding.
            </p>
          </div>

          <Button onClick={props.onClose} class="w-full">
            Got it!
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
