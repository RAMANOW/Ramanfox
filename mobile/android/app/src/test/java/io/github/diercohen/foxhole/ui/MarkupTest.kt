package io.github.diercohen.foxhole.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** parseHtml: the sign-in's templates (app.js renderOnboard, tvPanel) read as the screens draw them. */
class MarkupTest {
  @Test
  fun readsATemplatesBlocks() {
    val nodes = parseHtml(
      """<x-fox></x-fox>
      <h2>Sign in to your <b>Mozilla account</b></h2>
      <p class="fine relay-note">Where Mozilla is blocked</p>
      <div class="buttons"><button class="btn primary" data-act="addAccount" data-arg="mozilla"><ico n="user"></ico>Sign in</button></div>""",
    )
    val els = nodes.filterIsInstance<El>()
    // the blank text between the blocks is dropped; an element of the screen's own (a hyphen in its name) is one
    assertEquals(listOf("x-fox", "h2", "p", "div"), els.map { it.tag })
    assertEquals(nodes.size, els.size)
    assertEquals("Sign in to your <b>Mozilla account</b>", els[1].inner)
    assertTrue(els[2].has("fine") && els[2].has("relay-note"))
    val button = els[3].elements.single()
    assertEquals("addAccount", button["data-act"])
    assertEquals("mozilla", button["data-arg"])
    assertEquals("user", button.elements.single()["n"])
    assertEquals("Sign in", plain(button.inner).trim())
  }

  /** A pill stays on one line (its spaces don't break); a post's link is words of its sentence, and breaks with them. */
  @Test
  fun aPostsLinkBreaksWithItsWords() {
    val html = """See <span class="link" data-open="https://example.com/">the whole of it here</span> now"""
    val mono = androidx.compose.ui.text.font.FontFamily.Monospace
    val pill = androidx.compose.ui.text.SpanStyle()
    val taps = ArrayList<Tap>()
    val whole = markup(html, mono, pill, null, taps = taps).text
    val broken = markup(html, mono, pill, null, wrapPills = true).text
    assertTrue(whole, "the\u00a0whole\u00a0of\u00a0it\u00a0here" in whole)
    assertTrue(broken, "the whole of it here" in broken)
    assertTrue(whole.startsWith("See ") && whole.endsWith(" now")) // the words around it break as ever
    assertEquals("https://example.com/", taps.single().open)
  }

  @Test
  fun keepsVoidTagsAndNesting() {
    val p = parseHtml("""<p>One<br>two <span class="link" data-wifi>Show the name</span>.</p>""").single() as El
    assertEquals(listOf("br", "span"), p.elements.map { it.tag })
    assertTrue(p.elements[1].has("link"))
    assertEquals("Show the name", p.elements[1].inner)
  }
}
