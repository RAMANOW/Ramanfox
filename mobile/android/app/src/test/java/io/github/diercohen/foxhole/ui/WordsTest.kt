package io.github.diercohen.foxhole.ui

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Words' t and tr: fa.js's foxholeWords and app.js's tr(), on a table of their own, then on Persian's (prepare.mjs's). */
class WordsTest {
  private val table = JSONObject()
    .put("words", JSONObject()
      .put("Couldn't update: {}", "UPDATE FAILED: {}")
      .put("the server didn't answer", "NO ANSWER")
      .put("{} left", "{} LEFT")
      .put("Connected to {} through {}", "THROUGH {1} TO {0}")
      .put("Germany", "DEUTSCHLAND")
      .put("Version {} is out. <span class=\"link\" id=\"get-update\">Download it</span>", "OUT: {}. <span class=\"link\" id=\"get-update\">GET</span>"))
    .put("countries", JSONObject().put("DE", "DEUTSCHLAND"))
    .toString()
  private val w = Words.of("xx", table)

  @Test fun t() {
    assertEquals("4 GB LEFT", w.t("{} left", "4 GB"))
    assertEquals("THROUGH relay TO Germany", w.t("Connected to {} through {}", "Germany", "relay"))
    assertEquals("  4 GB LEFT\n", w.t("  {} left\n", "4 GB")) // its spaces before and after stay
    assertEquals("OUT: 10. <span class=\"link\" id=\"get-update\">GET</span>", w.t("Version {} is out. <span class=\"link\" id=\"get-update\">Download it</span>", "10"))
    assertEquals("Not there: 1", w.t("Not there: {}", 1)) // none for it: the English
    assertEquals("Not there: 1", Words.EN.t("Not there: {}", 1))
  }

  @Test fun tr() {
    assertEquals("UPDATE FAILED: NO ANSWER", w.tr("Couldn't update: the server didn't answer")) // {} any text, translated in turn
    assertEquals("UPDATE FAILED: something else", w.tr("Couldn't update: something else"))
    assertEquals(" NO ANSWER ", w.tr(" the server didn't answer "))
    assertEquals("NO ANSWER\nUPDATE FAILED: x", w.tr("the server didn't answer\nCouldn't update: x")) // a line each
    assertEquals("Something new", w.tr("Something new"))
    assertEquals("Couldn't update: x", Words.EN.tr("Couldn't update: x"))
    assertEquals(null, w.tr(null))
  }

  @Test fun localize() {
    val s = State.parse(JSONObject("""{"countries":[{"code":"DE","name":"Germany"},{"code":"FR","name":"France"}],"listError":"Couldn't update: Germany","settings":{}}"""))
    val l = w.localize(s)
    assertEquals("DEUTSCHLAND", l.countries[0].name)
    assertEquals("Germany", l.countries[0].en) // what's matched stays
    assertEquals("France", l.countries[1].name) // none in the table: Java's name (English, for a language it doesn't know)
    assertEquals("UPDATE FAILED: DEUTSCHLAND", l.listError)
  }

  /** Persian's own words, as prepare.mjs writes them: the core's messages found, by their pattern too. */
  @Test fun persian() {
    val file = File("src/main/assets/words/fa.json")
    assumeTrue("prepare.mjs hasn't run", file.exists())
    val fa = Words.of("fa", file.readText())
    for (english in listOf("Couldn't update: the server didn't answer", "Unlimited", "Whole system"))
      assertNotEquals(english, fa.tr(english))
    assertEquals(fa.t("{} left", "4 GB"), fa.tr("4 GB left"))
  }

  /** Raman Fox: Foxhole's name shown as Raman Fox's, in each language; the certificate's real name and the credit stay. */
  @Test
  fun brand() {
    assertEquals("Raman Fox 2.0.0 is out", Words.EN.t("Foxhole {} is out", "2.0.0"))
    assertEquals("Remove Foxhole Relay CA", Words.EN.tr("Remove Foxhole Relay CA"))
    assertEquals("Based on Foxhole VPN by Diercohen (MIT License)", Words.EN.t("Based on Foxhole VPN by Diercohen (MIT License)"))
    val ckb = Words.of("ckb", """{"words":{"Foxhole {} is out":"Foxhole {} دەرچوو"},"countries":{}}""")
    assertEquals("رامان فاکس 2 دەرچوو", ckb.t("Foxhole {} is out", "2"))
    org.junit.Assert.assertTrue(ckb.rtl)
  }
}
