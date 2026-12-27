package ai.omniaura.ditto.wear

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [34])
class OverviewTest {
    private fun inbox(vararg rows: String) = """{"items":[${rows.joinToString()}]}"""
    private fun approvals(vararg rows: String) = """{"approvals":[${rows.joinToString()}],"canDecide":true}"""

    @Test fun `counts decisions, not every alert`() {
        val overview = parseOverview(
            inbox(
                """{"id":"1","type":"workflow_needs_you","title":"Weekly report","body":"Which week?","actionable":true}""",
                """{"id":"2","type":"workflow_run_finished","title":"Report is done"}""",
            ),
            approvals(),
        )
        assertEquals(Overview(listOf(Waiting("Weekly report", "Which week?"))), overview)
    }

    @Test fun `counts an approval once, and only while it is open`() {
        val overview = parseOverview(
            inbox("""{"id":"1","type":"tool_approval_requested","resourceType":"tool_approval","actionable":true}"""),
            approvals(
                """{"status":"pending","toolName":"send_email","toolTitle":"Send an email","summary":"To Sam"}""",
                """{"status":"awaiting_confirmation","toolName":"delete_file","summary":""}""",
            ),
        )
        assertEquals(listOf(Waiting("Send an email", "To Sam")), overview.needsYou)
    }

    @Test fun `an approval without a name still counts`() {
        val overview = parseOverview(inbox(), approvals("""{"status":"pending"}"""))
        assertEquals(listOf(Waiting("Ditto needs you", null)), overview.needsYou)
    }

    @Test fun `counts unread replies once per chat`() {
        val overview = parseOverview(
            inbox(
                """{"id":"1","type":"turn_completed","agentId":"a"}""",
                """{"id":"2","type":"turn_completed","agentId":"a"}""",
                """{"id":"3","type":"turn_completed","agentId":"b"}""",
                """{"id":"4","type":"turn_completed","agentId":"c","read":true}""",
            ),
            approvals(),
        )
        assertEquals(2, overview.chatsWithReplies)
    }

    @Test fun `remembers who the tile should call`() {
        val target = Target(
            Space("app_1_o", "Growth", "Omni Aura", canCall = false),
            Agent("a", "t", "Code", PixelLook(PixelColor.ROSE, PixelShape.TALL, PixelProp.HOODIE)),
        )
        assertEquals(target, targetOf(target.toJson()))
        assertEquals(Target(), targetOf(Target().toJson()))
    }
}
