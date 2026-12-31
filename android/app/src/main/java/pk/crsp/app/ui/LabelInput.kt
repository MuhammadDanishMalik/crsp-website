package pk.crsp.app.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/*
 * Label input, ported 1:1 from the bench "Label input" block (React + CSS) to Compose.
 *
 * A field whose label is its placeholder until you are in it. On focus the label lifts into the top edge with a small
 * hop running along its letters, the outline darkens in place (1 -> 1.5 stroke), and the top line parts under the label
 * from its middle outward. ONE THING MOVES: the outline is always whole; focus only changes its ink and opens the gap.
 * The notch is the label's own width, measured. It never opens inside a corner's curve: a rounder field starts its label further in.
 *
 * Numbers are the original's: height 52, lifted scale 0.78, stroke sits 0.75 inside the box, notch padding 5,
 * label x = max(14, corner + 4), gap 320 ms, hop of 3 per letter.
 */

private const val LIFT = 0.78f   // the lifted label's size against its resting one
private const val HOP_MS = 620f

@Composable
fun LabelInput(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    /** the field's corner; at half the height (26 dp) it is a pill */
    corner: Dp = 20.dp,
    /** a password: masked, with an eye to reveal it */
    secret: Boolean = false,
    keyboardType: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    minLines: Int = 1,
) {
    val haptics = rememberHaptics()
    var focus by remember { mutableStateOf(false) }
    var show by remember { mutableStateOf(false) }
    val up = focus || value.isNotEmpty()
    val t by animateFloatAsState(if (up) 1f else 0f, tween(320, easing = FastOutSlowInEasing), label = "lbiUp")
    val inkAlpha by animateFloatAsState(if (focus) 1f else 0.18f, tween(200), label = "lbiInk")
    val ink = Ink // drawn solid inside an offscreen layer that carries the alpha, so where two pieces of line meet they never double up
    val strokeDp by animateFloatAsState(if (focus) 1.5f else 1f, tween(200), label = "lbiStroke")
    val labelColor by animateColorAsState(if (focus) Ink else Muted, tween(200), label = "lbiLabel")
    var lw by remember { mutableFloatStateOf(40f) } // the label's width at its resting size, px
    val cornerPx = min(corner.value, 26f)
    val lx = max(14f, cornerPx + 4f).dp

    // the hop running along the letters, once each time the label lifts
    val hop = remember { Animatable(1f) }
    LaunchedEffect(up) { if (up) { hop.snapTo(0f); hop.animateTo(1f, tween(HOP_MS.toInt(), easing = LinearEasing)) } }

    Box(modifier.fillMaxWidth().heightIn(min = 52.dp)) {
        // the outline: always whole, only its ink changes and the top line parts under the label
        Canvas(Modifier.matchParentSize().graphicsLayer { alpha = inkAlpha; compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen }) {
            val w = size.width; val h = size.height
            val sw = strokeDp.dp.toPx()
            val inset = 0.75.dp.toPx()
            val r = min(cornerPx.dp.toPx(), h / 2f)
            val a = r - inset
            val rr = w - inset; val bb = h - inset
            val mid = w / 2f
            val lxPx = lx.toPx()
            val x0 = max(r * 0.6f, lxPx - 5.dp.toPx())
            val x1 = lxPx + lw * LIFT + 5.dp.toPx()
            val right = Path().apply {
                moveTo(x1, inset); lineTo(w - r, inset)
                if (r > 0f) {
                    arcTo(Rect(Offset(w - r - a, r - a), Size(2 * a, 2 * a)), -90f, 90f, false)
                    lineTo(rr, h - r)
                    arcTo(Rect(Offset(w - r - a, h - r - a), Size(2 * a, 2 * a)), 0f, 90f, false)
                } else { lineTo(rr, inset); lineTo(rr, bb) }
                lineTo(mid, bb)
            }
            val left = Path().apply {
                moveTo(x0, inset); lineTo(r, inset)
                if (r > 0f) {
                    arcTo(Rect(Offset(r - a, r - a), Size(2 * a, 2 * a)), -90f, -90f, false)
                    lineTo(inset, h - r)
                    arcTo(Rect(Offset(r - a, h - r - a), Size(2 * a, 2 * a)), 180f, -90f, false)
                } else { lineTo(inset, inset); lineTo(inset, bb) }
                lineTo(mid, bb)
            }
            val style = Stroke(width = sw, cap = StrokeCap.Butt)
            drawPath(right, ink, style = style)
            drawPath(left, ink, style = style)
            // the gap, as two halves from the middle to each side; opening retracts them from the middle outward
            if (t < 0.999f) {
                val nm = (x0 + x1) / 2f
                drawLine(ink, Offset(nm + (x0 - nm) * t, inset), Offset(x0, inset), sw)
                drawLine(ink, Offset(nm + (x1 - nm) * t, inset), Offset(x1, inset), sw)
            }
        }

        // the label: the placeholder at rest, lifts into the top edge, each letter hopping in turn
        Box(Modifier.align(Alignment.TopStart).height(52.dp).padding(start = lx)) {
            Row(
                Modifier.align(Alignment.CenterStart).onSizeChanged { lw = it.width.toFloat() }.graphicsLayer {
                    transformOrigin = TransformOrigin(0f, 0.5f)
                    translationY = -26.dp.toPx() * t
                    val sc = 1f - (1f - LIFT) * t
                    scaleX = sc; scaleY = sc
                },
            ) {
                label.forEachIndexed { i, ch ->
                    Text(
                        ch.toString(), Modifier.graphicsLayer {
                            val x = (hop.value * HOP_MS - i * 38f) / 360f
                            translationY = if (x in 0f..1f) -3.dp.toPx() * sin(PI.toFloat() * x) else 0f
                        },
                        color = labelColor, fontSize = 16.sp, maxLines = 1, softWrap = false,
                    )
                }
            }
        }

        BasicTextField(
            value, onValueChange,
            Modifier.fillMaxWidth().onFocusChanged { focus = it.isFocused },
            textStyle = TextStyle(color = Ink, fontSize = 16.sp),
            cursorBrush = SolidColor(Ink),
            singleLine = singleLine, minLines = minLines,
            keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboardType),
            visualTransformation = if (secret && !show) PasswordVisualTransformation() else VisualTransformation.None,
            decorationBox = { inner ->
                Box(
                    Modifier.heightIn(min = 52.dp).padding(start = lx, end = if (secret) 48.dp else lx, top = if (singleLine) 0.dp else 16.dp, bottom = if (singleLine) 0.dp else 14.dp),
                    contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart,
                ) { inner() }
            },
        )

        if (secret) {
            val slash by animateFloatAsState(if (show) 1f else 0f, tween(200), label = "eye")
            val tint by animateColorAsState(if (focus) Ink else Muted, tween(200), label = "eyeTint")
            Box(
                Modifier.align(Alignment.TopEnd).size(52.dp)
                    .clickable(remember { MutableInteractionSource() }, indication = null) { haptics.tap(); show = !show },
                Alignment.Center,
            ) {
                Canvas(Modifier.size(18.dp).graphicsLayer { val sc = 1f; scaleX = sc }) {
                    val k = size.width / 24f
                    val st = Stroke(2f * k, cap = StrokeCap.Round)
                    val lens = Path().apply {
                        moveTo(2f * k, 12f * k); quadraticBezierTo(12f * k, -1f * k, 22f * k, 12f * k); quadraticBezierTo(12f * k, 25f * k, 2f * k, 12f * k)
                    }
                    drawPath(lens, tint, style = st)
                    drawCircle(tint, 3f * k, Offset(12f * k, 12f * k), style = st)
                    if (slash > 0f) drawLine(tint, Offset(3f * k, 3f * k), Offset((3f + 18f * slash) * k, (3f + 18f * slash) * k), 2f * k, StrokeCap.Round)
                }
            }
        }
    }
}
