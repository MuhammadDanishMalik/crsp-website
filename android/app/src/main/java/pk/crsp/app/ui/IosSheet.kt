package pk.crsp.app.ui

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import kotlinx.coroutines.launch

/**
 * iPhone-style sheet: springs up, the page behind steps back with round corners, drag down to close.
 * Shown while [item] is not null; it keeps the last one on screen while sliding away.
 */
@Composable
fun <T : Any> SheetHost(item: T?, onDismiss: () -> Unit, behind: @Composable () -> Unit, sheet: @Composable (T) -> Unit) {
    var shown by remember { mutableStateOf(item) }
    if (item != null) shown = item
    val progress = remember { Animatable(0f) } // 0 closed, 1 open
    var height by remember { mutableFloatStateOf(1f) }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val dismiss by rememberUpdatedState(onDismiss)
    val open = item != null

    LaunchedEffect(open) {
        if (open) {
            haptics.tap()
            progress.animateTo(1f, spring(dampingRatio = 0.82f, stiffness = 320f))
        } else if (shown != null) {
            haptics.tick()
            progress.animateTo(0f, spring(dampingRatio = 1f, stiffness = 400f))
            shown = null
        }
    }
    BackHandler(open) { dismiss() }

    // white status bar icons while the page sits back on black
    val view = LocalView.current
    LaunchedEffect(open) {
        (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view).isAppearanceLightStatusBars = !open }
    }

    fun drag(dy: Float) = scope.launch { progress.snapTo((progress.value - dy / height).coerceIn(0f, 1f)) }
    suspend fun settle(velocity: Float) {
        if (velocity > 1200f || progress.value < 0.7f) dismiss()
        else progress.animateTo(1f, jelly())
    }
    // dragging the content down from its top also drags the sheet
    val nested = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y >= 0 || progress.value >= 1f) return Offset.Zero
                drag(available.y)
                return Offset(0f, available.y)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || available.y <= 0) return Offset.Zero
                drag(available.y)
                return Offset(0f, available.y)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (progress.value >= 0.999f) return Velocity.Zero
                settle(available.y)
                return available
            }
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                val p = progress.value.coerceIn(0f, 1f)
                scaleX = 1f - 0.08f * p
                scaleY = 1f - 0.08f * p
                translationY = 10.dp.toPx() * p
                clip = p > 0f
                shape = RoundedCornerShape(20.dp * p)
            },
        ) { behind() }
        shown?.let { current ->
            Box(
                Modifier.fillMaxSize().graphicsLayer { alpha = progress.value.coerceIn(0f, 1f) }
                    .background(Color.Black.copy(alpha = 0.35f)).clickable(interactionSource = null, indication = null) { dismiss() },
            )
            Column(
                Modifier.fillMaxSize().statusBarsPadding().padding(top = 14.dp)
                    .graphicsLayer {
                        height = size.height
                        translationY = (1f - progress.value) * size.height
                    }
                    .clip(RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)).background(Color.White)
                    .clickable(interactionSource = null, indication = null) {}, // touches stay in the sheet
            ) {
                Box(
                    Modifier.fillMaxWidth().height(28.dp).draggable(
                        rememberDraggableState { drag(it) }, Orientation.Vertical, onDragStopped = { settle(it) },
                    ),
                    Alignment.Center,
                ) { Box(Modifier.size(40.dp, 5.dp).clip(CircleShape).background(Color(0xFFD1D1D6))) }
                Box(Modifier.weight(1f).nestedScroll(nested).navigationBarsPadding().imePadding()) {
                    key(current) { sheet(current) }
                }
            }
        }
    }
}
