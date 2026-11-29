package io.github.diercohen.foxhole.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/** The fox (Fox.kt): its model as fox3d.js builds it, and its mind, a frame at a time, without a GPU. */
class FoxTest {
  private val dt = 1.0 / 60
  private val orange = 0xFFFF7A1A.toInt()
  private val violet = 0xFF8B5CFF.toInt()

  private fun input(mood: FoxMood, still: Boolean = false, lookX: Double = 0.0, lookY: Double = 0.0) =
    FoxInput(mood, orange, violet, still, lookX, lookY)

  private fun FoxMind.run(mood: FoxMood, seconds: Double, still: Boolean = false): FoxFrame {
    var f = step(dt, input(mood, still), 600, 600)
    repeat((seconds / dt).toInt()) { f = step(dt, input(mood, still), 600, 600) }
    return f
  }

  @Test
  fun buildsTheIconsHead() {
    // fox3d.js's: 38 faces a side, an ear's 6 rim pieces, 3 at the back and its dark inside, an eye and its glint each side
    assertEquals(76 * 3, FoxModel.head.count)
    assertEquals(10 * 3, FoxModel.earL.part.count)
    assertEquals(10 * 3, FoxModel.earR.part.count)
    assertEquals(4 * 3, FoxModel.eyes.count)
    for (p in listOf(FoxModel.head, FoxModel.earL.part, FoxModel.earR.part, FoxModel.eyes)) assertEquals(p.count * 16, p.data.size)
    // the two halves mirror each other: each left vertex's x is a right one's, negated
    val xs = (0 until FoxModel.head.count).map { FoxModel.head.data[it * 16] }
    assertEquals(xs.sorted().map { Math.round(it * 1000) }, xs.map { -it }.sorted().map { Math.round(it * 1000) })
  }

  @Test
  fun settlesInEachMood() {
    for (mood in FoxMood.entries) {
      val f = FoxMind(Random(1)).also { it.run(FoxMood.OFF, 1.0) }.run(mood, 8.0)
      assertEquals("$mood sat", mood.goal[4], f.sat.toDouble(), 1e-3)
      assertEquals("$mood light", mood.goal[5], f.light.toDouble(), 1e-3)
      assertEquals("$mood glow", mood.goal[7], f.glowAmt.toDouble(), 1e-3)
      assertEquals("$mood scan", mood.goal[8], f.scan.toDouble(), 1e-3)
      assertEquals("$mood tears", mood.goal[16], f.red.toDouble(), 1e-3)
    }
  }

  @Test
  fun popsOnceConnected() {
    // connecting, then connected: a pop and a burst of light
    val fox = FoxMind(Random(1))
    fox.run(FoxMood.BUSY, 2.0)
    assertEquals(-9.0, fox.burst, 0.0)
    fox.step(dt, input(FoxMood.ON), 600, 600)
    assertTrue(fox.burst > 0)
    assertTrue(fox.frame.pointCount >= 26) // the burst's ring
    // straight from off (the core's state as the app opens), none
    val other = FoxMind(Random(1))
    other.run(FoxMood.OFF, 1.0)
    other.run(FoxMood.ON, 1.0)
    assertEquals(-9.0, other.burst, 0.0)
    assertEquals(0.0, other.pop, 0.0)
  }

  @Test
  fun holdsStillWithAnimationsOff() {
    // the mood's pose at once, its eyes open, facing ahead wherever it's told to look, no pop
    val fox = FoxMind(Random(1))
    fox.run(FoxMood.BUSY, 1.0, still = true)
    var f = fox.step(dt, FoxInput(FoxMood.ON, orange, violet, true, 1.0, 1.0, 1.0), 600, 600)
    assertEquals(1f, f.sat)
    repeat(600) { f = fox.step(dt, FoxInput(FoxMood.ON, orange, violet, true, 1.0, 1.0, 1.0), 600, 600) }
    assertEquals(1f, f.open)
    assertEquals(0.0, fox.pop, 0.0)
    val ahead = FoxMind(Random(1)).run(FoxMood.ON, 0.0, still = true)
    assertTrue(f.head.indices.all { kotlin.math.abs(f.head[it] - ahead.head[it]) < 1e-6 })
  }

  @Test
  fun staysInViewWhateverItDoes() {
    val r = Random(7)
    for (mood in FoxMood.entries) {
      val fox = FoxMind(Random(2))
      repeat(1200) {
        val f = fox.step(dt * r.nextDouble(0.0, 3.0), input(if (it % 300 < 150) mood else FoxMood.BUSY, lookX = r.nextDouble(-1.0, 1.0), lookY = r.nextDouble(-1.0, 1.0)), 673, 673)
        for (m in listOf(f.view, f.head, f.earL, f.earR)) assertTrue(m.all { v -> v.isFinite() })
        assertTrue(f.points.take(f.pointCount * 9).all { v -> v.isFinite() })
        // the head's middle, seen: in the clip space's middle half
        val x = f.view[0] * f.head[12] + f.view[8] * f.head[14] + f.view[12]
        val y = f.view[5] * f.head[13] + f.view[9] * f.head[14] + f.view[13]
        val w = f.view[3] * f.head[12] + f.view[7] * f.head[13] + f.view[11] * f.head[14] + f.view[15]
        assertTrue("$mood: ${x / w}, ${y / w}", kotlin.math.abs(x / w) < 0.5 && kotlin.math.abs(y / w) < 0.5)
      }
    }
  }
}
