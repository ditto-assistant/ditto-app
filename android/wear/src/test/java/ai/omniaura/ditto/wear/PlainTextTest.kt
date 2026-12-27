package ai.omniaura.ditto.wear

import org.junit.Assert.assertEquals
import org.junit.Test

class PlainTextTest {
    @Test fun `removes markdown but keeps the words`() {
        val markdown = """
            ## Plan
            - **Buy** *oat* milk
            - See [the list](https://example.com/a)

            ```
            code
            ```
            Costs 3 * 4 dollars, snake_case stays.
        """.trimIndent()
        assertEquals(
            "Plan\nBuy oat milk\nSee the list\n\nCosts 3 * 4 dollars, snake_case stays.",
            plainText(markdown),
        )
    }

    @Test fun `hides a code block that is still streaming`() {
        assertEquals("Here:", plainText("Here:\n```kotlin\nval x"))
    }
}
