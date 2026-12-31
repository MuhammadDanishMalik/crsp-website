package pk.crsp.app.ui

import pk.crsp.app.Service
import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.location.LocationManager
import android.os.CancellationSignal
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import pk.crsp.app.AppViewModel
import pk.crsp.app.Screen
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import pk.crsp.app.data.*

/** One location fix, only when the customer taps the button. Permission is asked first by the caller. */
@SuppressLint("MissingPermission")
private fun locate(context: Context, done: (Pair<Double, Double>?) -> Unit) {
    val manager = context.getSystemService(LocationManager::class.java)
    val provider = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER).firstOrNull { manager.isProviderEnabled(it) }
        ?: return done(null)
    runCatching {
        LocationManagerCompat.getCurrentLocation(manager, provider, null as CancellationSignal?, ContextCompat.getMainExecutor(context)) { l ->
            done(l?.let { it.latitude to it.longitude })
        }
    }.onFailure { done(null) }
}

/** Round little − / + button for the dark basket rows. */
@Composable
private fun Dot(label: String, onClick: () -> Unit) {
    val haptics = rememberHaptics()
    Box(Modifier.size(34.dp).bouncy(onClick = { haptics.tick(); onClick() }).clip(CircleShape).background(Color(0xFF2A2A30)), Alignment.Center) {
        Text(label, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

/**
 * Slide to confirm: the dark thumb follows the finger; let go past the end and it fires, let go early and it springs back.
 * [onDone] runs once per slide.
 */
@Composable
fun SlideButton(label: String, enabled: Boolean, busy: Boolean, onDone: () -> Unit) {
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val pos = remember { androidx.compose.animation.core.Animatable(0f) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    var track by remember { mutableFloatStateOf(0f) }
    val pad = with(density) { 5.dp.toPx() }
    val thumb = with(density) { 52.dp.toPx() }
    val max = (track - thumb - 2 * pad).coerceAtLeast(1f)
    val ink = Ink
    var dragging by remember { mutableStateOf(false) }
    val grow by animateFloatAsState(if (dragging) 1.1f else 1f, jelly(), label = "thumbGrow")
    var sinceTick by remember { mutableFloatStateOf(0f) }
    Box(
        Modifier.fillMaxWidth().height(62.dp)
            .graphicsLayer { val f = pos.value / max; val sc = 1f + 0.035f * f; scaleX = sc; scaleY = sc } // the whole button swells as the thumb closes in
            .clip(CircleShape).background(Color(0xFFEDEDF0))
            .onSizeChanged { track = it.width.toFloat() }
            .drawBehind { drawRect(Red.copy(alpha = 0.16f + 0.22f * (pos.value / max)), size = androidx.compose.ui.geometry.Size(pos.value + thumb + 2 * pad, size.height)) },
        Alignment.CenterStart,
    ) {
        Text(
            if (busy) "Sending…" else label, Modifier.fillMaxWidth().graphicsLayer { alpha = (1f - pos.value / max * 1.6f).coerceIn(0f, 1f) },
            textAlign = TextAlign.Center, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = if (enabled) ink else Muted,
        )
        Text(">>>", Modifier.align(Alignment.CenterEnd).padding(end = 20.dp).graphicsLayer { alpha = 0.5f * (1f - pos.value / max) }, color = Muted, fontWeight = FontWeight.Bold)
        Box(
            Modifier.offset { androidx.compose.ui.unit.IntOffset((pos.value + pad).roundToInt(), 0) }.size(52.dp).graphicsLayer { val sc = grow + 0.14f * (pos.value / max); scaleX = sc; scaleY = sc }.clip(CircleShape)
                .background(if (enabled) ink else Color(0xFF9A9AA2))
                .draggable(
                    androidx.compose.foundation.gestures.rememberDraggableState { d -> if (enabled && !busy) scope.launch { pos.snapTo((pos.value + d).coerceIn(0f, max)); sinceTick += kotlin.math.abs(d); val f = pos.value / max; val gap = with(density) { (46f - 34f * f * f).dp.toPx() }; if (sinceTick >= gap) { sinceTick = 0f; haptics.ramp(f) } } },
                    androidx.compose.foundation.gestures.Orientation.Horizontal, enabled = enabled && !busy,
                    onDragStarted = { haptics.tick(); dragging = true },
                    onDragStopped = {
                        dragging = false; sinceTick = 0f
                        if (pos.value > max * 0.85f) {
                            haptics.success(); pos.animateTo(max); onDone()
                            kotlinx.coroutines.delay(700); pos.animateTo(0f, jelly())
                        } else pos.animateTo(0f, jelly())
                    },
                ),
            Alignment.Center,
        ) { Icon(if (pos.value > max * 0.88f) Isx.Check.linear else Isx.Next.linear, "Slide to confirm", tint = Color.White, modifier = Modifier.size(28.dp).graphicsLayer { val f = pos.value / max; translationX = 6.dp.toPx() * f; val sc = 1f + 0.3f * f; scaleX = sc; scaleY = sc; rotationZ = -12f * f * (1f - f) * 4f }) }
    }
}

/** A small entrance for anything in the card: it rises and fades in after [delayMs], once. Runs in graphicsLayer only. */
@Composable
private fun Modifier.enter(delayMs: Int, rise: Int = 10): Modifier {
    val t = remember { Animatable(0f) }
    LaunchedEffect(Unit) { kotlinx.coroutines.delay(delayMs.toLong()); t.animateTo(1f, tween(420, easing = EaseOutQuint)) }
    return graphicsLayer { alpha = t.value; translationY = rise.dp.toPx() * (1f - t.value); val sc = 0.94f + 0.06f * t.value; scaleX = sc; scaleY = sc }
}

/** The main red button: presses in, its arrow slides forward under the thumb, and it pops when it becomes usable. */
@Composable
private fun NextButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    val haptics = rememberHaptics()
    val source = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.96f else 1f, jelly(), label = "nextScale")
    val arrow by animateDpAsState(if (pressed) 10.dp else 0.dp, spring(0.55f, 500f), label = "nextArrow")
    Row(
        Modifier.fillMaxWidth().height(52.dp).popOn(enabled).graphicsLayer { scaleX = scale; scaleY = scale }.clip(CircleShape)
            .background(if (enabled) Red else Color(0xFFE0E0E3))
            .clickable(source, indication = null, enabled = enabled) { haptics.tap(); onClick() },
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = if (enabled) Color.White else Color(0xFF9A9AA2), fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Icon(Isx.Next.linear, null, Modifier.size(22.dp).offset(x = arrow), tint = if (enabled) Color.White else Color(0xFF9A9AA2))
    }
}

private enum class Step(val title: String) { Basket("Basket"), Details("How and where"), Review("Check and send") }

@Composable
private fun Dock(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().padding(8.dp).clip(RoundedCornerShape(24.dp)).background(Color.White).padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp), content = content,
)

@Composable
private fun TotalRow(total: Long) = Row(verticalAlignment = Alignment.Bottom) {
    Text("Total Amount", Modifier.weight(1f), fontWeight = FontWeight.Bold)
    RollingPrice(total, 28.sp)
}

@Composable
private fun SummaryLine(label: String, value: String) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
    Text(label, Modifier.width(96.dp), color = Muted, fontSize = 13.sp)
    Text(value, Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
}

/**
 * The whole checkout inside the basket card, one clear step at a time:
 * Basket (dishes) → How and where (service, time, address) → Check and send (summary, slide to checkout) → waiting for the shop → confirmed.
 * Steps slide sideways; the bar at the top shows where you are.
 */
@Composable
fun CartSheet(vm: AppViewModel, header: Modifier, onClose: () -> Unit) {
    val menu = vm.menu
    val context = LocalContext.current
    val service = vm.service
    val pickup = service != Service.Delivery
    var step by rememberSaveable { mutableIntStateOf(0) }
    var table by rememberSaveable { mutableStateOf("") }
    var minutes by rememberSaveable { mutableIntStateOf(20) }
    var address by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var location by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    var locating by remember { mutableStateOf("") }
    val haptics = rememberHaptics()

    val find = {
        locating = "Finding you…"
        locate(context) { location = it; locating = if (it == null) "Could not get your location. Turn location on and try again." else "" }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it }) find() else locating = "Location is needed to check that we deliver to you."
    }

    val tracking = vm.trackNo != null && vm.cart.isEmpty()
    val shown = if (tracking) 3 else step.coerceIn(0, 2)
    val ready = pickup || (address.trim().length >= 8 && location != null)
    // the arrow leans back a little once there is a step to go back to
    val backness by animateFloatAsState(if (step > 0 && !tracking) 1f else 0f, spring(0.6f, 400f), label = "backness")
    val goBack = { if (tracking) { if (vm.trackOrder?.state != "new" && vm.trackOrder != null) vm.finishTracking(false) else onClose() } else if (step > 0) { haptics.tick(); step -= 1 } else onClose() }
    androidx.activity.compose.BackHandler(step > 0 && !tracking) { goBack() }

    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().then(header).padding(16.dp, 14.dp, 16.dp, 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).enter(120).bouncy(onClick = goBack).clip(CircleShape).background(Color(0x26FFFFFF)), Alignment.Center) {
                Icon(Isx.Back.linear, if (step > 0 && !tracking) "Previous step" else "Close basket", Modifier.graphicsLayer { translationX = -3.dp.toPx() * (1f - backness) }, tint = Color.White)
            }
            AnimatedContent(if (tracking) "Your order" else Step.entries[shown].title, Modifier.weight(1f), transitionSpec = { (fadeIn(tween(220, 90)) + slideInVertically(tween(260, 60)) { it / 3 }) togetherWith (fadeOut(tween(120)) + slideOutVertically(tween(160)) { -it / 3 }) }, label = "title") { t ->
                Text(t, Modifier.fillMaxWidth(), color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            }
            Spacer(Modifier.size(44.dp))
        }
        if (!tracking && !(menu == null || vm.cart.isEmpty())) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Step.entries.forEachIndexed { i, _ ->
                    val f by animateFloatAsState(if (i <= shown) 1f else 0f, tween(420, easing = EaseOutQuint), label = "stepbar")
                    Box(Modifier.weight(1f).height(4.dp).enter(60 + i * 70).clip(CircleShape).background(Color(0x33FFFFFF))) {
                        Box(Modifier.fillMaxHeight().fillMaxWidth(f).clip(CircleShape).background(Color.White))
                    }
                }
            }
        }
        if (!tracking && (menu == null || vm.cart.isEmpty())) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(8.dp).clip(RoundedCornerShape(24.dp)).background(Color.White), Alignment.Center) {
                Message("Basket is empty", "Add something tasty first.", "See the menu") { onClose() }
            }
            return@Column
        }
        AnimatedContent(
            shown, Modifier.weight(1f).fillMaxWidth(),
            transitionSpec = {
                val fwd = targetState > initialState
                // the new step glides in over a longer path, the old one slips away shorter and faster: a little depth
                (slideInHorizontally(tween(460, easing = EaseOutQuint)) { if (fwd) it / 4 else -it / 4 } + fadeIn(tween(300, 90))) togetherWith
                    (slideOutHorizontally(tween(300, easing = EaseOutQuint)) { if (fwd) -it / 7 else it / 7 } + fadeOut(tween(170)))
            },
            label = "step",
        ) { at ->
            if (at == 3) { Waiting(vm); return@AnimatedContent }
            val m = menu!!
            val rows = vm.cart.mapIndexedNotNull { index, line -> m.items.find { it.id == line.itemId }?.let { Triple(index, line, it) } }
            val total = rows.sumOf { (_, line, item) -> item.unitPrice(line.optionIds) * line.quantity }
            Column(Modifier.fillMaxSize()) {
                when (at) {
                    0 -> LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp, 8.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        items(rows, key = { (index, _, _) -> index }) { (index, line, item) ->
                            val unit = item.unitPrice(line.optionIds)
                            Row(Modifier.fillMaxWidth().animateItem().enter(150 + minOf(index, 7) * 55, 22), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                FoodImage(item.image, Modifier.size(58.dp).clip(CircleShape))
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(item.name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 2)
                                    val options = item.groups.flatMap { it.options }.filter { it.id in line.optionIds }.joinToString { it.name }
                                    if (options.isNotEmpty()) Text(options, color = Color(0xFF9A9AA2), fontSize = 12.sp, maxLines = 1)
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Dot("−") { vm.setQuantity(index, line.quantity - 1) }
                                        Text("${line.quantity}", Modifier.popOn(line.quantity), color = Color.White, fontWeight = FontWeight.Bold)
                                        Dot("+") { vm.setQuantity(index, line.quantity + 1) }
                                    }
                                }
                                Box(Modifier.clip(CircleShape).background(Color.White).padding(horizontal = 12.dp, vertical = 6.dp)) {
                                    Text(rs(unit * line.quantity), color = Ink, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp)
                                }
                            }
                        }
                    }
                    1 -> Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color.White).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text("How do you want it?", fontWeight = FontWeight.Bold)
                            ServiceCards(service) { vm.chooseService(it) }
                            if (service == Service.DineIn) LabelInput(table, { table = it.take(10) }, "Table number (optional)")
                            if (pickup) {
                                Text(if (service == Service.DineIn) "We will have it ready in about" else "Ready in about")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    listOf(20, 30, 45, 60).forEach { mm -> FilterChip(minutes == mm, { minutes = mm }, { Text("$mm min") }) }
                                }
                            } else {
                                LabelInput(address, { address = it }, "Full delivery address", singleLine = false, minLines = 2)
                                OutlinedButton(
                                    { permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) },
                                    Modifier.fillMaxWidth(),
                                ) { Text(if (location == null) "Use my current location" else "✓ Location added") }
                                if (locating.isNotEmpty()) Text(locating, color = Muted)
                            }
                            LabelInput(note, { note = it.take(200) }, "Note for the kitchen (optional)", singleLine = false)
                        }
                    }
                    else -> Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color.White).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            SummaryLine("Order type", "${service.label} · ${service.line}")
                            if (pickup) SummaryLine(if (service == Service.DineIn) "Ready in" else "Pick up in", "about $minutes min")
                            if (service == Service.DineIn && table.isNotBlank()) SummaryLine("Table", table)
                            if (!pickup) SummaryLine("Deliver to", address.trim())
                            if (note.isNotBlank()) SummaryLine("Note", note.trim())
                            HorizontalDivider()
                            rows.forEach { (_, line, item) -> SummaryLine("${line.quantity} ×", item.name) }
                        }
                    }
                }
                Dock {
                    TotalRow(total)
                    when (at) {
                        0 -> NextButton("Next", true) { step = 1 }
                        1 -> {
                            if (!ready) Text("Add your address and location to continue.", color = Muted, style = MaterialTheme.typography.bodySmall)
                            NextButton("Next", ready) { step = 2 }
                        }
                        else -> {
                            Text(
                                if (service == Service.DineIn) "Come in and sit down. Pay at the counter. Any discount is applied by the shop." else if (pickup) "Pay at the counter. Any discount is applied by the shop." else "Cash on delivery. Delivery charge and any discount are added by the shop.",
                                color = Muted, style = MaterialTheme.typography.bodySmall,
                            )
                            ErrorText(vm.error)
                            when {
                                !menu.shop.open -> Text(menu.shop.message, color = Red)
                                !vm.signedIn -> SlideButton("Slide to sign in", true, false) { vm.go(Screen.SignIn) }
                                else -> SlideButton("Slide to checkout", ready, vm.busy) { vm.placeOrder(service, minutes, table, address, location, note) }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** After sending: waits for the shop (polls every few seconds), then shows accepted or not accepted. */
@Composable
private fun Waiting(vm: AppViewModel) {
    val o = vm.trackOrder
    val phase = when { o == null || o.state == "new" -> 0; o.state == "rejected" || o.status == "voided" -> 2; else -> 1 }
    val pop = remember { Animatable(0f) }
    LaunchedEffect(phase) { pop.snapTo(0f); if (phase != 0) pop.animateTo(1f, spring(dampingRatio = 0.55f, stiffness = 380f)) }
    val pulse = if (phase == 0) rememberInfiniteTransition(label = "wait").animateFloat(0f, 1f, infiniteRepeatable(tween(1300, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "pulse") else null
    val haptics = rememberHaptics()
    val ripple = remember { Animatable(0f) }
    LaunchedEffect(phase) { ripple.snapTo(0f); if (phase != 0) { if (phase == 1) haptics.success(); ripple.animateTo(1f, tween(900, easing = EaseOutQuint)) } }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Box(Modifier.size(150.dp), Alignment.Center) {
                Box(Modifier.size(150.dp).graphicsLayer { val r = ripple.value; if (r > 0f && r < 1f) { scaleX = 0.7f + 1.1f * r; scaleY = scaleX; alpha = 0.35f * (1f - r) } else { scaleX = 1f; scaleY = 1f; alpha = 0f } }.clip(CircleShape).background(if (phase == 1) Color(0xFF22A559) else Red))
                Box(Modifier.size(150.dp).graphicsLayer { val v = pulse?.value ?: 0f; scaleX = 0.8f + 0.2f * v; scaleY = 0.8f + 0.2f * v; alpha = if (phase == 0) 0.25f * (1f - v) + 0.1f else 0f }.clip(CircleShape).background(Color.White))
                Box(
                    Modifier.size(104.dp).graphicsLayer { val v = if (phase == 0) 1f else pop.value; scaleX = v; scaleY = v }.clip(CircleShape)
                        .background(when (phase) { 1 -> Color(0xFF22A559); 2 -> Red; else -> Color(0xFF2A2A30) }),
                    Alignment.Center,
                ) {
                    if (phase == 1) Icon(Isx.Check.linear, "Accepted", Modifier.size(56.dp), tint = Color.White)
                    else if (phase == 2) Text("✕", color = Color.White, fontSize = 40.sp, fontWeight = FontWeight.Bold)
                    else Text("🍳", fontSize = 44.sp)
                }
            }
            Spacer(Modifier.height(28.dp))
            Text(
                when (phase) { 1 -> "Order confirmed!"; 2 -> "The shop could not take it"; else -> "Waiting for the shop…" },
                color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                when (phase) {
                    1 -> "Being prepared now. We will keep the status in My orders."
                    2 -> "Nothing was charged. You can order again or call the shop."
                    else -> "Your order is sent. This usually takes a minute, keep this open."
                },
                color = Color(0xFFB4B4BC), textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(18.dp))
            Box(Modifier.clip(CircleShape).background(Color(0xFF2A2A30)).padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text("${vm.trackNo} · ${rs(vm.trackTotal)}", color = Color.White, fontWeight = FontWeight.Bold)
            }
        }
        Dock {
            if (phase == 0) {
                PrimaryButton("See my orders") { vm.finishTracking(true) }
                TextButton({ vm.finishTracking(false) }, Modifier.fillMaxWidth()) { Text("Back to the menu") }
            } else {
                PrimaryButton(if (phase == 1) "Track in My orders" else "Back to the menu") { vm.finishTracking(phase == 1) }
                if (phase == 1) TextButton({ vm.finishTracking(false) }, Modifier.fillMaxWidth()) { Text("Order something else") }
            }
        }
    }
}
