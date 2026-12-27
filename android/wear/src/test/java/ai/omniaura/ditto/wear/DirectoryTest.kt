package ai.omniaura.ditto.wear

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [34])
class DirectoryTest {
    @Test fun `lists the Personal Space first and leaves out read-only ones`() {
        val spaces = parseSpaces(
            """{"knowledgeGraphs":[
                {"alias":"team","kgID":"app_1_o","name":"Team","companyName":"Omni Aura","canWrite":true,"canChat":true},
                {"alias":"main","kgID":"user_memories_u","isMain":true,"name":"Main","canWrite":true},
                {"alias":"news","kgID":"app_2_o","name":"News","canWrite":false,"canChat":false},
                {"alias":"club","kgID":"app_3_o","name":"","canWrite":false,"canChat":true}
            ]}""",
        )
        assertEquals(
            listOf(
                Space.Personal,
                Space("app_1_o", "Team", "Omni Aura", canCall = true),
                Space("app_3_o", "club", canCall = false),
            ),
            spaces,
        )
    }

    @Test fun `puts Main Agent first and keeps the server's order after it`() {
        val agents = parseAgents(
            """{"agents":[
                {"id":"a2","name":"Zed","mainThreadId":"t2","metadata":{"avatar":{"color":"rose","shape":"drop"}}},
                {"id":"main","name":"Whatever","mainThreadId":"main"},
                {"id":"a1","name":"Code","mainThreadId":"t1"}
            ]}""",
        )
        assertEquals(listOf("main", "a2", "a1"), agents.map { it.id })
        assertEquals(listOf("main", "t2", "t1"), agents.map { it.threadId })
        assertEquals(PixelColor.ROSE to PixelShape.DROP, agents[1].look.run { color to shape })
        assertEquals(PixelLook(PixelColor.SIGNAL, PixelShape.TALL, PixelProp.HOODIE), agents[2].look)
    }

    // Expected values come from running pixelLookFor in PixelAvatar.tsx.
    @Test fun `draws agents like the Ditto app does`() {
        for ((id, name, avatar, look) in PIXEL_CASES) {
            assertEquals(
                "$id $name $avatar",
                look,
                pixelLookFor(id, main = false, name, "", avatar?.let(::JSONObject)).run { "$color $shape $prop".lowercase() },
            )
        }
    }
}
