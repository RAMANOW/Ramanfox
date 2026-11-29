package io.github.diercohen.foxhole.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import kotlinx.coroutines.delay

// A text field (style.css input), as the window's: on a phone, a field; on a TV, a control drawn as one until OK, as the
// window keeps a TV's fields read-only till then. A focused field holds the keyboard's connection, through which the
// TV's keyboard takes the remote's arrows even while it's hidden (NATIVE-UI.md), so the real field is there only while
// typing: OK brings it with the keyboard, and once the keyboard goes it's the control again, the remote on it.

/**
 * A text field: `value`, changed by `onValue`; `placeholder` while it's empty; `icon` at its start (style.css .search);
 * `latin`, what's typed reads left to right in Persian too (an address, a site), else as its first letters go.
 * The keyboard's action key (`ime`) calls `onAction`.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun TextBox(
  value: String,
  onValue: (String) -> Unit,
  placeholder: String,
  modifier: Modifier = Modifier,
  icon: Int? = null,
  height: Dp = 42.dp,
  size: Float = 14f,
  latin: Boolean = false,
  ime: ImeAction = ImeAction.Done,
  onAction: () -> Unit = {},
  keys: KeyboardType = KeyboardType.Text,
  caps: KeyboardCapitalization = KeyboardCapitalization.None,
  hidden: Boolean = false,
  mono: Boolean = false,
  end: (@Composable () -> Unit)? = null,
  visual: VisualTransformation? = null,
  center: Boolean = false,
) {
  val p = LocalPalette.current
  val tv = LocalTv.current
  val keyboard = LocalSoftwareKeyboardController.current
  val focus = LocalFocusManager.current
  val action by rememberUpdatedState(onAction)
  val source = remember { MutableInteractionSource() }
  val focused by source.collectIsFocusedAsState()
  val field = remember { FocusRequester() }
  val stand = remember { FocusRequester() }
  var typing by remember { mutableStateOf(false) }
  val shown = WindowInsets.isImeVisible
  // the keyboard put away: a phone's field's left (Compose would bring the keyboard back as the app comes back); a
  // TV's goes back to its stand-in, the remote on it
  var seen by remember { mutableStateOf(false) }
  LaunchedEffect(shown, focused) {
    if (shown && focused) seen = true
    else if (!shown && seen) {
      seen = false
      if (tv) typing = false else focus.clearFocus()
    }
  }
  LaunchedEffect(typing) {
    if (!tv) return@LaunchedEffect
    if (typing) {
      delay(16)
      runCatching { field.requestFocus() }
      keyboard?.show()
      // no keyboard came (one with keys of its own): the remote's back on the stand-in after a while
      delay(1500)
      if (!seen && !shown) typing = false
    } else if (focused) runCatching { stand.requestFocus() }
  }
  // the field left (the remote moved on, or a row was picked): no more typing
  LaunchedEffect(focused) {
    if (!focused && typing) {
      delay(50)
      if (!focused) typing = false
    }
  }
  val base = baseText().css(size)
  // [dir="rtl"] input:not([dir]): typed Latin, left to right; a search (dir="auto") as its first letters go
  // a dialog's (style.css .modal input): centered, its letters spaced 0.2 em
  val look = if (center) base.copy(textAlign = TextAlign.Center, letterSpacing = 0.2.em, fontFamily = if (mono) Mono else base.fontFamily)
  else base.copy(fontFamily = if (mono) Mono else base.fontFamily)
  val style = look.copy(textDirection = if (latin) TextDirection.Ltr else TextDirection.Content)
  val hint = look.copy(color = p.ink4)
  if (tv && !typing) {
    val standSource = remember { MutableInteractionSource() }
    val on by standSource.collectIsFocusedAsState()
    FieldLook(value, placeholder, hint, icon, height, lit = false, ring = on, modifier.focusRequester(stand).clickable(standSource, null) { typing = true }, end, center) {
      CssText(if (hidden) "•".repeat(value.length) else visual?.filter(androidx.compose.ui.text.AnnotatedString(value))?.text?.text ?: value, Modifier.fillMaxWidth(), style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
  } else {
    BasicTextField(
      value,
      onValue,
      modifier.focusRequester(field),
      textStyle = style,
      singleLine = true,
      keyboardOptions = KeyboardOptions(capitalization = caps, autoCorrectEnabled = false, keyboardType = if (hidden) KeyboardType.Password else keys, imeAction = ime),
      visualTransformation = visual ?: if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
      keyboardActions = KeyboardActions(onAny = { action() }),
      interactionSource = source,
      cursorBrush = SolidColor(p.a1),
      decorationBox = { inner ->
        FieldLook(value, placeholder, hint, icon, height, lit = focused, ring = focused && tv, Modifier, end, center) {
          // as wide as the field, so what's typed lines up as it reads: a site at the left in Persian too (style.css
          // [dir="rtl"] input:not([dir]))
          Box(Modifier.fillMaxWidth(), propagateMinConstraints = true) { inner() }
        }
      },
    )
  }
}

/**
 * How a field looks (style.css input, input:focus, .search): dark, an icon at its start if it has one, the placeholder
 * while it's empty; `lit`, focused, in the phase's color; `ring`, a TV's focus.
 */
@Composable
private fun FieldLook(
  text: String,
  placeholder: String,
  hint: TextStyle,
  icon: Int?,
  height: Dp,
  lit: Boolean,
  ring: Boolean,
  modifier: Modifier,
  end: (@Composable () -> Unit)?,
  center: Boolean,
  content: @Composable () -> Unit,
) {
  val p = LocalPalette.current
  val shape = RoundedCornerShape(14.dp)
  Row(
    modifier.fillMaxWidth().height(height)
      .then(if (lit) Modifier.boxShadow(shape, 0.dp, 26.dp, (-8).dp, p.a1).boxShadow(shape, 0.dp, 0.dp, 4.dp, mix(p.a1, 0.14f)) else Modifier)
      .background(Color.Black.copy(alpha = if (lit) 0.34f else 0.26f), shape)
      .insetShadow(shape, 0.dp, 0.dp, 1.dp, if (lit) mix(p.a1, 0.6f) else p.line)
      .drawWithContent {
        drawContent()
        if (ring) focusRing(14.dp)
      },
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (icon != null) Ico(icon, Modifier.padding(start = 13.dp, end = 10.dp), size = 17.dp, tint = p.ink3)
    Box(Modifier.weight(1f).padding(start = if (icon != null) 0.dp else 14.dp, end = if (end != null) 8.dp else 14.dp), contentAlignment = Alignment.CenterStart) {
      // the placeholder at the start, the right in Persian ([dir="rtl"] input:placeholder-shown); one too long is cut at
      // its end, as Chrome's (no ellipsis)
      if (text.isEmpty()) {
        Box(Modifier.fillMaxWidth().clipToBounds()) {
          CssText(placeholder, if (center) Modifier.fillMaxWidth() else Modifier.wrapContentWidth(Alignment.Start, unbounded = true), style = hint, maxLines = 1, softWrap = false)
        }
      }
      content()
    }
    // a button in the field, at its end (style.css .pw-wrap .mini: 5 px in)
    if (end != null) Box(Modifier.padding(end = 5.dp)) { end() }
  }
}
