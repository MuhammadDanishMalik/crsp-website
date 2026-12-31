package pk.crsp.app.ui

import kotlinx.coroutines.flow.drop
import androidx.compose.ui.unit.Dp
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.PagerSnapDistance
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

data class DialEntry(val id: String, val name: String, val image: String)

private val SLOT = 80.dp
private val RADIUS = 250.dp
private const val LOOPS = 1000 // the wheel has no end

/**
 * Categories on a real wheel: items ride a circle, tilt with it and go round and round.
 * Swipe right = clockwise. Each notch vibrates; the chosen bubble jumps.
 * Positions are read in the draw phase, so turning does not recompose.
 */
@Composable
fun CategoryDial(
    entries: List<DialEntry>, selected: String, flipped: Boolean = false,
    slot: Dp = SLOT, bubble: Dp = 64.dp, onSelect: (String) -> Unit,
) {
    val way = if (flipped) -1f else 1f // flipped = the lower half of the circle
    val n = entries.size
    val pager = rememberPagerState(initialPage = n * (LOOPS / 2) + entries.indexOfFirst { it.id == selected }.coerceAtLeast(0)) { n * LOOPS }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val select by rememberUpdatedState(onSelect)
    val dragged by pager.interactionSource.collectIsDraggedAsState()
    var used by rememberSaveable { mutableStateOf(false) }
    val slotPx = with(LocalDensity.current) { slot.toPx() }

    LaunchedEffect(dragged) { if (dragged) used = true }
    WheelTicks(perPage = 4, active = { used }) { pager.currentPage + pager.currentPageOffsetFraction }
    LaunchedEffect(pager, entries) {
        snapshotFlow { pager.currentPage }.drop(1).collect { page ->
            haptics.tick()
            select(entries[page % n].id)
        }
    }
    // chosen somewhere else (the "More" sheet): turn the wheel to it
    LaunchedEffect(selected) {
        val target = entries.indexOfFirst { it.id == selected }
        if (target >= 0 && !pager.isScrollInProgress && target != pager.currentPage % n) pager.scrollToPage(pager.currentPage - pager.currentPage % n + target)
    }
    // until the customer has turned it once, the wheel nudges once to say "spin me"
    LaunchedEffect(Unit) {
        if (!used) {
            delay(900)
            if (!pager.isScrollInProgress) {
                pager.animateScrollBy(slotPx * 0.2f, tween(250))
                pager.animateScrollBy(-slotPx * 0.2f, tween(250))
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        BoxWithConstraints(Modifier.fillMaxWidth().height(bubble + 82.dp)) {
            val step = asin(slot / RADIUS) // angle between neighbours
            Canvas(Modifier.fillMaxSize().clipToBounds()) {
                val r = RADIUS.toPx()
                val rim = bubble.toPx() / 2 + 6.dp.toPx() // where the bubble centres ride
                val center = Offset(size.width / 2, if (flipped) size.height - rim - r else rim + r)
                drawCircle(Soft, r, center, style = Stroke(40.dp.toPx()))
                // notches on the rim turn with the wheel
                val turn = (pager.currentPage + pager.currentPageOffsetFraction) % 1f
                for (i in -24..24) {
                    val a = (i / 4f - turn) * step
                    val inner = r - if (i % 4 == 0) 34.dp.toPx() else 30.dp.toPx()
                    val outer = r - 24.dp.toPx()
                    drawLine(
                        Muted.copy(alpha = 0.35f),
                        center + Offset(sin(a) * inner, -way * cos(a) * inner), center + Offset(sin(a) * outer, -way * cos(a) * outer),
                        2.dp.toPx(), StrokeCap.Round,
                    )
                }
            }
            HorizontalPager(
                pager,
                pageSize = PageSize.Fixed(slot),
                contentPadding = PaddingValues(horizontal = (maxWidth - slot) / 2),
                flingBehavior = wheelFling(pager, 10),
                beyondViewportPageCount = 3,
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                val entry = entries[page % n]
                // 0 = far from the arrow, 1 = exactly under it. Read only while drawing, so a spin never recomposes.
                fun near() = (1f - abs(page - pager.currentPage - pager.currentPageOffsetFraction)).coerceIn(0f, 1f)
                Column(
                    Modifier.fillMaxSize().graphicsLayer {
                        val d = page - pager.currentPage - pager.currentPageOffsetFraction
                        val a = d * step
                        val r = RADIUS.toPx()
                        translationX = r * sin(a) - d * slot.toPx()
                        translationY = way * r * (1 - cos(a))
                        rotationZ = way * a * 180f / PI.toFloat()
                        val s = 1f + 0.1f * near() - min(abs(d), 2f) * 0.07f
                        scaleX = s
                        scaleY = s
                        alpha = (3.2f - abs(d)).coerceIn(0f, 1f)
                    }.bouncy { used = true; scope.launch { pager.animateScrollToPage(page, animationSpec = jelly()) } },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = if (flipped) Arrangement.Bottom else Arrangement.Top,
                ) {
                    if (flipped) DialLabel(entry.name, ::near)
                    Box(
                        Modifier.padding(vertical = 6.dp).size(bubble).shadow(6.dp, CircleShape).background(Color.White, CircleShape)
                            // the red ring fades in as the bubble comes under the arrow, and out as it leaves
                            .drawBehind { drawCircle(Red.copy(alpha = near()), style = Stroke(3.dp.toPx())) }
                            .padding(3.dp).clip(CircleShape).background(Color.White),
                        Alignment.Center,
                    ) {
                        Box(Modifier.fillMaxSize().graphicsLayer { val z = 0.94f + 0.12f * near(); scaleX = z; scaleY = z }, Alignment.Center) {
                            if (entry.image.startsWith("emoji:")) Text(entry.image.removePrefix("emoji:"), fontSize = 28.sp)
                            else FoodImage(entry.image, Modifier.fillMaxSize().clip(CircleShape))
                        }
                    }
                    if (!flipped) DialLabel(entry.name, ::near)
                }
            }
        }
        DownArrow(Modifier.padding(vertical = 4.dp).popOn(selected))
        AnimatedVisibility(!used && !flipped) { Text("Spin the wheel", color = Muted, fontSize = 12.sp) }
    }
}

/** Muted and chosen looks are stacked and cross-fade with how close the item is to the arrow. */
@Composable
private fun DialLabel(name: String, near: () -> Float) = Box(Modifier.graphicsLayer { translationY = -3.dp.toPx() * near() }, Alignment.Center) {
    Text(name, Modifier.graphicsLayer { alpha = 1f - near() }, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = Muted)
    Text(name, Modifier.graphicsLayer { alpha = near() }, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = Ink, fontWeight = FontWeight.Bold)
}

/** A solid arrow: "what you pick shows down here". It hops once with each new choice. */
@Composable
private fun DownArrow(modifier: Modifier) = Canvas(modifier.size(36.dp, 40.dp)) {
    val w = size.width
    val h = size.height
    val path = Path().apply {
        moveTo(w * 0.34f, 0f)
        lineTo(w * 0.66f, 0f)
        lineTo(w * 0.66f, h * 0.5f)
        lineTo(w, h * 0.5f)
        lineTo(w / 2, h)
        lineTo(0f, h * 0.5f)
        lineTo(w * 0.34f, h * 0.5f)
        close()
    }
    drawPath(path, Red)
}
