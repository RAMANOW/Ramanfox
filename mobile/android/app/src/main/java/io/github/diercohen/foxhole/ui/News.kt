package io.github.diercohen.foxhole.ui

import android.graphics.ImageDecoder
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp
import io.github.diercohen.foxhole.R
import java.nio.ByteBuffer
import kotlin.math.max

// Foxhole's news (src/news.ts; app.js showPost, drawPosts, renderPosts): a post comes up once, in a dialog with its own
// buttons, and all of them are in Settings → News. A post reads in its own language's direction and font, whichever
// the screens' are. Its pictures are asked for apart from the state. A video is its poster and a play button that opens
// it on its own site, in that site's app or the browser: the app has no page of the web in it for a player, and stays
// outside its own VPN, where the player's site may not answer.

/** The sites a post's video can be on, as the screens name them (app.js PLAYERS). */
private val SITES = mapOf("youtube" to "YouTube", "aparat" to "Aparat")

/** The fox's two colors, whichever the phase's are (style.css .news-card). */
private val FOX = Color(0xFFFF7A1A)
private val FOX2 = Color(0xFFFF3D6E)

/** A post's day ("2026-11-28") as the screens' language writes it (app.js postDay): Persian's by Iran's calendar, its digits Latin. */
fun postDay(day: String, lang: String): String = try {
  val (y, m, d) = day.split('-').map { it.toInt() }
  val utc = android.icu.util.TimeZone.getTimeZone("UTC")
  val cal = android.icu.util.GregorianCalendar(utc).apply {
    clear()
    set(y, m - 1, d, 12, 0, 0)
  }
  val locale = android.icu.util.ULocale.forLanguageTag(if (lang == "fa") "fa-IR-u-ca-persian-nu-latn" else lang)
  android.icu.text.DateFormat.getInstanceForSkeleton("yMMMMd", locale).apply { timeZone = utc }.format(cal.time)
} catch (e: Throwable) { // not a day; or no ICU (a test on the computer)
  day
}

// ── A post's pictures ──────────────────────────────────────────────────────────────────────

private val PICTURE = Regex("""^data:image/(?:png|jpeg|gif|webp);base64,""")

/** The longest side a picture's read at: a bigger one is read at a half, a quarter… (a phone has no use for more, nor the memory). */
private const val SIDE = 2048

/**
 * A picture from its data: URL (PNG, JPEG, GIF or WebP), read to be drawn: one that moves (a GIF, a WebP) as one that
 * plays. Null if it isn't a picture.
 */
fun pictureOf(url: String): Drawable? {
  val head = PICTURE.find(url) ?: return null
  return try {
    val bytes = Base64.decode(url.substring(head.value.length), Base64.DEFAULT)
    ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
      var sample = 1
      while (max(info.size.width, info.size.height) / sample > SIDE) sample *= 2
      decoder.setTargetSampleSize(sample)
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE // drawn on the screens' canvas, whichever that is
    }
  } catch (e: Exception) { // not base64, or not a picture after all
    null
  } catch (e: OutOfMemoryError) {
    null
  }
}

/** `d` filling the box, cut where the box is another shape (CSS's object-fit: cover); `frame`: which of its frames, so each is drawn. */
private fun DrawScope.cover(d: Drawable, @Suppress("UNUSED_PARAMETER") frame: Int) {
  val w = d.intrinsicWidth.coerceAtLeast(1)
  val h = d.intrinsicHeight.coerceAtLeast(1)
  val k = max(size.width / w, size.height / h)
  drawIntoCanvas { c ->
    c.save()
    c.translate((size.width - w * k) / 2f, (size.height - h * k) / 2f)
    c.scale(k, k)
    d.setBounds(0, 0, w, h)
    d.draw(c.nativeCanvas)
    c.restore()
  }
}

/**
 * A picture in its box (style.css .pic img), fading in as it comes. One that moves plays, unless motion's reduced: it
 * stands at its first frame then.
 */
@Composable
private fun Pic(d: Drawable, modifier: Modifier = Modifier) {
  var frame by remember(d) { mutableIntStateOf(0) }
  val still = Motion.still
  // held here: a Drawable keeps its callback weakly, and one nothing else holds would be gone with the next collection
  val redraws = remember(d) {
    val main = Handler(Looper.getMainLooper())
    object : Drawable.Callback {
      override fun invalidateDrawable(who: Drawable) {
        frame++
      }

      override fun scheduleDrawable(who: Drawable, what: Runnable, at: Long) {
        main.postAtTime(what, at)
      }

      override fun unscheduleDrawable(who: Drawable, what: Runnable) = main.removeCallbacks(what)
    }
  }
  DisposableEffect(d, still) {
    d.callback = redraws
    val moving = d as? android.graphics.drawable.Animatable
    if (!still) moving?.start()
    onDispose {
      moving?.stop()
      d.callback = null
    }
  }
  val shown = remember(d) { Animatable(0f) }
  LaunchedEffect(d) { shown.keptTo(1f, tween(350)) }
  Canvas(modifier.graphicsLayer { alpha = shown.value }.clipToBounds()) { cover(d, frame) }
}

/** A picture on its way (style.css .pic.wait): a band of light going across its place; with Reduce Motion it stands. */
@Composable
private fun Modifier.shimmer(): Modifier {
  val clock = LocalClock.current
  val dim = Color.White.copy(alpha = 0.04f)
  val lit = Color.White.copy(alpha = 0.1f)
  return drawBehind {
    val at = 2f * size.width * cycle(clock.value, 1.6f)
    drawRect(Brush.horizontalGradient(listOf(dim, lit, dim), startX = at, endX = at + 2f * size.width, tileMode = TileMode.Repeated))
  }
}

// ── A post, in its dialog ──────────────────────────────────────────────────────────────────

/**
 * What's a post's own (its title, its words, its buttons' words), in its language's direction and font, whichever the
 * screens' are: by the language, not by how the words begin (a name in Latin letters), as app.js's dirOf.
 */
@Composable
private fun InPost(post: Post, content: @Composable () -> Unit) = CompositionLocalProvider(
  LocalLayoutDirection provides if (post.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr,
  LocalType provides Type(familyFor(post.lang), post.rtl),
  content = content,
)

/** The post's dialog closed (its Close, Back, or its button pressed: app.js closePost): it's been shown, and doesn't come up again. */
fun closePost(nav: Nav) {
  nav.hide(DialogId.POST)
  val post = nav.post ?: return
  if (post.id !in nav.postsClosed) nav.postsClosed += post.id
  if (!post.fresh) return
  nav.post = post.copy(fresh = false)
  nav.postList = nav.postList.map { if (it.id == post.id) it.copy(fresh = false) else it }
  Client.fire("postSeen", post.id)
}

/**
 * A post in its dialog (index.html #post-modal; app.js showPost): that it's news and its day, its title, its words
 * (they scroll; the rest stays), and its buttons: its own, which opens its site, and Close (alone where it has none).
 * A TV's remote starts on the words, not on a button: OK mustn't open a site unasked. Where nothing on the device
 * opens an address of the post's (a TV without a browser), the dialog says so and shows the address, and a button
 * that opened nothing doesn't close the post.
 */
@Composable
fun PostDialog(s: State, nav: Nav, first: FocusRequester) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val post = nav.post ?: return
  // its pictures, asked for as it opens: null while they're on their way
  var pics by remember(post.id, post.lang) { mutableStateOf<Map<String, Drawable>?>(null) }
  LaunchedEffect(post.id, post.lang) { if (post.blocks.any { it.src != null }) pics = Client.postPictures(post.id) }
  // an address of its that nothing here opens (most TVs have no browser): shown, and on a TV as a QR code for a phone
  var unopened by remember(post.id, post.lang) { mutableStateOf<String?>(null) }
  var code by remember(post.id, post.lang) { mutableStateOf<Qr?>(null) }
  val tv = LocalTv.current
  LaunchedEffect(unopened) {
    code = null
    val url = unopened ?: return@LaunchedEffect
    if (tv) code = Client.postQr(url)
  }
  val go = { url: String -> Client.web(url).also { unopened = if (it) null else url } }
  val gap = 12.dp
  PostBox(
    gap,
    head = {
      Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(gap)) {
        // .kicker: News, and its day
        val rtl = LocalType.current.rtl
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
          Ico(R.drawable.ic_news, size = 15.dp, tint = Color(0xFFFFB27A))
          val news = w.t("News")
          CssText(if (rtl) news else news.uppercase(), style = baseText().css(11f, 700, Color(0xFFFFB27A), lineHeight = 1.2f, spacing = if (rtl) 0f else 0.12f), maxLines = 1)
          CssText("· " + postDay(post.date, w.lang), style = baseText().css(11f, 600, p.ink3, lineHeight = 1.2f, spacing = if (rtl) 0f else 0.02f), maxLines = 1)
        }
        InPost(post) {
          CssText(post.title, Modifier.fillMaxWidth(), style = baseText().css(20f, 760, lineHeight = 1.3f).copy(textAlign = TextAlign.Center))
        }
      }
    },
    // YouTube's app needs the VPN where YouTube's blocked, as the window's player does (app.js postBlock)
    words = { PostWords(post, pics, Modifier, first, direct = s.active == null || s.relayOn) { go(it) } },
    foot = {
      Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
        unopened?.let { url ->
          Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            val qr = code
            if (qr != null) QrCode(qr, 104.dp, label = w.t("The QR code of this address"), radius = 10.dp, glow = false)
            val align = if (qr != null) TextAlign.Start else TextAlign.Center
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
              CssText(w.t("No app on this device opens this address:"), Modifier.fillMaxWidth(), style = baseText().css(12.5f, 400, p.amber, lineHeight = 1.45f).copy(textAlign = align))
              // an address reads left to right, whichever way the screens' words run
              CssText(url, Modifier.fillMaxWidth(), style = baseText().css(12.5f, 600, p.ink, lineHeight = 1.45f).copy(textAlign = align, textDirection = TextDirection.Ltr))
              if (qr != null) CssText(w.t("Or point your phone's camera at this code."), Modifier.fillMaxWidth(), style = baseText().css(12.5f, 400, p.ink3, lineHeight = 1.45f).copy(textAlign = align))
            }
          }
        }
        val close: @Composable (Modifier) -> Unit = { m ->
          // Close is the window's own word; the post's is its own
          if (post.close == null) Btn(w.t("Close"), m, primary = post.submit == null) { closePost(nav) }
          else InPost(post) { Btn(post.close, m, primary = post.submit == null, wrap = true) { closePost(nav) } }
        }
        val url = post.url
        if (post.submit == null || url == null) Box(Modifier.fillMaxWidth().padding(top = 4.dp)) { close(Modifier.fillMaxWidth()) }
        else WrapActions(close) { m ->
          InPost(post) {
            Btn(post.submit, m, primary = true, wrap = true) { if (go(url)) closePost(nav) }
          }
        }
      }
    },
  )
}

/**
 * The dialog's three parts, one under the other (style.css #post-modal .box, .notes.post): what's over the words and
 * what's under them at their own height, and the words in the room that's left of the dialog's (Dialogs.kt LocalRoom),
 * where they scroll. Never in less than 60 dp of it: in a window too short for that (a phone's split screen), the
 * dialog's box scrolls instead, as any dialog's does, and the buttons aren't cut off.
 */
@Composable
private fun PostBox(gap: Dp, head: @Composable () -> Unit, words: @Composable () -> Unit, foot: @Composable () -> Unit) {
  val room = LocalRoom.current
  Layout(
    content = {
      Box { head() }
      Box { words() }
      Box { foot() }
    },
    modifier = Modifier.fillMaxWidth(),
  ) { m, c ->
    val wide = Constraints(minWidth = c.maxWidth, maxWidth = c.maxWidth)
    val over = m[0].measure(wide)
    val under = m[2].measure(wide)
    val g = gap.roundToPx()
    val left = if (room.isSpecified) (room.roundToPx() - over.height - under.height - 2 * g).coerceAtLeast(60.dp.roundToPx()) else Constraints.Infinity
    val mid = m[1].measure(wide.copy(maxHeight = left))
    layout(c.maxWidth, over.height + g + mid.height + g + under.height) {
      over.place(0, 0)
      mid.place(0, over.height + g)
      under.place(0, over.height + g + mid.height + g)
    }
  }
}

/**
 * A post's words (#post-body; app.js postBlock): the notes' kinds, bigger, in the post's direction; a picture at its
 * own shape from the start, so the words don't jump as it comes; a video as its poster and a play button.
 */
@Composable
private fun PostWords(post: Post, pics: Map<String, Drawable>?, modifier: Modifier, first: FocusRequester, direct: Boolean, open: (String) -> Unit) {
  val p = LocalPalette.current
  // each post's own: one closed scrolled down, the next opens at its top
  val scroll = remember(post.id, post.lang) { ScrollState(0) }
  val stops = remember(post.id, post.lang) { Stops() } // its links, its pictures that link, its videos: where a TV's remote goes in it
  val ownWay = LocalLayoutDirection.current
  val ownType = LocalType.current
  InPost(post) {
    val body = baseText().css(14f, 400, p.ink2, lineHeight = 1.6f)
      .copy(textAlign = if (post.rtl) TextAlign.Right else TextAlign.Left, textDirection = if (post.rtl) TextDirection.Rtl else TextDirection.Ltr)
    val head = body.merge(TextStyle(fontSize = 15.sp))
    Column(modifier.fillMaxWidth().focusRequester(first).remoteScrolls(scroll, always = true, stops = stops).scrolls(scroll).padding(top = 2.dp, bottom = 2.dp, end = 6.dp)) {
      CompositionLocalProvider(LocalStops provides stops) {
        var before: Block? = null
        for (b in post.blocks) {
          val top = when {
            before == null -> 0
            b.kind == "h" -> 16
            b.kind == "li" && before?.kind == "li" -> 4
            else -> 10
          }
          // one that didn't come: what it shows, in words, or nothing; a video keeps its place without its poster
          val pic = b.src?.let { pics?.get(it) }
          val waiting = b.src != null && pics == null
          when (b.kind) {
            "img" -> if (pic == null && !waiting && b.alt.isNullOrBlank()) continue else Picture(b, pic, waiting, top, open)
            "video" -> {
              val site = SITES[b.site]
              val page = b.href
              if (site == null || page == null) continue // a site this version doesn't know
              Video(b, pic, waiting, site, top, body, ownWay, ownType, direct && b.site == "youtube", open)
            }
            else -> NoteBlock(b, body, top, head, wrapLinks = true, open = open)
          }
          before = b
        }
      }
    }
  }
}

/**
 * A picture's box (style.css .pic): as wide as the words, no wider than the picture is, no taller than 340 dp; a tap
 * opens what it links. A screen reader says what it shows (its alt); one that links and has none, where it goes.
 */
@Composable
private fun Picture(b: Block, pic: Drawable?, waiting: Boolean, top: Int, open: (String) -> Unit) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(12.dp)
  val href = b.href
  val alt = b.alt?.takeIf { it.isNotBlank() }
  val link = when {
    href != null -> Modifier.tap(12.dp, pressed = 0.99f, label = alt ?: href) { open(href) }
    alt != null && (pic != null || waiting) -> Modifier.semantics {
      contentDescription = alt
      role = Role.Image
    }
    else -> Modifier
  }
  Box(Modifier.fillMaxWidth().padding(top = top.dp), contentAlignment = Alignment.Center) {
    if (pic == null && !waiting) {
      // .pic.none
      CssText(
        b.alt.orEmpty(),
        Modifier.fillMaxWidth().then(link).background(Color.White.copy(alpha = 0.05f), shape).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line).padding(horizontal = 16.dp, vertical = 18.dp),
        style = baseText().css(12.5f, 400, p.ink3).copy(textAlign = TextAlign.Center),
      )
      return@Box
    }
    val ratio = if (b.w > 0 && b.h > 0) b.w.toFloat() / b.h else 16f / 9f
    val widest = minOf(if (b.w > 0) b.w.dp else Dp.Infinity, 340.dp * ratio)
    Box(
      Modifier.widthIn(max = widest).fillMaxWidth().aspectRatio(ratio).then(link).clip(shape).background(Color.White.copy(alpha = 0.05f))
        .then(if (waiting) Modifier.shimmer() else Modifier).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line),
    ) {
      if (pic != null) Pic(pic, Modifier.fillMaxSize())
    }
  }
}

/**
 * A video (style.css .video): its poster, if it has one, under its site's name and a play button; a tap opens it on its
 * own site. Under it, what it is (its alt) and the same way there in words: the screens' own, so their way and type
 * (`ownWay`, `ownType`), not the post's.
 */
@Composable
private fun Video(b: Block, poster: Drawable?, waiting: Boolean, site: String, top: Int, body: TextStyle, ownWay: LayoutDirection, ownType: Type, direct: Boolean, open: (String) -> Unit) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val shape = RoundedCornerShape(12.dp)
  val page = b.href ?: return
  val watch = w.t("Watch on {}", site)
  Box(
    Modifier.padding(top = top.dp).fillMaxWidth().aspectRatio(16f / 9f).tap(12.dp, pressed = 0.99f, label = watch) { open(page) }
      .clip(shape).background(Color(0xFF0B0912))
      .background(radial(0.5f, 0.4f, Stop(Color(0x38FF7A1A)), Stop(Color(0x14FF3D6E), 0.45f), Stop(Color.Transparent, 0.75f), rx = 1.2f, ry = 0.9f))
      .then(if (waiting) Modifier.shimmer() else Modifier).insetShadow(shape, 0.dp, 0.dp, 1.dp, p.line),
    contentAlignment = Alignment.Center,
  ) {
    if (poster != null) Pic(poster, Modifier.fillMaxSize())
    Box(Modifier.fillMaxSize().background(linear(180f, Color(0x0D07060C), Color(0x7307060C))))
    CssText(
      site,
      Modifier.align(Alignment.TopStart).padding(10.dp).background(Color(0x9E07060C), RoundedCornerShape(999.dp)).padding(horizontal = 9.dp, vertical = 3.dp),
      style = baseText().css(11f, 700, Color.White, spacing = 0.02f), maxLines = 1,
    )
    Box(
      Modifier.size(62.dp).boxShadow(CircleShape, 16.dp, 40.dp, (-10).dp, Color.Black.copy(alpha = 0.8f)).background(linear(135f, p.fox, p.fox2), CircleShape)
        .insetShadow(CircleShape, 1.dp, 0.dp, 0.dp, Color.White.copy(alpha = 0.4f)),
      contentAlignment = Alignment.Center,
    ) { Ico(R.drawable.ic_watch, Modifier.absoluteOffset(x = 1.5.dp), size = 26.dp, tint = Color.White) } // the triangle's own middle, whichever way the words run
  }
  // .video-cap: what it is, and the same way to it in words, at the line's end; under it where the two don't fit side by side
  Layout(
    content = {
      if (!b.alt.isNullOrBlank()) CssText(b.alt, style = body.merge(TextStyle(fontSize = 12.5.sp, color = p.ink3)))
      CompositionLocalProvider(LocalLayoutDirection provides ownWay, LocalType provides ownType) {
        val pill = RoundedCornerShape(999.dp)
        Row(
          // the poster's is the same button, and says so: a screen reader hears one
          Modifier.clearAndSetSemantics { }.tap(999.dp, pressed = 0.97f) { open(page) }.background(Color.White.copy(alpha = 0.06f), pill).insetShadow(pill, 0.dp, 0.dp, 1.dp, p.line)
            .padding(horizontal = 10.dp, vertical = 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
          Ico(R.drawable.ic_external, size = 13.dp, tint = p.ink2)
          CssText(watch, style = baseText().css(12.5f, 650, p.ink2), maxLines = 1)
        }
      }
    },
    modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
  ) { m, c ->
    val loose = Constraints(maxWidth = c.maxWidth)
    val way = m.last().measure(loose)
    val beside = c.maxWidth - way.width - 12.dp.roundToPx()
    val words = m.takeIf { it.size > 1 }?.first()
    when {
      words == null -> layout(c.maxWidth, way.height) { way.placeRelative(c.maxWidth - way.width, 0) }
      beside > 0 && words.maxIntrinsicWidth(Constraints.Infinity) <= beside -> {
        val text = words.measure(loose.copy(maxWidth = beside))
        val h = maxOf(text.height, way.height)
        layout(c.maxWidth, h) {
          text.placeRelative(0, (h - text.height) / 2)
          way.placeRelative(c.maxWidth - way.width, (h - way.height) / 2)
        }
      }
      else -> {
        val text = words.measure(loose)
        val gap = 6.dp.roundToPx()
        layout(c.maxWidth, text.height + gap + way.height) {
          text.placeRelative(0, 0)
          way.placeRelative(c.maxWidth - way.width, text.height + gap)
        }
      }
    }
  }
  // .video-note: the VPN's off, and YouTube's app would have to do without it
  if (direct) {
    CompositionLocalProvider(LocalLayoutDirection provides ownWay, LocalType provides ownType) {
      CssText(
        w.t("If YouTube is blocked on your network, connect to a location first: the video plays through the VPN."),
        Modifier.fillMaxWidth().padding(top = 4.dp), style = baseText().css(12f, 400, p.ink3, lineHeight = 1.5f),
      )
    }
  }
}

// ── Settings → News ────────────────────────────────────────────────────────────────────────

/**
 * Settings' News card (index.html .news-card; app.js renderPosts): the newest post's title and day, how many there are,
 * and a New while one hasn't been shown here; in the fox's colors, whichever the phase's.
 */
@Composable
fun NewsCard(n: Posts, nav: Nav) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val latest = n.latest ?: return
  Card(
    { CardIcon(R.drawable.ic_news, FOX, FOX2) },
    w.t("News"),
    { InPost(latest) { Line(latest.title, baseText().css(15f, 680), Modifier.fillMaxWidth()) } },
    { Line("${postDay(latest.date, w.lang)} · ${if (n.count == 1) w.t("{} post", n.count) else w.t("{} posts", n.count)}", baseText().css(12f, 400, p.ink3)) },
    Modifier.fillMaxWidth(), onClick = { nav.open(SheetId.NEWS) },
    end = {
      if (n.fresh > 0) Tier(w.t("New"), TierKind.NEW)
      Chevron()
    },
  )
}

/**
 * The sheet (index.html #sheet-news; app.js drawPosts): every post for this device, the newest first, each with its
 * day, its title and how it begins; one not shown here yet is marked New. They're asked for apart from the state: as
 * the sheet opens, and again with a newer feed or another language.
 */
@Composable
fun ColumnScope.News(s: State, nav: Nav) {
  val w = LocalWords.current
  SheetHead(R.drawable.ic_news, w.t("News"), w.t("From Foxhole's developer, the newest first."), nav)
  LaunchedEffect(nav.opened, s.posts?.at, s.settings.lang) { Client.posts()?.let { nav.postList = it } } // not got: the ones here stay
  SheetBody {
    Group(0, nav.opened, line = false) {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (post in nav.postList) key(post.id) { PostRow(post) { nav.showPost(post) } }
      }
    }
  }
}

/** A post in the list (style.css .post-row): its day (and New), its title, and how it begins, on two lines at most. */
@Composable
private fun PostRow(post: Post, onClick: () -> Unit) {
  val w = LocalWords.current
  val p = LocalPalette.current
  val shape = RoundedCornerShape(16.dp)
  Row(
    Modifier.fillMaxWidth().tap(16.dp, pressed = 0.99f, onClick = onClick)
      .background(if (post.fresh) Color(0x12FF7A1A) else Color.White.copy(alpha = 0.035f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, if (post.fresh) Color(0x4DFF7A1A) else p.line)
      .padding(start = 16.dp, end = 12.dp, top = 13.dp, bottom = 13.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        CssText(remember(post.date, w.lang) { postDay(post.date, w.lang) }, style = baseText().css(11.5f, 400, p.ink3), maxLines = 1)
        if (post.fresh) Tier(w.t("New"), TierKind.NEW)
      }
      InPost(post) {
        CssText(post.title, Modifier.fillMaxWidth(), style = baseText().css(14.5f, 700, lineHeight = 1.35f))
        val begins = post.begins
        if (begins.isNotEmpty()) CssText(begins, Modifier.fillMaxWidth(), style = baseText().css(12.5f, 400, p.ink3, lineHeight = 1.5f), maxLines = 2, overflow = TextOverflow.Ellipsis)
      }
    }
    Chevron()
  }
}
