package io.github.diercohen.foxhole.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

// Words with markup in them (fa.js and ru.js keep the window's, keyed by its HTML): bold, a code or key, and a button
// or link inside a line of text, which the window draws as a grey pill (style.css's .link). A small part of HTML, read
// into styled text: the tags the window's sentences have, the rest's text kept.

/** A button or link inside a text: its tag (span, button, a) and attributes (data-act, data-arg, data-open, href, …). */
@Immutable
data class Tap(val tag: String, val attrs: Map<String, String>) {
  val act get() = attrs["data-act"]
  val arg get() = attrs["data-arg"]
  val open get() = attrs["data-open"] ?: attrs["href"]
  operator fun get(name: String) = attrs[name]
}

/** A background behind a run: the window's pill (a button in a sentence), or code's and a key's box. */
private enum class Bg(val pad: Float, val radius: Float, val fill: Float, val edge: Boolean) {
  PILL(9f, 999f, 0.06f, true),
  CODE(6f, 6f, 0.07f, false),
}

private val TAG = Regex("""<(/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(/?)>""")
private val ATTR = Regex("""([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?""")
private val ENTITY = Regex("""&(#x?[0-9a-fA-F]+|[a-zA-Z]+);""")
private val NAMED = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ", "rarr" to "→", "larr" to "←", "middot" to "·", "hellip" to "…", "mdash" to "—", "ndash" to "–")

/** HTML's entities as their characters. */
fun unescape(s: String): String =
  if ('&' !in s) s
  else ENTITY.replace(s) { m ->
    val e = m.groupValues[1]
    when {
      e.startsWith("#x") || e.startsWith("#X") -> e.drop(2).toIntOrNull(16)?.let { String(Character.toChars(it)) }
      e.startsWith("#") -> e.drop(1).toIntOrNull()?.let { String(Character.toChars(it)) }
      else -> NAMED[e]
    } ?: m.value
  }

/** The text without its markup (an accessibility label, a check): what the window's textContent would be. */
fun plain(html: String): String = unescape(html.replace(Regex("""<br\s*/?>"""), "\n").replace(TAG, ""))

private const val PAD = "pad:"

/** A word joiner: a run's padding stays on the line with its words, as an inline box's does in the window. */
private const val JOIN = "\u2060"

/**
 * A run with a background, and words in another language, set apart (first strong isolate … pop directional isolate):
 * laid out whole, in its words' own direction, so its padding stays beside them. Without it an English pill in a
 * Persian line (Settings → Language's English) had its padding sent to the line's two ends, its box across the rest.
 */
private const val FSI = "\u2068"
private const val PDI = "\u2069"

/**
 * The words' markup as styled text: <b> and <strong> bold, <em> and <i> italic, <s> struck through, <code> and <kbd> monospace in a box,
 * <br> a new line, and a <button>, <a> or <span class="link"> a pill that `onTap` hears (null: no link in the text).
 * A pill doesn't break across lines, as the window's (white-space: nowrap), unless `wrapPills`: a post's links are
 * words of its sentences, some of them long (style.css .notes.post .link). `taps`, if given, gets each pill's, and
 * the text marks where each one is ("tap" annotations: its place there).
 */
fun markup(
  html: String,
  mono: androidx.compose.ui.text.font.FontFamily,
  pill: SpanStyle,
  onTap: ((Tap) -> Unit)?,
  bold: SpanStyle = SpanStyle(fontWeight = FontWeight(650)),
  taps: MutableList<Tap>? = null,
  wrapPills: Boolean = false,
): AnnotatedString = buildAnnotatedString {
  data class Open(val tag: String, val tap: Tap?, val bg: Bg?, val styleAt: Int, val start: Int, val iso: Boolean = false)
  val open = ArrayList<Open>()
  var at = 0
  fun inPill() = open.any { it.bg == Bg.PILL }
  fun text(s: String) {
    var t = unescape(s)
    if (!wrapPills && open.isNotEmpty() && inPill()) t = t.replace(' ', '\u00a0')
    append(t)
  }
  for (m in TAG.findAll(html)) {
    if (m.range.first > at) text(html.substring(at, m.range.first))
    at = m.range.last + 1
    val closing = m.groupValues[1] == "/"
    val tag = m.groupValues[2].lowercase()
    if (closing) {
      val i = open.indexOfLast { it.tag == tag }
      if (i < 0) continue
      // what's left open inside it closes with it
      while (open.size > i) {
        val o = open.removeAt(open.lastIndex)
        if (o.bg != null) {
          append(JOIN)
          appendInlineContent(PAD + o.bg.name, " ")
          addStringAnnotation("bg", o.bg.name, o.start, length)
        }
        if (o.tap != null) {
          val tap = o.tap
          taps?.let { addStringAnnotation("tap", it.size.toString(), o.start, length); it += tap }
          if (onTap != null) addLink(LinkAnnotation.Clickable(tap.tag, TextLinkStyles(pill), { onTap(tap) }), o.start, length)
        }
        if (o.styleAt >= 0) pop(o.styleAt)
        if (o.iso) append(PDI)
      }
      continue
    }
    val attrs = ATTR.findAll(m.groupValues[3]).associate { a ->
      a.groupValues[1].lowercase() to unescape(a.groupValues[2].ifEmpty { a.groupValues[3].ifEmpty { a.groupValues[4] } })
    }
    val cls = attrs["class"].orEmpty().split(' ')
    // words in another language (lang="fa", "ru": a language's name) in its own font, as the window's --font has them
    val own = attrs["lang"]?.takeIf { it != "en" }?.let { SpanStyle(fontFamily = familyFor(it)) }
    when (tag) {
      "br" -> append('\n')
      "b", "strong" -> open += Open(tag, null, null, pushStyle(bold), length)
      "em", "i" -> open += Open(tag, null, null, pushStyle(SpanStyle(fontStyle = FontStyle.Italic)), length)
      "s", "del" -> open += Open(tag, null, null, pushStyle(SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough)), length)
      "small" -> open += Open(tag, null, null, pushStyle(SpanStyle(fontSize = 0.85.em)), length)
      "code", "kbd" -> {
        append(FSI)
        val start = length
        appendInlineContent(PAD + Bg.CODE.name, " ")
        append(JOIN)
        open += Open(tag, null, Bg.CODE, pushStyle(SpanStyle(fontFamily = mono, fontSize = 0.89.em)), start, iso = true)
      }
      "button", "a" -> {
        append(FSI)
        val start = length
        appendInlineContent(PAD + Bg.PILL.name, " ")
        append(JOIN)
        open += Open(tag, Tap(tag, attrs), Bg.PILL, pushStyle(pill.merge(own)), start, iso = true)
      }
      "span" ->
        if ("link" in cls) {
          append(FSI)
          val start = length
          appendInlineContent(PAD + Bg.PILL.name, " ")
          append(JOIN)
          open += Open(tag, Tap(tag, attrs), Bg.PILL, pushStyle(pill.merge(own)), start, iso = true)
        } else {
          val iso = "lang" in attrs
          if (iso) append(FSI)
          open += Open(tag, null, null, own?.let { pushStyle(it) } ?: -1, length, iso)
        }
      "p", "div", "li" -> {
        if (length > 0 && !toString().endsWith("\n")) append('\n')
        open += Open(tag, null, null, -1, length)
      }
      else -> if (m.groupValues[4] != "/") open += Open(tag, null, null, -1, length)
    }
  }
  if (at < html.length) text(html.substring(at))
}

/**
 * Words with markup, drawn: `html` as `markup` reads it, in `style`, its pills' taps to `onTap`. Plain words are drawn
 * as they are, the same. On a TV, each pill is a control of its own the remote goes to, over it (Compose's links
 * don't take the remote's focus), ringed as the window's :focus and pressed with OK.
 */
@Composable
fun Rich(
  html: String,
  modifier: Modifier = Modifier,
  style: TextStyle = baseText(),
  maxLines: Int = Int.MAX_VALUE,
  bold: Color = Color.Unspecified,
  wrapLinks: Boolean = false, // a link's words break across lines like the words around it (markup's wrapPills)
  onTap: (Tap) -> Unit = {},
) {
  val p = LocalPalette.current
  val tv = LocalTv.current
  val tap by rememberUpdatedState(onTap)
  val pill = SpanStyle(fontWeight = FontWeight(650), color = p.ink2)
  val taps = remember(html, p.ink2, bold, tv, wrapLinks) { ArrayList<Tap>() }
  val text = remember(html, p.ink2, bold, tv, wrapLinks) {
    markup(html, Mono, pill, if (tv) null else ({ t: Tap -> tap(t) }), SpanStyle(fontWeight = FontWeight(650), color = bold), taps, wrapLinks)
  }
  var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
  val size = if (style.fontSize == TextUnit.Unspecified) 14.sp else style.fontSize
  val d = LocalDensity.current
  val inline = remember(size) {
    Bg.entries.associate { bg ->
      PAD + bg.name to InlineTextContent(Placeholder((bg.pad / size.value).em, 0.1.em, PlaceholderVerticalAlign.TextCenter)) { Box(Modifier) }
    }
  }
  // a run's background: its line's middle, the pill's height (the text's, and a little)
  fun pillHeight() = with(d) { size.toPx() } * 1.2f + with(d) { 2.sp.toPx() }
  val lines = remember { IntArray(1) }
  Box(modifier.cssLines(style, lines)) {
    BasicText(
      text,
      Modifier.drawBehind {
        val l = layout ?: return@drawBehind
        for (r in text.getStringAnnotations("bg", 0, text.length)) {
          val bg = Bg.valueOf(r.item)
          val h = pillHeight()
          val first = l.getLineForOffset(r.start)
          val last = l.getLineForOffset((r.end - 1).coerceAtLeast(r.start))
          for (line in first..last) {
            val s = maxOf(r.start, l.getLineStart(line))
            // to the line's last letter: with the space it broke at, the range's box takes in the next line's start too,
            // and a link broken across lines (a post's) had its first line's box from the words' edge
            val e = minOf(r.end, l.getLineEnd(line, visibleEnd = true))
            if (e <= s) continue
            val box = l.getPathForRange(s, e).getBounds()
            val mid = (l.getLineTop(line) + l.getLineBottom(line)) / 2f
            val corner = with(d) { bg.radius.sp.toPx() }.coerceAtMost(h / 2f)
            val topLeft = Offset(box.left, mid - h / 2f)
            val area = Size(box.width, h)
            drawRoundRect(Color.White.copy(alpha = bg.fill), topLeft, area, CornerRadius(corner))
            if (bg.edge) {
              val w = with(d) { 1.sp.toPx() }
              drawRoundRect(p.line, Offset(topLeft.x + w / 2, topLeft.y + w / 2), Size(area.width - w, area.height - w), CornerRadius(corner - w / 2), style = Stroke(w))
            }
          }
        }
      },
      style = style,
      maxLines = maxLines,
      overflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
      inlineContent = inline,
      onTextLayout = { layout = it; lines[0] = it.lineCount },
    )
    val l = layout
    if (tv && l != null) {
      for (r in text.getStringAnnotations("tap", 0, text.length)) {
        val t = taps.getOrNull(r.item.toInt()) ?: continue
        if (r.start >= l.layoutInput.text.length) continue
        val line = l.getLineForOffset(r.start)
        val end = minOf(r.end, l.getLineEnd(line, visibleEnd = true)) // its first line's part, where it's on more than one
        if (end <= r.start) continue
        val box = l.getPathForRange(r.start, end).getBounds()
        val h = pillHeight()
        val mid = (l.getLineTop(line) + l.getLineBottom(line)) / 2f
        Box(
          Modifier
            .layout { m, _ ->
              val placed = m.measure(Constraints.fixed(box.width.roundToInt().coerceAtLeast(1), h.roundToInt()))
              layout(0, 0) { placed.place(box.left.roundToInt(), (mid - h / 2f).roundToInt()) }
            }
            .tap(999.dp, pressed = 0.97f, label = text.substring(r.start, r.end).replace(JOIN, "").trim()) { tap(t) },
        )
      }
    }
  }
}

/** Text put into HTML as text: its &, <, >, " and ' escaped (app.js esc). */
fun esc(s: String?): String =
  s.orEmpty().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

/** A piece of HTML read into a tree: an element, or text (as written, entities and all). */
sealed interface Node {
  /** As HTML again. */
  fun html(): String
}

@Immutable
data class Txt(val raw: String) : Node {
  override fun html() = raw
}

@Immutable
data class El(val tag: String, val attrs: Map<String, String>, val kids: List<Node>) : Node {
  fun has(cls: String) = cls in attrs["class"].orEmpty().split(' ')
  operator fun get(name: String) = attrs[name]

  /** What's in it, as HTML: what Rich draws. */
  val inner: String get() = kids.joinToString("") { it.html() }

  /** The elements in it, its text aside. */
  val elements: List<El> get() = kids.filterIsInstance<El>()

  override fun html() = "<$tag" + attrs.entries.joinToString("") { (k, v) -> " $k=\"${esc(v)}\"" } + ">" + inner + "</$tag>"
}

private val VOID = setOf("br", "img", "input", "hr", "use", "path", "circle", "rect")

/**
 * HTML read into its tree, forgivingly, as a browser does: an end tag closes what's open inside it too, and a stray one
 * is passed over. Text between the blocks that's only spaces is left out.
 */
fun parseHtml(html: String): List<Node> {
  class Open(val tag: String, val attrs: Map<String, String>) {
    val kids = ArrayList<Node>()
  }
  val stack = arrayListOf(Open("", emptyMap()))
  fun text(t: String) {
    if (t.isNotEmpty()) stack.last().kids += Txt(t)
  }
  fun close() {
    val o = stack.removeAt(stack.lastIndex)
    stack.last().kids += El(o.tag, o.attrs, o.kids)
  }
  var at = 0
  for (m in TAG.findAll(html)) {
    text(html.substring(at, m.range.first))
    at = m.range.last + 1
    val tag = m.groupValues[2].lowercase()
    if (m.groupValues[1] == "/") {
      val i = stack.indexOfLast { it.tag == tag }
      if (i > 0) while (stack.size > i) close()
      continue
    }
    val attrs = ATTR.findAll(m.groupValues[3]).associate { a ->
      a.groupValues[1].lowercase() to unescape(a.groupValues[2].ifEmpty { a.groupValues[3].ifEmpty { a.groupValues[4] } })
    }
    if (tag in VOID || m.groupValues[4] == "/") stack.last().kids += El(tag, attrs, emptyList())
    else stack += Open(tag, attrs)
  }
  text(html.substring(at))
  while (stack.size > 1) close()
  return stack[0].kids.filter { it !is Txt || it.raw.isNotBlank() }
}
