package pk.crsp.app.ui

import androidx.compose.foundation.layout.offset
import pk.crsp.app.data.quickLine
import pk.crsp.app.data.unitPrice
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import kotlinx.coroutines.withTimeoutOrNull
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import pk.crsp.app.data.Item
import pk.crsp.app.data.rs

/**
 * Touch state shared by the dish cards and the basket bucket, in window coordinates.
 * Everything here follows the finger: how big the card is, how big the bucket is, how close they are.
 * Nothing is a canned animation; the bucket grows with the touch and with how near the dish is to it.
 */
@Stable
class DragCart {
    var item by mutableStateOf<Item?>(null)        // the dish being carried (or flying home / into the basket)
    var pos by mutableStateOf(Offset.Zero)         // the finger
    var origin by mutableStateOf(Offset.Zero)      // where the card sits (the dish flies back there if dropped elsewhere)
    var pressing by mutableStateOf(false)          // a finger is on any dish card
    var bucket by mutableStateOf<Rect?>(null)
    var reach by mutableFloatStateOf(600f)         // how far away the bucket starts to react
    var landed by mutableStateOf<Boolean?>(null)   // null: still carried, true: into the basket, false: back to the card

    /** 0 far away … 1 right on the bucket. Read while drawing, so it never recomposes. */
    val near: Float
        get() {
            val b = bucket ?: return 0f
            if (item == null || landed != null) return 0f
            val x = (1f - (pos - b.center).getDistance() / reach).coerceIn(0f, 1f)
            return x * x
        }
    /** 0 far from the bucket … 1 on it, but stretched over the whole screen (near only reacts in the last stretch). */
    val closeness: Float
        get() {
            val b = bucket ?: return 0f
            if (item == null || landed != null) return 0f
            return (1f - (pos - b.center).getDistance() / (reach * 4.5f)).coerceIn(0f, 1f)
        }
    val over: Boolean get() = bucket?.inflate(36f)?.contains(pos) == true
}

class DishDrag {
    var pressing by mutableStateOf(false)
    var dragging by mutableStateOf(false)
    var win = Offset.Zero
    var size = IntSize.Zero
}

/** Tap = open. Touch = the card grows a little. Hold and move = carry the dish to the bucket; let go on it to add. */
fun Modifier.dishDrag(item: Item, drag: DragCart, st: DishDrag, onDrop: () -> Unit): Modifier = composed {
    val haptics = rememberHaptics()
    val drop by rememberUpdatedState(onDrop)
    onGloballyPositioned { st.win = it.positionInWindow(); st.size = it.size }
        .pointerInput(item.id, item.available) {
            awaitEachGesture {
                // The whole gesture is read in the Initial pass: children (the tap on the card) and the list's own scroll
                // never get to eat the touch before we know if it is a tap, a scroll, or a hold-and-carry.
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                st.pressing = true
                drag.pressing = true
                fun release() { st.dragging = false; st.pressing = false; drag.pressing = false }
                if (!item.available) { release(); return@awaitEachGesture }
                val tapOrScroll = withTimeoutOrNull(140L) {
                    var done = false
                    while (!done) {
                        val ch = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id }
                        done = ch == null || ch.changedToUpIgnoreConsumed() || (ch.position - down.position).getDistance() > viewConfiguration.touchSlop
                    }
                    true
                }
                if (tapOrScroll != null) { release(); return@awaitEachGesture } // let go early, or started to scroll
                // held long enough: carry the dish
                haptics.tick()
                st.dragging = true
                drag.landed = null
                drag.item = item
                drag.origin = st.win + Offset(st.size.width / 2f, st.size.height / 3f)
                drag.pos = st.win + down.position
                var released = false
                while (true) {
                    val ch = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                    ch.consume()
                    drag.pos = st.win + ch.position
                    if (ch.changedToUpIgnoreConsumed()) { released = true; break }
                }
                release()
                if (released && drag.over) {
                    drag.landed = true
                    haptics.success()
                    drop()
                } else drag.landed = false
            }
        }
}

/** The basket as a dark pill: bag, count, and the price in a light pill. It is also the place you drop a dish. */
@Composable
fun Bucket(count: Int, total: Long, drag: DragCart, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val ready by animateFloatAsState(if (drag.landed == true) 1.2f else if (drag.pressing || drag.item != null) 1.07f else 1f, jelly(), label = "bucketReady")
    // carrying a dish: the bucket shrinks while it is far and swells as the dish comes closer, and leans toward the finger
    val carrying = drag.item != null && drag.landed == null
    val mix by animateFloatAsState(if (carrying) 1f else 0f, tween(180), label = "bucketCarry")
    val scaleNow = { val carry = 0.76f + 0.30f * drag.closeness + 0.16f * drag.near; ready + (carry - ready) * mix }
    // while a dish hovers over the bucket the price already rolls up by what it would add (and rolls back if it leaves)
    val preview by remember { derivedStateOf { val it2 = drag.item; if (it2 != null && drag.landed == null && drag.over) it2.unitPrice(it2.quickLine().optionIds) else 0L } }
    Box(modifier) {
    Row(
        Modifier
            .onGloballyPositioned { drag.bucket = it.boundsInWindow(); drag.reach = it.size.height * 5f }
            .graphicsLayer {
                // the bucket lifts off the page as it swells: bigger = higher = deeper, softer shadow
                val s = scaleNow() + (if (mix < 0.5f) 0.16f * drag.near else 0f)
                scaleX = s; scaleY = s
                val b = drag.bucket
                if (b != null && mix > 0f) {
                    translationX = ((drag.pos.x - b.center.x) * 0.14f).coerceIn(-52.dp.toPx(), 52.dp.toPx()) * mix
                    translationY = 14.dp.toPx() * (1f - drag.closeness) * mix
                }
            }
            .drawBehind { liftShadow(((scaleNow() - 1f) / 0.2f).coerceIn(0f, 1.3f)) }
            .background(Ink, CircleShape)
            .drawBehind { drawCircle(Red.copy(alpha = drag.near), radius = size.minDimension / 2f + 0.dp.toPx(), style = Stroke(3.dp.toPx())) ; drawRoundGlow(drag.near) }
            .clip(CircleShape)
            .clickable(remember { MutableInteractionSource() }, indication = null, onClick = onClick)
            .padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Isx.Cart.linear, "Basket", Modifier.size(18.dp), tint = Color.White)
        Text("$count", Modifier.padding(horizontal = 8.dp).popOn(count), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Box(Modifier.height(34.dp).clip(CircleShape).background(Color(0xFFF1F1F3)).padding(horizontal = 14.dp), Alignment.Center) {
            RollingPrice(total + preview)
        }
    }
    }
}

/** "Rs 1,250": each digit rolls on its own like the iOS counter; only the digits that change move. */
@Composable
fun RollingPrice(total: Long, size: androidx.compose.ui.unit.TextUnit = 14.sp, color: Color = Ink) {
    val text = rs(total)
    var last by remember { mutableLongStateOf(total) }
    val up = total >= last
    SideEffect { last = total }
    Row(verticalAlignment = Alignment.CenterVertically) {
        // index from the right so the units digit stays the units digit when the length changes
        text.indices.forEach { i ->
            val c = text[i]
            val key = text.length - i
            key(key) {
                AnimatedContent(
                    c,
                    transitionSpec = {
                        val d = if (up) 1 else -1
                        (slideInVertically(tween(260)) { d * it } + fadeIn(tween(200))) togetherWith
                            (slideOutVertically(tween(260)) { -d * it } + fadeOut(tween(160)))
                    },
                    label = "digit",
                ) { ch -> Text("$ch", color = color, fontWeight = FontWeight.ExtraBold, fontSize = size, maxLines = 1) }
            }
        }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawRoundGlow(near: Float) {
    if (near <= 0.02f) return
    drawCircle(Red.copy(alpha = 0.10f * near), radius = size.minDimension / 2f * (1f + 0.5f * near))
}

/** The dish in the finger. It grows as it nears the bucket, shrinks into it on a drop, and slides back to its card otherwise. */
@Composable
fun DragGhost(drag: DragCart, windowOrigin: Offset) {
    val item = drag.item ?: return
    val fly by animateFloatAsState(
        if (drag.landed != null) 1f else 0f, tween(if (drag.pos == drag.origin) 240 else 320, easing = androidx.compose.animation.core.FastOutSlowInEasing), label = "ghostFly",
        finishedListener = { if (drag.landed != null) { drag.item = null; drag.landed = null } },
    )
    val size = 112.dp
    Box(
        Modifier
            .offset {
                val target = when (drag.landed) { true -> drag.bucket?.center ?: drag.pos; false -> drag.origin; null -> drag.pos }
                val p = drag.pos + (target - drag.pos) * fly
                IntOffset((p.x - windowOrigin.x - size.toPx() / 2).roundToInt(), (p.y - windowOrigin.y - size.toPx() / 2).roundToInt())
            }
            .size(size)
            .graphicsLayer {
                val s = (1.08f - 0.55f * kotlin.math.sqrt(drag.near)) * (1f - fly * (if (drag.landed == true) 0.8f else 0f))
                scaleX = s; scaleY = s
                alpha = if (drag.landed == true) 1f - fly * 0.6f else 1f
            }
            .clip(CircleShape),
    ) { FoodImage(item.image, Modifier.fillMaxSize()) }
}

/** The "+" button: the dish lifts off its card, flies into the bucket (which swells to meet it), and is added on arrival. */
fun DragCart.flyIn(item: Item, from: Offset) {
    this.item = item
    pos = from
    origin = from
    landed = null // the ghost appears on the card first; the caller flips it to true one frame later so it animates
}

/** A soft, spread-out shadow made of stacked translucent pills: the higher the bucket is lifted (rise 0..1), the wider, lower and darker it falls. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.liftShadow(rise: Float) {
    val layers = 40
    val reach = (40f + 84f * rise).dp.toPx()
    val drop = (14f + 44f * rise).dp.toPx()
    for (i in 0 until layers) {
        val t = (i + 1f) / layers
        val grow = reach * t
        val a = (0.020f + 0.016f * rise) * (1f - t) * kotlin.math.sqrt(1f - t) + 0.0006f
        drawRoundRect(
            Color.Black.copy(alpha = a),
            topLeft = Offset(-grow, -grow * 0.3f + drop * t),
            size = androidx.compose.ui.geometry.Size(size.width + 2 * grow, size.height + 2 * grow * 0.45f),
            cornerRadius = androidx.compose.ui.geometry.CornerRadius(size.height / 2f + grow * 0.45f),
        )
    }
}
