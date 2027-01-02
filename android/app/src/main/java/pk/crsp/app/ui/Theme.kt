package pk.crsp.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

val Red = Color(0xFFE30E1F)
val Page = Color(0xFFF7F7F8)
val Soft = Color(0xFFEEEEF0)
val Ink = Color(0xFF16161A)
val Gold = Color(0xFFF5B301)
val Muted = Color(0xFF6B6B76)

private val colors = lightColorScheme(
    primary = Red, onPrimary = Color.White, primaryContainer = Color(0xFFFFE1E3), onPrimaryContainer = Ink,
    secondary = Ink, secondaryContainer = Color(0xFFFFE1E3), onSecondaryContainer = Ink,
    background = Page, onBackground = Ink, surface = Page, onSurface = Ink, onSurfaceVariant = Muted,
    surfaceVariant = Soft, surfaceContainerLow = Color.White, surfaceContainer = Color.White,
    surfaceContainerHigh = Color.White, surfaceContainerHighest = Color.White, outlineVariant = Color(0xFFE4E4E8),
)

@Composable
fun CrspTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = colors,
    shapes = Shapes(medium = RoundedCornerShape(12.dp), large = RoundedCornerShape(16.dp)),
    content = content,
)
