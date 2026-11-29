package io.github.diercohen.foxhole.ui

import android.app.ActivityManager
import android.content.Context
import android.database.ContentObserver
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.GLES20
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.AnimationVector
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Reduce Motion (Settings; the core's src/motion.ts, as app.js renderMotion): nothing moves about, no 3D fox, no embers
// or grain. Compose's animations end at once (MotionScale, the screens' recomposer's duration scale: 0 while still), the
// clock the endless ones are drawn from stands at 0 (rememberClock), and the orb has its power sign, not the fox. But
// it isn't stiff (style.css's still rules): what comes and goes fades in place, a switch's knob and a choice's thumb go
// over (keptTo: short, no bounce, at Android's own speed), and what says it's working keeps turning: the comet round
// the orb while connecting, and the spinners (rememberSpinClock).
//
// The core decides (the device, Android's Remove animations, the user's own choice); it's kept here too, to draw so
// from the start. The device is looked at once, on a thread of its own, the first time the core has none of it; Android's
// animation scale is told to the core as it changes.

/** The state's motion (motion.ts MotionView). */
data class MotionState(
  val reduced: Boolean,
  /** The user's own choice in Settings, or null: as the device and the system have it. */
  val chosen: Boolean?,
  /** What reduces it by itself, chosen or not: "device" or "system"; null for nothing. */
  val why: String?,
  /** The one-time notice to show ("device" or "system"), till it's seen. */
  val notice: String?,
  /** Whether the device's been looked at (the core keeps it). */
  val device: Boolean,
)

object Motion {
  private const val TAG = "Foxhole"

  /** Draw without motion: as the core says, else as kept from the last start, else as Android's animations are. */
  var still by mutableStateOf(false)
    private set

  /** Whether it's known yet: on the very first start, not till the core's looked at the device. The fox waits for it. */
  var known by mutableStateOf(false)
    private set

  /** Android's animator duration scale (Developer options; 0: Accessibility's Remove animations). */
  @Volatile
  var systemScale = 1f
    private set

  private var prefs: android.content.SharedPreferences? = null
  private var told = false

  /** As the app starts: what was kept, and Android's scale followed from then on. */
  fun init(context: Context) {
    if (prefs != null) return
    val app = context.applicationContext
    systemScale = scaleOf(app)
    prefs = app.getSharedPreferences("motion", Context.MODE_PRIVATE)
    val kept = prefs?.getString("motion", null)
    still = if (kept != null) kept == "still" else systemScale == 0f
    known = kept != null
    val uri = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE)
    app.contentResolver.registerContentObserver(uri, false, object : ContentObserver(Handler(Looper.getMainLooper())) {
      override fun onChange(selfChange: Boolean) {
        val was = systemScale == 0f
        systemScale = scaleOf(app)
        if (told && was != (systemScale == 0f)) Client.fire("motionEnv", mapOf("system" to (systemScale == 0f)))
      }
    })
  }

  /** As the state says (renderMotion): kept, once the core's looked at the device or the user chose. */
  fun follow(m: MotionState?) {
    if (m == null || (!m.device && m.chosen == null)) return
    if (still != m.reduced || !known) prefs?.edit()?.putString("motion", if (m.reduced) "still" else "full")?.apply()
    still = m.reduced
    known = true
  }

  /** Once a start (app.js tellMotion): the device, if the core has none of it (looked at off the main thread), and Android's scale. */
  fun tell(m: MotionState?, context: Context, tv: Boolean) {
    if (told || m == null) return
    told = true
    val app = context.applicationContext
    Client.scope.launch {
      val facts = if (m.device) null else withContext(Dispatchers.Default) { facts(app, tv) }
      Client.fire("motionEnv", mapOf("facts" to facts, "system" to (systemScale == 0f)))
    }
  }

  private fun scaleOf(context: Context) = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)

  /** What the app can tell of this device (motion.ts DeviceFacts): a TV or a phone, its GPU, memory and cores. */
  private fun facts(context: Context, tv: Boolean): Map<String, Any?> {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val mem = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
    return mapOf(
      "type" to if (tv) "tv" else "phone",
      "gpu" to runCatching { glRenderer() }.onFailure { Log.w(TAG, "looking at the GPU: $it") }.getOrNull(),
      "memGb" to mem.totalMem / 1073741824.0,
      "cores" to Runtime.getRuntime().availableProcessors(),
      "lowRam" to am.isLowRamDevice,
    )
  }

  /** The GPU's name (GL_RENDERER), from an OpenGL ES 2 context on a 1×1 surface of its own, let go of at once. */
  private fun glRenderer(): String? {
    val dpy = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    val v = IntArray(2)
    if (dpy == EGL14.EGL_NO_DISPLAY || !EGL14.eglInitialize(dpy, v, 0, v, 1)) return null
    val attrs = intArrayOf(EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT, EGL14.EGL_NONE)
    val configs = arrayOfNulls<EGLConfig>(1)
    val n = IntArray(1)
    if (!EGL14.eglChooseConfig(dpy, attrs, 0, configs, 0, 1, n, 0) || n[0] == 0) return null
    val ctx = EGL14.eglCreateContext(dpy, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
    if (ctx == EGL14.EGL_NO_CONTEXT) return null
    val surface = EGL14.eglCreatePbufferSurface(dpy, configs[0], intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
    try {
      if (surface == EGL14.EGL_NO_SURFACE || !EGL14.eglMakeCurrent(dpy, surface, surface, ctx)) return null
      return GLES20.glGetString(GLES20.GL_RENDERER)?.trim()?.takeIf { it.isNotEmpty() }
    } finally {
      // not eglTerminate: the display is the fox's too (Fox.kt Egl)
      EGL14.eglMakeCurrent(dpy, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(dpy, surface)
      EGL14.eglDestroyContext(dpy, ctx)
      EGL14.eglReleaseThread()
    }
  }
}

/**
 * The screens' animation speed (FoxholeActivity's recomposer, and the dialogs' and popups' windows with it): 0 while
 * still, so each of Compose's animations ends at once; else Android's own (Developer options' speeds), but never 0 by
 * it: Remove animations reduces motion through the core, and the user's choice of full motion there wins.
 */
object MotionScale : MotionDurationScale {
  override val scaleFactor: Float get() = if (Motion.still) 0f else Motion.systemScale.takeIf { it > 0f } ?: 1f
}

/** What's kept with Reduce Motion runs at Android's own speed (Developer options), not the screens' 0 (MotionScale). */
object KeptScale : MotionDurationScale {
  override val scaleFactor: Float get() = Motion.systemScale.takeIf { it > 0f } ?: 1f
}

/** With Reduce Motion, how what's kept goes: 0.2 s, eased out (CSS's ease-out), as style.css's still transitions. */
fun <T> stillTween(ms: Int = 200): AnimationSpec<T> = tween(ms, easing = CubicBezierEasing(0f, 0f, 0.58f, 1f))

/**
 * An animation kept with Reduce Motion (a fade, a switch's knob, the phase's colors): there `still` (short, eased out,
 * no bounce), at Android's own speed; else `spec`, as ever.
 */
suspend fun <T, V : AnimationVector> Animatable<T, V>.keptTo(target: T, spec: AnimationSpec<T>, still: AnimationSpec<T> = stillTween()) {
  if (Motion.still) withContext(KeptScale) { animateTo(target, still) } else animateTo(target, spec)
}

/** animateFloatAsState, kept with Reduce Motion (keptTo). */
@Composable
fun keptFloatAsState(target: Float, spec: AnimationSpec<Float>): State<Float> {
  val a = remember { Animatable(target) }
  LaunchedEffect(target) { a.keptTo(target, spec) }
  return a.asState()
}

/** animateColorAsState, kept with Reduce Motion (keptTo), `still` there. */
@Composable
fun keptColorAsState(target: Color, spec: AnimationSpec<Color>, still: AnimationSpec<Color>): State<Color> {
  val a = remember { androidx.compose.animation.Animatable(target) }
  LaunchedEffect(target) { a.keptTo(target, spec, still) }
  return a.asState()
}

/** How far something that fades and moves has moved, 0 to 1: with Reduce Motion it's where it ends at once, and only fades. */
fun moved(v: Float) = if (Motion.still) 1f else v
