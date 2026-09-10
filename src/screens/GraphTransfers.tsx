import { useNavigate } from "@solidjs/router"
import { ArrowLeftRight } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import IncomingGraphTransfers from "@/components/modals/Settings/IncomingGraphTransfers"
import { T } from "@/i18n"

// GraphTransfers is the standalone landing page the transfer email links to
// (/graphs/transfers). It shows the recipient's incoming graph transfers with
// approve/deny — the same inbox embedded in Settings → Developer.
export default function GraphTransfers() {
  const navigate = useNavigate()
  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-lg">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <ArrowLeftRight class="h-5 w-5" />
            <T>Workspace transfers for you</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <IncomingGraphTransfers />
          <p class="text-sm text-muted-foreground">
            <T>
              Anything addressed to you appears above. Nothing has been
              transferred unless you approve it.
            </T>
          </p>
          <Button variant="outline" onClick={() => navigate("/")}>
            <T>Go to Ditto</T>
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
