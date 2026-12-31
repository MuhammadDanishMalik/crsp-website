package pk.crsp.app.ui

import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.border
import kotlinx.coroutines.launch
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.IntOffset
import kotlin.math.abs
import android.content.Intent
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.clickable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.input.pointer.pointerInput
import kotlin.math.roundToInt
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import pk.crsp.app.AppViewModel
import pk.crsp.app.Screen
import pk.crsp.app.Tab
import pk.crsp.app.data.*

private object Basket
private object Explore

@Composable
fun MainScreen(vm: AppViewModel) {
    var picked by remember { mutableStateOf<Item?>(null) }
    var exploring by remember { mutableStateOf(false) }
    var category by rememberSaveable { mutableStateOf("") } // "" = everything
    val grid = rememberLazyGridState()
    val drag = remember { DragCart() }
    var overlayAt by remember { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    LaunchedEffect(vm.placed) { if (vm.placed != null) haptics.success() }
    // the basket is not a sheet: the bucket itself swells, then opens out into the basket card while the page behind blurs
    val basketOpen = vm.screen == Screen.Cart
    val veil = remember { androidx.compose.animation.core.Animatable(0f) }
    val swell = remember { androidx.compose.animation.core.Animatable(0f) }
    val expand = remember { androidx.compose.animation.core.Animatable(0f) }
    var basketShown by remember { mutableStateOf(false) }
    LaunchedEffect(basketOpen) {
        if (basketOpen) {
            basketShown = true
            haptics.tap()
            launch { veil.animateTo(1f, androidx.compose.animation.core.tween(260, easing = androidx.compose.animation.core.FastOutSlowInEasing)) }
            launch { swell.animateTo(1f, androidx.compose.animation.core.tween(160)) }
            expand.animateTo(1f, androidx.compose.animation.core.spring(dampingRatio = 0.88f, stiffness = 240f))
        } else if (basketShown) {
            launch { veil.animateTo(0f, androidx.compose.animation.core.tween(240, easing = androidx.compose.animation.core.FastOutSlowInEasing)) }
            expand.animateTo(0f, androidx.compose.animation.core.spring(dampingRatio = 1f, stiffness = 380f))
            swell.snapTo(0f)
            basketShown = false
        }
    }
    androidx.activity.compose.BackHandler(basketOpen) { vm.go(Screen.Main) }
    Box(Modifier.fillMaxSize()) {
    Box(Modifier.fillMaxSize().graphicsLayer {
        val r = if (expand.value > 0.06f) 12.dp.toPx() else 0f // one fixed radius: the blurred page is drawn once and cached, not re-blurred every frame
        renderEffect = if (r > 0.5f && android.os.Build.VERSION.SDK_INT >= 31) androidx.compose.ui.graphics.BlurEffect(r, r, androidx.compose.ui.graphics.TileMode.Clamp) else null
    }) {
    SheetHost<Any>(
        item = picked ?: if (exploring) Explore else null,
        onDismiss = { if (picked != null) picked = null else exploring = false },
        behind = {
            Surface(Modifier.fillMaxSize()) {
                Box(Modifier.statusBarsPadding()) {
                    when (vm.tab) {
                        Tab.Home -> Home(vm, category, { category = it }, grid, drag, { exploring = true }) { picked = it }
                        Tab.Orders -> Orders(vm)
                        Tab.Account -> Account(vm)
                    }
                    // a soft fade so dishes do not clash with the floating bars
                    Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(if (vm.tab == Tab.Home) 260.dp else 150.dp).background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.Transparent, Color(0xFFF7F7F8)))))
                    // the dish travels BEHIND the bucket and bars, so it tucks in and only its edge peeks out
                    Box(Modifier.fillMaxSize().onGloballyPositioned { overlayAt = it.positionInWindow() }) { DragGhost(drag, overlayAt) }
                    Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
                        // the basket bucket floats right above the bottom bar on the menu; drop a dish on it to add
                        if (vm.tab == Tab.Home) Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp).offset(y = 26.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                            GlassButton("Back to top", onClick = { scope.launch { grid.animateScrollToItem(0) } }) { Icon(Isx.Search.linear, "Back to top and search", tint = Ink) }
                            Box(Modifier.weight(1f), Alignment.Center) {
                                val menu = vm.menu
                                val total = vm.cart.sumOf { line -> menu?.items?.find { it.id == line.itemId }?.let { it.unitPrice(line.optionIds) * line.quantity } ?: 0L }
                                Bucket(vm.cart.sumOf { it.quantity }, total, drag) { vm.go(Screen.Cart) }
                            }
                            GlassButton("All categories", onClick = { exploring = true }) { Icon(Isx.Menu.linear, "All categories", tint = Ink) }
                        }
                        FloatingNav(vm, Modifier.fillMaxWidth())
                    }
                }
            }
        },
    ) { what ->
        when (what) {
            is Item -> DishSheet(what) { vm.add(it); picked = null }
            Basket -> Unit
            else -> vm.menu?.let { menu ->
                ExploreSheet(menu) {
                    category = it
                    exploring = false
                    scope.launch { grid.animateScrollToItem(0) }
                }
            }
        }
    }
    }
    if (basketShown) {
        val menu = vm.menu
        val total = vm.cart.sumOf { line -> menu?.items?.find { it.id == line.itemId }?.let { it.unitPrice(line.optionIds) * line.quantity } ?: 0L }
        BasketPanel(drag.bucket, veil, swell, expand, vm.cart.sumOf { it.quantity }, total, onClose = { vm.go(Screen.Main) }) { header -> CartSheet(vm, header) { vm.go(Screen.Main) } }
    }
    }
}

/** Light frosted bar, full width, arched and fully rounded; a grey pill slides under the current place. */
/**
 * The basket card. It starts exactly on the bucket (same rectangle, pill-shaped), swells, then grows out to nearly the whole
 * screen while its corners relax, and only then fades the dishes in. Every number comes from the three animatables, read in layout / draw.
 */
@Composable
private fun BasketPanel(
    from: Rect?,
    veil: androidx.compose.animation.core.Animatable<Float, *>,
    swell: androidx.compose.animation.core.Animatable<Float, *>,
    expand: androidx.compose.animation.core.Animatable<Float, *>,
    count: Int,
    total: Long,
    onClose: () -> Unit,
    content: @Composable (Modifier) -> Unit,
) {
    // pulling the card's header down drags the whole card with the finger (it shrinks a little and the page behind comes back); let go far enough and it closes
    val pull = remember { androidx.compose.animation.core.Animatable(0f) }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    var pastLine by remember { mutableStateOf(false) }
    var screenH by remember { mutableFloatStateOf(1f) }
    val pullModifier = Modifier.draggable(
        androidx.compose.foundation.gestures.rememberDraggableState { d ->
            scope.launch { pull.snapTo((pull.value + d).coerceAtLeast(0f)) }
            val over = pull.value > screenH * 0.12f
            if (over != pastLine) { pastLine = over; haptics.tick() }
        },
        androidx.compose.foundation.gestures.Orientation.Vertical,
        onDragStopped = { v ->
            if (pull.value > screenH * 0.12f || v > 1600f) { launch { pull.animateTo(0f, androidx.compose.animation.core.tween(320)) }; onClose() }
            else pull.animateTo(0f, jelly())
            pastLine = false
        },
    )
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize().graphicsLayer { alpha = veil.value * (1f - (pull.value / (screenH * 0.5f)).coerceIn(0f, 1f)) }.background(Color.Black.copy(alpha = 0.28f))
                .clickable(interactionSource = null, indication = null) { onClose() },
        )
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val d = androidx.compose.ui.platform.LocalDensity.current
            val w = constraints.maxWidth.toFloat()
            val h = constraints.maxHeight.toFloat()
            SideEffect { screenH = h }
            val m = with(d) { 8.dp.toPx() }
            val top = WindowInsets.statusBars.getTop(d) + m
            val end = Rect(m, top, w - m, h - m)
            val start = from ?: Rect(w / 2 - with(d) { 100.dp.toPx() }, h - with(d) { 170.dp.toPx() }, w / 2 + with(d) { 100.dp.toPx() }, h - with(d) { 114.dp.toPx() })
            val endW = with(d) { end.width.toDp() }
            val endH = with(d) { end.height.toDp() }
            Box(
                Modifier
                    .layout { measurable, _ ->
                        val p = expand.value
                        val grow = 1f + 0.08f * kotlin.math.sin(Math.PI * swell.value).toFloat() * (1f - p)
                        val cx = (start.left + start.right) / 2; val cy = (start.top + start.bottom) / 2
                        val sl = cx - start.width * grow / 2; val sr = cx + start.width * grow / 2
                        val st = cy - start.height * grow / 2; val sb = cy + start.height * grow / 2
                        val l = sl + (end.left - sl) * p; val t = st + (end.top - st) * p
                        val r = sr + (end.right - sr) * p; val b = sb + (end.bottom - sb) * p
                        val pl = measurable.measure(androidx.compose.ui.unit.Constraints.fixed((r - l).roundToInt().coerceAtLeast(1), (b - t).roundToInt().coerceAtLeast(1)))
                        layout(constraints.maxWidth, constraints.maxHeight) { pl.place(l.roundToInt(), t.roundToInt()) }
                    }
                    .graphicsLayer {
                        val p = expand.value
                        translationY = pull.value
                        val sc = 1f - 0.05f * (pull.value / screenH).coerceIn(0f, 1f)
                        scaleX = sc; scaleY = sc
                        val corner = (start.height / 2f) + (with(d) { 28.dp.toPx() } - start.height / 2f) * p
                        shape = RoundedCornerShape(corner.coerceAtLeast(0f).let { with(d) { it.toDp() } })
                        clip = true
                    }
                    .background(Ink)
                    .pointerInput(Unit) {}, // touches stay on the card
            ) {
                // the bucket's own face, fading out as the card opens
                Row(
                    Modifier.fillMaxWidth().height(with(d) { start.height.toDp() }).graphicsLayer { alpha = (1f - expand.value * 6f).coerceIn(0f, 1f) },
                    horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Isx.Cart.linear, null, Modifier.size(18.dp), tint = Color.White)
                    Text("$count", Modifier.padding(horizontal = 10.dp), color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 14.sp)
                    Box(Modifier.clip(CircleShape).background(Color(0xFFF1F1F3)).padding(horizontal = 14.dp, vertical = 8.dp)) { Text(rs(total), color = Ink, fontWeight = FontWeight.ExtraBold, fontSize = 14.sp) }
                }
                Box(
                    Modifier.wrapContentSize(Alignment.TopCenter, unbounded = true).requiredSize(endW, endH)
                        .graphicsLayer {
                            val a = ((expand.value - 0.35f) / 0.4f).coerceIn(0f, 1f)
                            alpha = a
                            translationY = 28.dp.toPx() * (1f - a)
                        },
                ) { content(pullModifier) }
            }
        }
    }
}

/**
 * Small icon animations for the tab bar (in the spirit of animated icon sets, but plain Compose, no library):
 * the icon hops up and swells a little when its tab is chosen, and wiggles once when `wiggleKey` goes up (a new item in the basket).
 * Everything runs in graphicsLayer, so nothing recomposes while it plays.
 */
@Composable
private fun Modifier.iconPlay(on: Boolean, wiggleKey: Int = 0): Modifier {
    val hop = remember { androidx.compose.animation.core.Animatable(1f) }
    val wig = remember { androidx.compose.animation.core.Animatable(1f) }
    var seen by remember { mutableIntStateOf(wiggleKey) }
    LaunchedEffect(on) { if (on) { hop.snapTo(0f); hop.animateTo(1f, androidx.compose.animation.core.tween(340)) } }
    LaunchedEffect(wiggleKey) {
        if (wiggleKey > seen) { wig.snapTo(0f); wig.animateTo(1f, androidx.compose.animation.core.tween(460)) }
        seen = wiggleKey
    }
    return graphicsLayer {
        val h = kotlin.math.sin(Math.PI * hop.value).toFloat()
        translationY = -7f * density * h
        val sc = 1f + 0.10f * h
        scaleX = sc; scaleY = sc
        rotationZ = 9f * kotlin.math.sin(2.0 * Math.PI * wig.value).toFloat() * (1f - wig.value)
    }
}

/**
 * The bar's outline: the middle top edge is `r` lower than the sides, and the sides climb up in concave quarter circles,
 * so the screen above looks like a rounded card sitting inside a black frame (like the phone's own bezel).
 */
private class RaisedSides(private val r: androidx.compose.ui.unit.Dp) : androidx.compose.ui.graphics.Shape {
    override fun createOutline(size: androidx.compose.ui.geometry.Size, layoutDirection: androidx.compose.ui.unit.LayoutDirection, density: androidx.compose.ui.unit.Density): androidx.compose.ui.graphics.Outline {
        val rr = with(density) { r.toPx() }.coerceAtMost(size.height / 2f)
        val w = size.width
        val path = androidx.compose.ui.graphics.Path().apply {
            moveTo(0f, 0f)
            lineTo(0f, size.height)
            lineTo(w, size.height)
            lineTo(w, 0f)
            // right: from the top of the side edge, curve in and down to the flat top
            arcTo(androidx.compose.ui.geometry.Rect(w - 2 * rr, -rr, w, rr), 0f, 90f, false)
            lineTo(rr, rr)
            arcTo(androidx.compose.ui.geometry.Rect(0f, -rr, 2 * rr, rr), 90f, 90f, false)
            close()
        }
        return androidx.compose.ui.graphics.Outline.Generic(path)
    }
}

/** A black tab bar docked to the bottom edge, top corners rounded, icon over a small label; the current tab is white, the rest grey. */
@Composable
private fun FloatingNav(vm: AppViewModel, modifier: Modifier) {
    val count = vm.cart.sumOf { it.quantity }
    val corner = 28.dp
    Row(
        modifier.background(Color(0xFF050506), RaisedSides(corner))
            .navigationBarsPadding().padding(start = 8.dp, end = 8.dp, top = corner + 14.dp, bottom = 6.dp),
    ) {
        @Composable
        fun RowScope.item(icon: IsxIcon, label: String, on: Boolean, badge: Int = 0, click: () -> Unit) =
            Column(Modifier.weight(1f).bouncy(onClick = click).padding(vertical = 2.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Box {
                    Icon(if (on) icon.bold else icon.linear, label, Modifier.size(26.dp).iconPlay(on, badge), tint = if (on) Color.White else Color(0xFF6B6B72))
                }
                Text(label, color = if (on) Color.White else Color(0xFF6B6B72), fontSize = 11.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1)
            }
        item(Isx.Home, "Home", vm.tab == Tab.Home) { vm.open(Tab.Home) }
        item(Isx.Orders, "Orders", vm.tab == Tab.Orders) { vm.open(Tab.Orders) }
        item(Isx.Cart, "Basket", false, count) { vm.go(Screen.Cart) }
        val on = vm.tab == Tab.Account
        val letter = vm.user?.name?.trim()?.firstOrNull()?.uppercase()
        Column(Modifier.weight(1f).bouncy(onClick = { vm.open(Tab.Account) }).padding(vertical = 2.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
            // a round avatar: the customer's initial when signed in (a photo can replace it later), a plain person otherwise
            Box(
                Modifier.size(26.dp).iconPlay(on).clip(CircleShape)
                    .background(if (letter != null) Gold else Color(0xFF2A2A30))
                    .border(if (on) 2.dp else 0.dp, Color.White, CircleShape),
                Alignment.Center,
            ) {
                if (letter != null) Text(letter, color = Ink, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp)
                else Icon((if (on) Isx.Person.bold else Isx.Person.linear), "Account", Modifier.size(18.dp), tint = if (on) Color.White else Color(0xFF8A8A92))
            }
            Text("Account", color = if (on) Color.White else Color(0xFF6B6B72), fontSize = 11.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1)
        }
    }
}

internal fun statusOf(o: Order) = when {
    o.state == "rejected" || o.status == "voided" -> "Not accepted"
    o.status == "refunded" -> "Refunded"
    o.state == "new" -> "Waiting for the shop"
    o.status == "ready" -> "Ready"
    o.status == "served" || o.status == "completed" -> "Completed"
    else -> "Accepted, being prepared"
}

private val orderTime = DateTimeFormatter.ofPattern("d MMM, h:mm a")

@Composable
private fun Orders(vm: AppViewModel) {
    val orders = vm.orders
    when {
        !vm.signedIn -> Message("Your orders", "Sign in to order and to see your orders here.", "Sign in") { vm.go(Screen.SignIn) }
        vm.ordersError != null -> Message("Orders not loaded", vm.ordersError!!, "Try again") { vm.loadOrders() }
        orders == null -> Loading()
        orders.isEmpty() -> Message("No orders yet", "Your orders from this account will show here.", "See the menu") { vm.open(Tab.Home) }
        else -> LazyColumn(contentPadding = PaddingValues(16.dp, 16.dp, 16.dp, 140.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text("My orders", fontSize = 28.sp, fontWeight = FontWeight.ExtraBold) }
            vm.placed?.let { item { Text("✓ $it. The shop will confirm it.", color = Red, fontWeight = FontWeight.Bold) } }
            item { OutlinedButton({ vm.loadOrders() }, Modifier.fillMaxWidth()) { Text("Refresh status") } }
            items(orders, key = { it.id }) { o ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row {
                            Text(o.orderNo, Modifier.weight(1f), fontWeight = FontWeight.Bold)
                            Text(rs(o.total), fontWeight = FontWeight.ExtraBold)
                        }
                        Text(statusOf(o), color = Red, fontWeight = FontWeight.Bold)
                        Text(o.items, style = MaterialTheme.typography.bodySmall)
                        Text(
                            "${vm.serviceLabel(o)} · ${Instant.parse(o.createdAt).atZone(ZoneId.systemDefault()).format(orderTime)}",
                            color = Muted, style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileRow(icon: ImageVector, label: String, value: String? = null, onClick: (() -> Unit)? = null) {
    val content: @Composable () -> Unit = {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(Page), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp)) }
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text(label)
                if (value != null) Text(value, color = Muted, fontSize = 13.sp)
            }
            if (onClick != null) Icon(Isx.Next.linear, null)
        }
    }
    val shape = RoundedCornerShape(14.dp)
    if (onClick == null) Surface(Modifier.fillMaxWidth(), shape = shape, color = Color.White, shadowElevation = 1.dp, content = content)
    else Surface(Modifier.fillMaxWidth().bouncy(onClick = onClick), shape = shape, color = Color.White, shadowElevation = 1.dp, content = content)
}

@Composable
private fun Account(vm: AppViewModel) {
    if (!vm.signedIn) {
        Message("Your account", "Sign in or create an account to order.", "Sign in") { vm.go(Screen.SignIn) }
        return
    }
    val user = vm.user ?: return Loading()
    val context = LocalContext.current
    LazyColumn(contentPadding = PaddingValues(16.dp, 24.dp, 16.dp, 140.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(96.dp).clip(CircleShape).background(Color(0xFFFFE1E3)), Alignment.Center) {
                    Text(user.name.split(' ').filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }, color = Red, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)
                }
                Text(user.name, Modifier.padding(top = 12.dp), fontSize = 22.sp, fontWeight = FontWeight.Bold)
                Text("${user.email}  ✓", color = Muted)
            }
        }
        item { ProfileRow(Isx.Person.linear, "Personal information", "${user.phone} · 🎂 " + LocalDate.parse(user.birthday).format(DateTimeFormatter.ofPattern("d MMMM"))) }
        item { ProfileRow(Isx.Orders.linear, "My orders") { vm.open(Tab.Orders) } }
        item { ProfileRow(Isx.Star.linear, "Loyalty points", vm.points?.toString() ?: "Shown after your first paid order") }
        vm.menu?.shop?.let { shop ->
            item {
                ProfileRow(Isx.Phone.linear, "Call the shop", shop.phone) {
                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + shop.phone.filter(Char::isDigit))))
                }
            }
        }
        item { ProfileRow(Isx.SignOut.linear, "Sign out") { vm.signOut() } }
    }
}

/** Every category at a glance. */
@Composable
private fun ExploreSheet(menu: Menu, choose: (String) -> Unit) {
    val entries = remember(menu) { listOf(DialEntry("", "All", "emoji:🍽️")) + categoryEntries(menu) }
    LazyVerticalGrid(
        GridCells.Fixed(3), Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) { Text("All categories", fontSize = 28.sp, fontWeight = FontWeight.ExtraBold) }
        items(entries, key = { it.id }) { entry ->
            Column(
                Modifier.bouncy { choose(entry.id) }.clip(RoundedCornerShape(14.dp)).background(Page).padding(vertical = 14.dp, horizontal = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                FoodImage(entry.image, Modifier.size(72.dp).clip(CircleShape))
                Text(entry.name, Modifier.padding(top = 8.dp), fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val count = if (entry.id.isEmpty()) menu.items.size else menu.items.count { it.categoryId == entry.id }
                Text("$count items", fontSize = 11.sp, color = Muted)
            }
        }
    }
}
