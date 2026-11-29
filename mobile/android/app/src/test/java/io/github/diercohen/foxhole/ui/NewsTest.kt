package io.github.diercohen.foxhole.ui

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Foxhole's news as the state has them (news.ts NewsState, PostView), read for the screens (Model.kt Posts, Post, Block). */
class NewsTest {
  private val state = """{"settings":{},"posts":{"at":"2026-11-28T09:00:00.000Z","count":3,"fresh":1,
    "latest":{"id":"telegram","date":"2026-11-28","lang":"fa","title":"Foxhole در تلگرام"},
    "popup":{"id":"telegram","date":"2026-11-28","lang":"fa","title":"Foxhole در تلگرام","submit":"Join","url":"https://t.me/FoxKnocks","close":null,"fresh":true,
      "blocks":[
        {"kind":"h","depth":0,"spans":[{"text":"In short"}]},
        {"kind":"p","depth":0,"spans":[{"text":"Fox ","b":true},{"text":"Knocks","href":"https://t.me/FoxKnocks"}]},
        {"kind":"img","depth":0,"spans":[],"src":"c7fb","alt":"The fox","w":480,"h":240,"href":"https://example.org/"},
        {"kind":"li","depth":2,"mark":"1.","spans":[{"text":"one","code":true}]},
        {"kind":"video","depth":0,"spans":[],"site":"aparat","id":"jipxd7j","href":"https://www.aparat.com/v/jipxd7j","alt":"Step by step","src":"c446","w":480,"h":270},
        {"kind":"video","depth":0,"spans":[],"site":"youtube","id":"aqz-KE-bpKQ","href":"https://www.youtube.com/watch?v=aqz-KE-bpKQ"}]}}}"""

  /** Closed (its Close, Back, its button): the dialog goes, and the post isn't brought up again here (Alerts.kt reads postsClosed). */
  @Test fun closedOnce() {
    val nav = Nav()
    val post = State.parse(JSONObject(state)).posts!!.popup!!.copy(fresh = false) // shown before: nothing to tell the core
    nav.showPost(post)
    assertTrue(DialogId.POST in nav.dialogs)
    closePost(nav)
    closePost(nav)
    assertFalse(DialogId.POST in nav.dialogs)
    assertEquals(listOf("telegram"), nav.postsClosed.toList())
    assertEquals(post, nav.post) // still there to draw while the dialog fades out
  }

  @Test fun inTheState() {
    val n = State.parse(JSONObject(state)).posts!!
    assertEquals("2026-11-28T09:00:00.000Z", n.at)
    assertEquals(3, n.count)
    assertEquals(1, n.fresh)
    val latest = n.latest!!
    assertEquals("telegram", latest.id)
    assertEquals("Foxhole در تلگرام", latest.title)
    assertTrue(latest.rtl) // Persian's words, whichever the screens' language
    assertTrue(latest.blocks.isEmpty()) // the card has its day and title only
    assertEquals("", latest.begins)

    val p = n.popup!!
    assertEquals("2026-11-28", p.date)
    assertEquals("Join", p.submit)
    assertEquals("https://t.me/FoxKnocks", p.url)
    assertNull(p.close) // none of its own: the screens' Close
    assertTrue(p.fresh)
    assertEquals("Fox Knocks", p.begins) // its first paragraph, not its heading
    assertEquals(listOf("h", "p", "img", "li", "video", "video"), p.blocks.map { it.kind })
    assertEquals(Span("Knocks", code = false, b = false, i = false, s = false, href = "https://t.me/FoxKnocks"), p.blocks[1].spans[1])
    assertTrue(p.blocks[1].spans[0].b)

    val pic = p.blocks[2]
    assertEquals(listOf("c7fb", "The fox", 480, 240, "https://example.org/"), listOf(pic.src, pic.alt, pic.w, pic.h, pic.href))
    assertNull(pic.site)
    val item = p.blocks[3]
    assertEquals(listOf(2, "1."), listOf(item.depth, item.mark))
    assertTrue(item.spans[0].code)
    val video = p.blocks[4]
    assertEquals(listOf("aparat", "jipxd7j", "https://www.aparat.com/v/jipxd7j", "Step by step", "c446"), listOf(video.site, video.id, video.href, video.alt, video.src))
    val bare = p.blocks[5] // no poster, nothing said of it
    assertEquals("youtube", bare.site)
    assertNull(bare.src)
    assertNull(bare.alt)
    assertEquals(0, bare.w)
  }

  /** None for this device, or a core without them: no card, nothing to bring up. */
  @Test fun none() {
    assertNull(State.parse(JSONObject("""{"settings":{}}""")).posts)
    assertNull(State.parse(JSONObject("""{"settings":{},"posts":null}""")).posts)
    val n = State.parse(JSONObject("""{"settings":{},"posts":{"at":"x","count":1,"fresh":0,"latest":{"id":"hello","date":"2026-10-02","lang":"en","title":"Hello"},"popup":null}}""")).posts!!
    assertNull(n.popup)
    assertFalse(n.latest!!.rtl)
  }

  /** A post from the list: the same, with whether it's been shown here; empty words aren't a button's. */
  @Test fun post() {
    val p = Post.of(JSONObject("""{"id":"hello","date":"2026-10-02","lang":"en","title":"News, in Foxhole","blocks":[{"kind":"li","depth":1,"mark":"•","spans":[{"text":"x"}]}],"submit":"","url":"","close":"Got it","fresh":false}"""))
    assertNull(p.submit)
    assertNull(p.url)
    assertEquals("Got it", p.close)
    assertFalse(p.fresh)
    assertEquals("", p.begins) // no paragraph in it
    // a line's end written in its first paragraph is a space in the list's two lines of it
    assertEquals("One two", Post.of(JSONObject("""{"id":"x","date":"2026-10-02","lang":"en","title":"T","blocks":[{"kind":"p","depth":0,"spans":[{"text":"One\ntwo"}]}]}""")).begins)
    assertEquals(p.copy(fresh = true), Post.of(JSONObject("""{"id":"hello","date":"2026-10-02","lang":"en","title":"News, in Foxhole","blocks":[{"kind":"li","depth":1,"mark":"•","spans":[{"text":"x"}]}],"submit":null,"url":null,"close":"Got it","fresh":true}""")))
  }

  /** The update's notes are the same blocks, without a picture's or a video's parts. */
  @Test fun notes() {
    val up = State.parse(JSONObject("""{"settings":{},"update":{"version":"9.9.9","auto":true,"notes":[{"version":"9.9.9","blocks":[{"kind":"li","depth":1,"mark":"•","spans":[{"text":"Faster","b":true}]}]}]}}""")).update!!
    assertEquals(listOf(Block("li", 1, "•", listOf(Span("Faster", code = false, b = true, i = false, s = false, href = null)))), up.notes!![0].blocks)
  }

  /** What isn't a day is said as it came (and on this computer, with no ICU, a day too). */
  @Test fun day() {
    assertEquals("soon", postDay("soon", "en"))
    assertEquals("2026-13", postDay("2026-13", "fa"))
  }

  /** Only a picture's data: URL is read: nothing else gets as far as Android's decoder. */
  @Test fun pictures() {
    assertNull(pictureOf("https://example.org/a.png"))
    assertNull(pictureOf("data:text/html;base64,PGI+"))
    assertNull(pictureOf("data:image/svg+xml;base64,PHN2Zz4="))
  }
}
