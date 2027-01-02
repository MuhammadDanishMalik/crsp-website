package pk.crsp.app.ui

import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.PagerSnapDistance
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import java.time.Month
import java.time.Year
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.launch

private val ROW = 68.dp
private val ARC = 280.dp
private const val STEP = 0.25f // radians between two numbers

/** A drum of values on an arc: the one at the arrow is sharp, the others tilt and blur away. */
@Composable
private fun ArcWheel(labels: List<String>, selected: Int, loop: Boolean, modifier: Modifier, onSelect: (Int) -> Unit) {
    val n = labels.size
    val loops = if (loop) 400 else 1
    val pager = rememberPagerState(initialPage = n * (loops / 2) + selected) { n * loops }
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val select by rememberUpdatedState(onSelect)

    WheelTicks(perPage = 2, active = { pager.isScrollInProgress }) { pager.currentPage + pager.currentPageOffsetFraction }
    LaunchedEffect(pager) {
        var last = pager.currentPage
        snapshotFlow { pager.currentPage }.collect { page ->
            if (page != last) {
                haptics.tick()
                last = page
                select(page % n)
            }
        }
    }

    BoxWithConstraints(modifier.clipToBounds()) {
        VerticalPager(
            pager,
            pageSize = PageSize.Fixed(ROW),
            contentPadding = PaddingValues(vertical = ((maxHeight - ROW) / 2).coerceAtLeast(0.dp)),
            flingBehavior = wheelFling(pager, 14),
            beyondViewportPageCount = 4,
            modifier = Modifier.fillMaxSize(),
        ) { page ->
            Box(
                Modifier.fillMaxSize().graphicsLayer {
                    val d = page - pager.currentPage - pager.currentPageOffsetFraction
                    val a = d * STEP
                    val r = ARC.toPx()
                    translationX = -r * (1 - cos(a))
                    translationY = r * sin(a) - d * ROW.toPx()
                    rotationZ = a * 180f / PI.toFloat()
                    transformOrigin = TransformOrigin(0.3f, 0.5f)
                    val far = abs(d)
                    val s = 1.15f - far.coerceAtMost(3f) * 0.09f
                    scaleX = s
                    scaleY = s
                    alpha = (1f - far * 0.2f).coerceAtLeast(0f)
                    renderEffect = if (Build.VERSION.SDK_INT >= 31 && far > 0.4f) {
                        RenderEffect.createBlurEffect(far * 2.2f, far * 2.2f, Shader.TileMode.DECAL).asComposeRenderEffect()
                    } else null
                }.bouncy { scope.launch { pager.animateScrollToPage(page, animationSpec = jelly()) } },
                Alignment.CenterStart,
            ) {
                Text(labels[page % n], Modifier.padding(start = 96.dp), fontSize = 40.sp, fontWeight = FontWeight.ExtraBold, color = Ink, maxLines = 1, softWrap = false)
            }
        }
        Text("➔", Modifier.align(Alignment.CenterStart).padding(start = 44.dp), color = Red, fontSize = 30.sp, fontWeight = FontWeight.Black)
    }
}

private val SEASON = listOf("❄️", "💘", "🌸", "🌷", "☀️", "🥭", "🌧️", "⛱️", "🍂", "🎃", "🍁", "🎄")
private fun monthName(m: Int) = Month.of(m).getDisplayName(TextStyle.SHORT, Locale.ENGLISH)

/** Birthday in three spins: day, month, year. [onDone] receives yyyy-mm-dd. */
@Composable
fun BirthdayStep(name: String, busy: Boolean, error: String?, onBack: () -> Unit, onDone: (String) -> Unit) {
    var part by rememberSaveable { mutableIntStateOf(0) }
    var day by rememberSaveable { mutableIntStateOf(15) }
    var month by rememberSaveable { mutableIntStateOf(6) }
    var year by rememberSaveable { mutableIntStateOf(2000) }
    val haptics = rememberHaptics()
    val years = remember { (1920..LocalDate.now().year - 5).toList() }
    val days = Month.of(month).length(Year.isLeap(year.toLong()))
    val safeDay = day.coerceAtMost(days) // 31 February does not exist
    val back = { if (part > 0) part-- else onBack() }
    BackHandler { back() }

    Scaffold(topBar = { TopBar("Your birthday") { back() } }) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            Text(
                listOf("Hi ${name.substringBefore(' ')}! Which day?", "Nice. Which month?", "Last one: which year?")[part],
                Modifier.padding(horizontal = 24.dp), fontSize = 28.sp, fontWeight = FontWeight.ExtraBold,
            )
            Text("So we can treat you on your day.", Modifier.padding(horizontal = 24.dp, vertical = 4.dp), color = Muted)
            Row(Modifier.padding(horizontal = 24.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("$safeDay", monthName(month), "$year").forEachIndexed { i, value ->
                    val on = i == part
                    Text(
                        value,
                        Modifier.popOn(value).bouncy { part = i }.clip(CircleShape).background(if (on) Ink else Color.White).padding(horizontal = 20.dp, vertical = 10.dp),
                        color = if (on) Color.White else Muted, fontWeight = FontWeight.Bold,
                    )
                }
            }
            Row(Modifier.weight(1f).fillMaxWidth()) {
                key(part) {
                    val wheel = Modifier.weight(1.4f).fillMaxHeight()
                    when (part) {
                        0 -> ArcWheel((1..days).map { "$it" }, safeDay - 1, true, wheel) { day = it + 1 }
                        1 -> ArcWheel((1..12).map(::monthName), month - 1, true, wheel) { month = it + 1 }
                        else -> ArcWheel(years.map { "$it" }, years.indexOf(year), false, wheel) { year = years[it] }
                    }
                }
                Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.Center, Alignment.CenterHorizontally) {
                    val emoji = when (part) { 0 -> "🎂"; 1 -> SEASON[month - 1]; else -> "🥳" }
                    Text(emoji, Modifier.popOn(listOf(part, safeDay, month, year)), fontSize = 72.sp)
                    if (part == 2) Text("Turning ${LocalDate.now().year - year + 1} next year", Modifier.padding(8.dp), color = Muted, textAlign = TextAlign.Center)
                }
            }
            Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                ErrorText(error)
                PrimaryButton(if (part < 2) "Next" else "That's my birthday 🎉", busy = busy) {
                    if (part < 2) part++
                    else {
                        haptics.success()
                        onDone(LocalDate.of(year, month, safeDay).toString())
                    }
                }
            }
        }
    }
}
