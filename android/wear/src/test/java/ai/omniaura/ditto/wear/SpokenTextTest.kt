package ai.omniaura.ditto.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpokenTextTest {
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

    @Test fun `speaks short answers whole`() {
        assertEquals("Short." to false, spokenPart("Short."))
    }

    @Test fun `cuts long answers at a sentence`() {
        assertEquals("One. Two." to true, spokenPart("One. Two. Three is long.", limit = 14))
    }

    @Test fun `cuts at a word when there is no sentence end`() {
        val (part, cut) = spokenPart("alpha beta gamma delta", limit = 13)
        assertEquals("alpha beta", part)
        assertTrue(cut)
    }
}
