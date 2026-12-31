package pk.crsp.app.ui

import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.min
import kotlin.math.cos
import kotlin.math.sqrt
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pk.crsp.app.Service

/** A pill whose top edge arches up gently in the middle and whose ends are full half-circles, like the system tab bar. */
class ArchBar(private val lift: Dp, private val raise: Dp = lift) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density) =
        Outline.Generic(Crescent.outer(size.width, size.height, with(density) { lift.toPx() }, with(density) { raise.toPx() }))
}

/**
 * One curve for the whole bar, so the bar and the pill inside it always agree.
 * Both edges bow up in the middle (top by [l], bottom lifted by [up]); the two ends are half circles.
 */
object Crescent {
    /** y of the top and bottom edge at x. */
    fun edges(x: Float, w: Float, h: Float, l: Float, up: Float): Pair<Float, Float> {
        val r = (h - l) / 2f
        val cy = l + r
        return when {
            x < r -> { val d = r - x; val k = sqrt((r * r - d * d).coerceAtLeast(0f)); (cy - k) to (cy + k) }
            x > w - r -> { val d = x - (w - r); val k = sqrt((r * r - d * d).coerceAtLeast(0f)); (cy - k) to (cy + k) }
            else -> { val u = (x - r) / (w - 2 * r); val k = 4f * u * (1f - u); (l * (1f - 0.75f * k)) to (h - up * k) }
        }
    }

    private fun xs(from: Float, to: Float, n: Int) = List(n + 1) { i -> from + (to - from) * (1f - cos(PI.toFloat() * i / n)) / 2f } // denser at the ends

    fun outer(w: Float, h: Float, l: Float, up: Float): Path = Path().apply {
        val pts = xs(0f, w, 120)
        pts.forEachIndexed { i, x -> val y = edges(x, w, h, l, up).first; if (i == 0) moveTo(x, y) else lineTo(x, y) }
        pts.asReversed().forEach { x -> lineTo(x, edges(x, w, h, l, up).second) }
        close()
    }

    /** A pill from [xa] to [xb] that stays [inset] away from the bar's edge all along, with half-round ends. */
    fun pill(w: Float, h: Float, l: Float, up: Float, xa: Float, xb: Float, inset: Float): Path = Path().apply {
        val pts = xs(xa, xb, 80)
        // the bar's own rounded ends are not used here: the pill makes its own half-round ends, concentric with the bar's
        val r = (h - l) / 2f
        fun top(x: Float) = edges(x.coerceIn(r, w - r), w, h, l, up).first + inset
        fun bot(x: Float) = edges(x.coerceIn(r, w - r), w, h, l, up).second - inset
        val half = pts.maxOf { (bot(it) - top(it)) / 2f }.coerceAtLeast(1f)
        fun squeeze(x: Float): Float { val d = min(x - xa, xb - x); return if (d >= half) 1f else sqrt((1f - (1f - d / half).pow(2)).coerceAtLeast(0f)) }
        fun yTop(x: Float): Float { val t = top(x); val b = bot(x); return (t + b) / 2f - (b - t) / 2f * squeeze(x) }
        fun yBot(x: Float): Float { val t = top(x); val b = bot(x); return (t + b) / 2f + (b - t) / 2f * squeeze(x) }
        pts.forEachIndexed { i, x -> if (i == 0) moveTo(x, yTop(x)) else lineTo(x, yTop(x)) }
        pts.asReversed().forEach { x -> lineTo(x, yBot(x)) }
        close()
    }
}

/** Draws the sliding pill behind the items of a [Crescent] bar: it follows the bar's curve, so the gap is the same all round. */
fun Modifier.crescentThumb(
    lift: Dp, raise: Dp, padStart: Dp, padEnd: Dp, cells: Int, at: () -> Float, inset: Dp, color: Color, gap: Dp = 0.dp,
): Modifier = drawBehind {
    val l = lift.toPx(); val up = raise.toPx()
    val cell = (size.width - padStart.toPx() - padEnd.toPx()) / cells
    val xa = padStart.toPx() + cell * at() + gap.toPx()
    val path = Crescent.pill(size.width, size.height, l, up, xa, xa + cell - 2 * gap.toPx(), inset.toPx())
    drawPath(path, Color(0x14000000), style = androidx.compose.ui.graphics.drawscope.Stroke(width = 3.dp.toPx())) // a faint soft edge
    drawPath(path, color)
}

/** Light frosted glass, like the system tab bars: soft white, a thin bright edge, a faint shadow. */
val Glass = Color.White.copy(alpha = 0.97f)
val GlassEdge = Color.White

/** The small round glass buttons on either side of the segment. */
@Composable
fun GlassButton(label: String, modifier: Modifier = Modifier, badge: Int = 0, onClick: () -> Unit, icon: @Composable () -> Unit) {
    Box(modifier.size(46.dp)) {
        Box(
            Modifier.fillMaxSize().shadow(8.dp, CircleShape, ambientColor = Color(0x33000000), spotColor = Color(0x33000000))
                .background(Glass, CircleShape).border(1.dp, GlassEdge, CircleShape).bouncy(onClick = onClick),
            Alignment.Center,
        ) { icon() }
    }
}

/** Basket: three big cards, so the choice is clear before paying. Only the chosen one opens its own fields below. */
@Composable
fun ServiceCards(selected: Service, onSelect: (Service) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Service.entries.forEach { s ->
            val on = s == selected
            val lift by animateFloatAsState(if (on) 1f else 0f, jelly(), label = "card")
            Column(
                Modifier.weight(1f).graphicsLayer { val z = 1f + 0.04f * lift; scaleX = z; scaleY = z }
                    .shadow((1 + 5 * lift).dp, RoundedCornerShape(16.dp))
                    .background(if (on) Red else Color.White, RoundedCornerShape(16.dp))
                    .bouncy { onSelect(s) }.padding(vertical = 12.dp, horizontal = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(s.icon, fontSize = 24.sp)
                Text(s.label, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp, color = if (on) Color.White else Ink, maxLines = 1)
                Text(s.line, fontSize = 10.sp, color = if (on) Color.White.copy(alpha = 0.85f) else Muted, textAlign = TextAlign.Center, lineHeight = 12.sp)
            }
        }
    }
}
