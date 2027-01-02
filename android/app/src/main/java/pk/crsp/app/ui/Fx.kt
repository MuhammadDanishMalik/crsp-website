package pk.crsp.app.ui

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A wheel that coasts like a real one: it slows by friction, then settles on a notch without bouncing back (no double ticks). */
@Composable
fun wheelFling(state: androidx.compose.foundation.pager.PagerState, notches: Int) = androidx.compose.foundation.pager.PagerDefaults.flingBehavior(
    state,
    pagerSnapDistance = androidx.compose.foundation.pager.PagerSnapDistance.atMost(notches),
    decayAnimationSpec = androidx.compose.animation.core.exponentialDecay(frictionMultiplier = 1.1f),
    snapAnimationSpec = spring(dampingRatio = 1f, stiffness = Spring.StiffnessMediumLow),
)

/** The app's one spring: quick, with only a hint of bounce. Micro, never a show. */
fun <T> jelly() = spring<T>(dampingRatio = 0.75f, stiffness = Spring.StiffnessMedium)

/** Vibrations through the system, so the phone's "touch feedback" setting is respected. No permission needed. */
class Haptics(private val view: View) {
    private fun feel(type: Int) { view.performHapticFeedback(type) }
    fun tick() = feel(HapticFeedbackConstants.CLOCK_TICK)      // one notch of the wheel
    fun tap() = feel(HapticFeedbackConstants.VIRTUAL_KEY)      // a button
    /** A vibration that grows with [f] (0..1): softer ticks far away, firmer ones as you close in, like a rising buzz. */
    fun ramp(f: Float) = feel(
        when {
            f < 0.30f -> if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.SEGMENT_FREQUENT_TICK else HapticFeedbackConstants.CLOCK_TICK
            f < 0.60f -> HapticFeedbackConstants.CLOCK_TICK
            f < 0.85f -> if (Build.VERSION.SDK_INT >= 23) HapticFeedbackConstants.CONTEXT_CLICK else HapticFeedbackConstants.VIRTUAL_KEY
            else -> HapticFeedbackConstants.VIRTUAL_KEY
        },
    )
    fun success() = feel(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS)
}

@Composable
fun rememberHaptics(): Haptics {
    val view = LocalView.current
    return remember(view) { Haptics(view) }
}

/** Squishes while pressed and springs back, with a tap vibration. */
fun Modifier.bouncy(enabled: Boolean = true, onClick: () -> Unit): Modifier = composed {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.95f else 1f, jelly(), label = "press")
    val haptics = rememberHaptics()
    graphicsLayer { scaleX = scale; scaleY = scale }.clickable(source, indication = null, enabled = enabled) { haptics.tap(); onClick() }
}

/** A tap with a light vibration and no squish (the card itself grows while touched). */
fun Modifier.tapOnly(enabled: Boolean = true, onClick: () -> Unit): Modifier = composed {
    val haptics = rememberHaptics()
    clickable(remember { MutableInteractionSource() }, indication = null, enabled = enabled) { haptics.tap(); onClick() }
}

/** A little jump whenever [value] changes (counts, badges, the chosen thing). */
fun Modifier.popOn(value: Any?): Modifier = composed {
    val scale = remember { Animatable(1f) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(value) {
        if (first) first = false
        else {
            scale.snapTo(1.12f)
            scale.animateTo(1f, jelly())
        }
    }
    graphicsLayer { scaleX = scale.value; scaleY = scale.value }
}

/** Settles in softly when it appears; [order] staggers neighbours. */
fun Modifier.bubbleIn(key: Any?, order: Int): Modifier = composed {
    val scale = remember(key) { Animatable(0.95f) }
    LaunchedEffect(key) {
        delay(order.coerceAtMost(5) * 20L)
        launch { scale.animateTo(1f, jelly()) }
    }
    graphicsLayer {
        val p = ((scale.value - 0.95f) / 0.05f).coerceIn(0f, 1.2f)
        scaleX = scale.value; scaleY = scale.value
        alpha = p.coerceAtMost(1f)
        translationY = (1f - p) * 28f
    }
}

/**
 * Clock-like wheel sound, made in code (no audio files, nothing to download).
 * A light "tick" at every small notch and a deeper "tock" at every item.
 * Slow turn = soft, quiet ticks. Fast turn = louder, quicker ticks (a real clock never changes pitch).
 * Uses the system's touch-sound volume channel and stays silent if the phone is silent.
 */
class WheelSound(context: Context) {
    private val pool = SoundPool.Builder().setMaxStreams(6).setAudioAttributes(
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
    ).build()
    private val ready = HashSet<Int>()
    private var tick = 0
    private var tock = 0
    private var lastPlay = 0L

    init {
        pool.setOnLoadCompleteListener { _, id, status -> if (status == 0) ready.add(id) }
        tick = load(context, "wheel_tick_v2.wav", clock(2600.0, 0.034f, 0.0030, 0.0042))
        tock = load(context, "wheel_tock_v2.wav", clock(1500.0, 0.042f, 0.0042, 0.0))
    }

    private fun load(context: Context, name: String, bytes: ByteArray): Int {
        val file = File(context.cacheDir, name)
        if (!file.exists()) file.writeBytes(bytes)
        return pool.load(file.path, 1)
    }

    /**
     * A mechanical clock click, not a tone: a sharp bright transient (filtered noise, gone in about a millisecond)
     * plus a tiny hollow "wood" knock that dies in a few milliseconds. No ringing, so nothing sounds liquid.
     * [echoAt] adds the second, softer click of an escapement ("tik-ik"); 0 = none.
     */
    private fun clock(knockHz: Double, seconds: Float, knockDecay: Double, echoAt: Double): ByteArray {
        val rate = 22050
        val n = (rate * seconds).toInt()
        val rnd = Random(11)
        val out = DoubleArray(n)
        fun click(at: Double, gain: Double) {
            var prev = 0.0
            for (i in 0 until n) {
                val t = i / rate.toDouble() - at
                if (t < 0) continue
                val white = rnd.nextDouble() * 2 - 1
                val bright = white - prev * 0.97 // high-pass: only the sharp edge of the click
                prev = white
                val edge = bright * exp(-t / 0.0007)
                val knock = sin(2 * PI * knockHz * t) * exp(-t / knockDecay) * 0.55
                out[i] += (edge * 0.9 + knock) * gain
            }
        }
        click(0.0, 1.0)
        if (echoAt > 0) click(echoAt, 0.45)
        val peak = out.maxOf { abs(it) }.coerceAtLeast(1e-6)
        val buf = ByteBuffer.allocate(44 + n * 2).order(ByteOrder.LITTLE_ENDIAN)
        buf.put("RIFF".toByteArray()).putInt(36 + n * 2).put("WAVEfmt ".toByteArray())
            .putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
            .put("data".toByteArray()).putInt(n * 2)
        for (v in out) buf.putShort((v / peak * 26000).toInt().toShort())
        return buf.array()
    }

    /** [speed] is how many items per second the wheel is turning. */
    fun play(major: Boolean, speed: Float) {
        val now = System.nanoTime()
        if (now - lastPlay < 14_000_000L) return // very fast: skip ticks that would blur into noise
        val id = if (major) tock else tick
        if (id !in ready) return
        lastPlay = now
        val t = (speed / 14f).coerceIn(0f, 1f).pow(0.6f)
        val vol = (0.45f + 0.55f * t) * if (major) 1f else 0.8f
        pool.play(id, vol, vol, 1, 0, 0.96f + 0.14f * t)
    }

    fun release() = pool.release()
}

/**
 * Plays the wheel sound while [position] (in items, continuous) moves.
 * [perPage] ticks per item; every whole item is a deeper tock. Speed is worked out from how fast ticks arrive.
 */
@Composable
fun WheelTicks(perPage: Int = 4, active: () -> Boolean = { true }, position: () -> Float) {
    val context = LocalContext.current.applicationContext
    val sound = remember { WheelSound(context) }
    DisposableEffect(sound) { onDispose { sound.release() } }
    val isActive by rememberUpdatedState(active)
    LaunchedEffect(sound) {
        var last = floor(position() * perPage).toInt()
        var lastAt = System.nanoTime()
        var speed = 0f
        snapshotFlow(position).collect { p ->
            val idx = floor(p * perPage).toInt()
            if (idx == last) return@collect
            val now = System.nanoTime()
            val jump = abs(idx - last)
            if (jump <= 2 * perPage && isActive()) { // a big jump is a programmatic move, not a turn
                val dt = ((now - lastAt) / 1e9f).coerceAtLeast(0.004f)
                speed = speed * 0.4f + (jump / perPage.toFloat() / dt) * 0.6f
                sound.play(major = idx.mod(perPage) == 0, speed = speed)
            }
            last = idx
            lastAt = now
        }
    }
}
