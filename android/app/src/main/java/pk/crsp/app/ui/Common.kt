package pk.crsp.app.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import pk.crsp.app.data.Api

@Composable
fun PrimaryButton(text: String, modifier: Modifier = Modifier, busy: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val haptics = rememberHaptics()
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.94f else 1f, jelly(), label = "button")
    Button({ haptics.tap(); onClick() }, modifier.fillMaxWidth().height(52.dp).graphicsLayer { scaleX = scale; scaleY = scale }, enabled = enabled && !busy, interactionSource = source) {
        if (busy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
        else Text(text, fontSize = 16.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun ErrorText(message: String?) {
    if (message != null) Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TopBar(title: String, onBack: () -> Unit) = TopAppBar(
    title = { Text(title, fontWeight = FontWeight.Bold) },
    navigationIcon = { IconButton(onBack) { Icon(Isx.Back.linear, "Back") } },
)

@Composable
fun Message(title: String, text: String, action: String? = null, onAction: () -> Unit = {}) =
    Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(text, color = Muted, textAlign = TextAlign.Center)
        if (action != null) {
            Spacer(Modifier.height(16.dp))
            PrimaryButton(action, onClick = onAction)
        }
    }

@Composable
fun Loading() = Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }

/** A photo from the website, or the menu's emoji when there is no photo yet. */
@Composable
fun FoodImage(image: String, modifier: Modifier = Modifier) {
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(Color(0xFFFFF0D6)), Alignment.Center) {
        if (image.startsWith("emoji:")) Text(image.removePrefix("emoji:"), fontSize = 36.sp)
        else if (image.isNotEmpty()) {
            // drink pictures are cut-outs: show them whole (deal cards look better filled)
            val whole = image.startsWith("/drinks/")
            AsyncImage(Api.absolute(image), null, Modifier.fillMaxSize().padding(if (whole) 6.dp else 0.dp), contentScale = if (whole) ContentScale.Fit else ContentScale.Crop)
        }
        else Text("🍽️", fontSize = 36.sp)
    }
}
