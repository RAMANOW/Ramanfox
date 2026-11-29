package io.github.diercohen.foxhole.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reduce Motion (Motion.kt): drawn as the core says once it knows, and Compose's animations ending at once while still. */
class MotionTest {
  @Test
  fun followsTheCoreOnceItKnows() {
    // the device not looked at yet, no choice: nothing known, the fox waits
    Motion.follow(MotionState(reduced = false, chosen = null, why = null, notice = null, device = false))
    assertFalse(Motion.known)
    // a weak device: still, and Compose's animations take no time
    Motion.follow(MotionState(reduced = true, chosen = null, why = "device", notice = "device", device = true))
    assertTrue(Motion.known)
    assertTrue(Motion.still)
    assertEquals(0f, MotionScale.scaleFactor)
    // turned off in Settings: full motion, at Android's own speed
    Motion.follow(MotionState(reduced = false, chosen = false, why = "device", notice = null, device = true))
    assertFalse(Motion.still)
    assertEquals(1f, MotionScale.scaleFactor)
    // the user's choice, before the device was looked at: known too
    Motion.follow(MotionState(reduced = true, chosen = true, why = null, notice = null, device = false))
    assertTrue(Motion.still)
  }
}
