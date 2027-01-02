package pk.crsp.app.ui

import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pk.crsp.app.AppViewModel
import pk.crsp.app.Screen
import pk.crsp.app.data.*

@Composable
fun RoundButton(onClick: () -> Unit, badge: Int = 0, icon: @Composable () -> Unit) =
    Box {
        Surface(Modifier.size(48.dp).bouncy(onClick = onClick), shape = CircleShape, color = Color.White, shadowElevation = 2.dp) {
            Box(Modifier, Alignment.Center) { icon() }
        }
    }

private fun LazyGridScope.wide(content: @Composable () -> Unit) = item(span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
fun Home(vm: AppViewModel, category: String, onCategory: (String) -> Unit, grid: LazyGridState, drag: DragCart, more: () -> Unit, pick: (Item) -> Unit) {
    val menu = vm.menu
    if (menu == null) {
        vm.menuError?.let { Message("Menu not loaded", it, "Try again") { vm.loadMenu() } } ?: Loading()
        return
    }
    var search by rememberSaveable { mutableStateOf("") }
    // "All" starts in the middle of the wheel
    val dial = remember(menu) { categoryEntries(menu).toMutableList().apply { add(minOf(2, size), DialEntry("", "All", "emoji:🍽️")) } }
    val deals = remember(menu) {
        val ids = menu.categories.filter { it.name.equals("Deals", true) }.map { it.id }.toSet()
        menu.items.filter { it.categoryId in ids }
    }
    val items = remember(menu, category, search) {
        val q = search.trim()
        when {
            q.isNotEmpty() -> menu.items.filter { it.name.contains(q, true) || it.description.contains(q, true) }
            category.isEmpty() -> menu.items.sortedByDescending { it.popular }.take(6) // the rest is behind "More"
            else -> menu.items.filter { it.categoryId == category }
        }
    }
    val inCart = vm.cart.groupBy { it.itemId }.mapValues { (_, lines) -> lines.sumOf { it.quantity } }
    val side = Modifier.padding(horizontal = 8.dp)

    LazyVerticalGrid(GridCells.Adaptive(160.dp), Modifier.fillMaxSize(), state = grid, contentPadding = PaddingValues(8.dp, 8.dp, 8.dp, 210.dp)) {
        wide {
            Row(side.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).shadow(2.dp, CircleShape).background(Color.White), Alignment.Center) { Icon(Isx.Pin.linear, "CRSP shop", tint = Red) }
                Column(Modifier.padding(horizontal = 12.dp).weight(1f)) {
                    Text(if (menu.shop.open) "Open · order now" else "Closed for app orders", color = Muted, fontSize = 12.sp)
                    Text(menu.shop.address.ifBlank { "CRSP" }, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                RoundButton({ vm.go(Screen.Cart) }, badge = vm.cart.sumOf { it.quantity }) { Icon(Isx.Cart.linear, "Basket") }
            }
        }
        wide {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = Ink, fontWeight = FontWeight.ExtraBold)) { append("Hungry? ") }
                    withStyle(SpanStyle(color = Muted)) { append("Order & eat.") }
                },
                side.padding(top = 16.dp), fontSize = 28.sp,
            )
        }
        wide {
            TextField(
                search, { search = it }, side.padding(vertical = 12.dp).fillMaxWidth().shadow(2.dp, CircleShape),
                placeholder = { Text("Search broast, wings, deals…", color = Muted) },
                leadingIcon = { Icon(Isx.Search.linear, null, tint = Muted) },
                singleLine = true, shape = CircleShape,
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.White, unfocusedContainerColor = Color.White,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                ),
            )
        }
        if (search.isBlank()) wide { CategoryDial(dial, category) { onCategory(it) } }
        if (items.isEmpty()) wide { Text("Nothing found.", side.fillMaxWidth().padding(24.dp), color = Muted, textAlign = TextAlign.Center) }
        itemsIndexed(items, key = { _, it -> it.id }) { index, item ->
            DishCard(item, inCart[item.id] ?: 0, Modifier.animateItem().bubbleIn(category, index), drag, open = { pick(item) }) {
                vm.add(item.quickLine())
            }
        }
        if (search.isBlank()) wide {
            OutlinedButton(more, side.padding(top = 8.dp).fillMaxWidth().height(52.dp), shape = RoundedCornerShape(14.dp)) {
                Text("More: explore all categories", fontWeight = FontWeight.Bold, color = Ink)
            }
        }
        if (search.isBlank() && deals.isNotEmpty()) wide { DealsWheel(deals, pick) }
        if (search.isBlank()) items(menu.offers, span = { GridItemSpan(maxLineSpan) }) { offer ->
            Column(side.padding(top = 8.dp).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Ink).padding(16.dp)) {
                Text(offer.title + if (offer.sample) "  ·  Sample" else "", color = Gold, fontWeight = FontWeight.Bold)
                Text(offer.text, color = Color.White, fontSize = 14.sp)
            }
        }
    }
}

/** The dish sits half above its card. */
@Composable
private fun DishCard(item: Item, count: Int, modifier: Modifier, drag: DragCart, open: () -> Unit, add: () -> Unit) {
    val st = remember { DishDrag() }
    val density = androidx.compose.ui.platform.LocalDensity.current
    val scope = rememberCoroutineScope()
    val grow by animateFloatAsState(if (st.pressing || st.dragging) 1.06f else 1f, jelly(), label = "grow")
    val dim by animateFloatAsState(if (st.dragging) 0.3f else 1f, label = "dim")
    // the plate gives a small tilt each time one more is added
    val spin = remember { Animatable(0f) }
    var before by remember { mutableIntStateOf(count) }
    LaunchedEffect(count) {
        val more = count > before
        before = count
        if (more) {
            spin.animateTo(8f, tween(90))
            spin.animateTo(0f, jelly())
        }
    }
    Box(modifier.padding(8.dp).dishDrag(item, drag, st, add).graphicsLayer { scaleX = grow; scaleY = grow; alpha = dim }) {
        Surface(
            Modifier.padding(top = 36.dp).fillMaxWidth()
                .tapOnly(item.available, open),
            shape = RoundedCornerShape(16.dp), color = Color.White,
        ) {
            Column(Modifier.padding(start = 12.dp, end = 8.dp, top = 76.dp, bottom = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.height(22.dp)) {
                    if (item.popular) Text("Popular", Modifier.clip(CircleShape).background(Ink).padding(horizontal = 10.dp, vertical = 2.dp), color = Color.White, fontSize = 11.sp)
                }
                Text(item.name, Modifier.padding(top = 4.dp), fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp, textAlign = TextAlign.Center, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(item.description.ifBlank { " " }, color = Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        buildAnnotatedString {
                            if (!item.available) append("Sold out") else {
                                withStyle(SpanStyle(color = Red, fontSize = 11.sp)) { append("Rs ") }
                                append(rs(item.price).removePrefix("Rs "))
                            }
                        },
                        Modifier.weight(1f), fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1,
                    )
                    Surface(Modifier.popOn(count).size(44.dp).bouncy(item.available) {
                        if (drag.item == null) {
                            drag.flyIn(item, st.win + Offset(st.size.width / 2f, with(density) { 56.dp.toPx() + 8.dp.toPx() }))
                            scope.launch { androidx.compose.runtime.withFrameNanos { }; drag.landed = true; delay(300); add() }
                        } else add()
                    }, shape = CircleShape, color = if (count > 0) Ink else Soft, contentColor = if (count > 0) Color.White else Ink) {
                        Box(Modifier, Alignment.Center) {
                            if (count > 0) Text("$count", fontWeight = FontWeight.Bold) else Icon(Isx.Plus.linear, "Add ${item.name}")
                        }
                    }
                }
            }
        }
        FoodImage(item.image, Modifier.align(Alignment.TopCenter).tapOnly(item.available, open).graphicsLayer { rotationZ = spin.value }.size(112.dp).shadow(8.dp, CircleShape).clip(CircleShape))
    }
}

fun categoryEntries(menu: Menu): List<DialEntry> = menu.categories.map { c ->
    val inside = menu.items.filter { it.categoryId == c.id }
    DialEntry(c.id, c.name, inside.firstOrNull { it.image.startsWith("/") }?.image ?: inside.firstOrNull()?.image.orEmpty())
}

/** The other half of the circle: deals ride a bowl-shaped wheel, the one at the bottom is described below it. */
@Composable
private fun DealsWheel(deals: List<Item>, pick: (Item) -> Unit) {
    var chosen by rememberSaveable { mutableStateOf(deals.first().id) }
    val deal = deals.find { it.id == chosen } ?: deals.first()
    val entries = remember(deals) { deals.map { DialEntry(it.id, it.name, it.image) } }
    Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Deals", fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
        CategoryDial(entries, chosen, flipped = true, slot = 96.dp, bubble = 80.dp) { chosen = it }
        // the whole deal, big: its picture lists everything inside
        Surface(
            Modifier.padding(horizontal = 8.dp).fillMaxWidth().bouncy(deal.available) { pick(deal) },
            shape = RoundedCornerShape(16.dp), color = Color.White, shadowElevation = 3.dp,
        ) {
            Column(Modifier.padding(12.dp)) {
                if (deal.image.startsWith("/")) AsyncImage(Api.absolute(deal.image), deal.name, Modifier.fillMaxWidth().aspectRatio(2f), contentScale = ContentScale.Fit)
                else FoodImage(deal.image, Modifier.fillMaxWidth().aspectRatio(2f))
                Text(deal.name, Modifier.padding(top = 8.dp), fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
                if (deal.description.isNotBlank()) Text(deal.description, color = Muted, fontSize = 13.sp)
                PrimaryButton(if (deal.available) "Get it · ${rs(deal.price)}" else "Sold out", Modifier.padding(top = 12.dp), enabled = deal.available) { pick(deal) }
            }
        }
    }
}
