package pk.crsp.app.ui

import kotlinx.coroutines.launch
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.background
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.exponentialDecay
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import pk.crsp.app.data.*

@Composable
fun Stepper(quantity: Int, onChange: (Int) -> Unit) = Row(verticalAlignment = Alignment.CenterVertically) {
    val haptics = rememberHaptics()
    FilledTonalButton({ haptics.tick(); onChange(quantity - 1) }, contentPadding = PaddingValues(0.dp), modifier = Modifier.size(48.dp)) { Text("−") }
    Text("$quantity", Modifier.padding(horizontal = 16.dp).popOn(quantity), fontWeight = FontWeight.Bold)
    FilledTonalButton({ haptics.tick(); onChange(quantity + 1) }, contentPadding = PaddingValues(0.dp), modifier = Modifier.size(48.dp)) { Text("+") }
}

/** Contents of the dish sheet: big plate (drag to spin it), options, then amount and add. */
@Composable
fun DishSheet(item: Item, onAdd: (Line) -> Unit) {
    var chosen by remember { mutableStateOf(item.groups.flatMap { g -> g.options.filter { it.isDefault }.take(g.max).map { it.id } }.toSet()) }
    var quantity by remember { mutableIntStateOf(1) }
    val haptics = rememberHaptics()
    val missing = item.groups.firstOrNull { g -> g.options.count { it.id in chosen } < g.min }
    val turn = remember { Animatable(-8f) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { turn.animateTo(0f, spring(dampingRatio = 0.9f, stiffness = 200f)) }

    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
            Box(
                Modifier.fillMaxWidth().height(280.dp).clip(RoundedCornerShape(18.dp)).background(Page)
                    .draggable(
                        rememberDraggableState { dx -> scope.launch { turn.snapTo(turn.value + dx * 0.4f) } },
                        Orientation.Horizontal,
                        onDragStopped = { speed -> haptics.tick(); turn.animateDecay(speed * 0.2f, exponentialDecay(frictionMultiplier = 3f)) },
                    ),
                Alignment.Center,
            ) {
                FoodImage(item.image, Modifier.bubbleIn(item.id, 1).graphicsLayer { rotationZ = turn.value }.size(220.dp).shadow(16.dp, CircleShape).clip(CircleShape))
            }
            Spacer(Modifier.height(16.dp))
            Text(item.name, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
            if (item.description.isNotBlank()) Text(item.description, Modifier.padding(top = 4.dp), color = Muted)
            Text(rs(item.price), Modifier.padding(top = 8.dp), fontSize = 20.sp, fontWeight = FontWeight.Bold)
            item.groups.forEach { group ->
                HorizontalDivider(Modifier.padding(top = 16.dp), color = Soft)
                Row(Modifier.padding(top = 16.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(group.name, Modifier.weight(1f), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text(
                        if (group.min > 0) "Required" else if (group.max > 1) "Up to ${group.max}" else "Optional",
                        Modifier.clip(RoundedCornerShape(8.dp)).background(Page).padding(horizontal = 10.dp, vertical = 4.dp), color = Muted, fontSize = 12.sp,
                    )
                }
                val inGroup = group.options.map { it.id }.toSet()
                group.options.forEach { option ->
                    val on = option.id in chosen
                    Row(
                        Modifier.padding(bottom = 8.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Page)
                            .toggleable(on) {
                                haptics.tick()
                                chosen = when {
                                    on -> chosen - option.id
                                    group.max == 1 -> chosen - inGroup + option.id
                                    chosen.count { it in inGroup } < group.max -> chosen + option.id
                                    else -> chosen
                                }
                            }
                            .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(option.name, fontWeight = FontWeight.Medium)
                            Text("+ ${rs(option.priceDelta)}", color = Muted, fontSize = 12.sp)
                        }
                        Checkbox(on, null, Modifier.popOn(on))
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
        Row(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.clip(CircleShape).background(Page).padding(4.dp)) { Stepper(quantity) { quantity = it.coerceIn(1, 20) } }
            PrimaryButton(
                if (missing != null) "Choose ${missing.name}" else "🛒 ${rs(item.unitPrice(chosen.toList()) * quantity)}",
                Modifier.weight(1f), enabled = missing == null,
            ) { haptics.success(); onAdd(Line(item.id, chosen.toList(), quantity)) }
        }
    }
}
