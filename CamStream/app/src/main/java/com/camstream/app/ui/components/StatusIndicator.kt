package com.camstream.app.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.camstream.app.network.ConnectionState
import com.camstream.app.ui.theme.DarkCard
import com.camstream.app.ui.theme.StreamGreen
import com.camstream.app.ui.theme.StreamRed
import com.camstream.app.ui.theme.TextSecondary
import com.camstream.app.ui.theme.WarningYellow

/**
 * Floating status badge showing connection state, LIVE indicator, and FPS counter.
 * Pulsates green when actively streaming.
 */
@Composable
fun StatusIndicator(
    connectionState: ConnectionState,
    isStreaming: Boolean,
    currentFps: Float,
    modifier: Modifier = Modifier,
) {
    val dotColor by animateColorAsState(
        targetValue = when {
            isStreaming && connectionState == ConnectionState.CONNECTED -> StreamGreen
            connectionState == ConnectionState.CONNECTING ||
                connectionState == ConnectionState.RECONNECTING -> WarningYellow
            else -> StreamRed
        },
        animationSpec = tween(300),
        label = "statusDotColor"
    )

    // Pulsating animation when streaming
    val infiniteTransition = rememberInfiniteTransition(label = "pulse")
    val pulseAlpha by infiniteTransition.animateFloat(
        initialValue = 1f,
        targetValue = if (isStreaming && connectionState == ConnectionState.CONNECTED) 0.3f else 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(800, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulseAlpha"
    )

    Row(
        modifier = modifier
            .clip(RoundedCornerShape(20.dp))
            .background(DarkCard.copy(alpha = 0.85f))
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Pulsating status dot
        Box(
            modifier = Modifier
                .size(10.dp)
                .clip(CircleShape)
                .background(dotColor.copy(alpha = pulseAlpha))
        )

        // Status text
        Text(
            text = when {
                isStreaming && connectionState == ConnectionState.CONNECTED -> "LIVE"
                connectionState == ConnectionState.CONNECTING -> "Connecting..."
                connectionState == ConnectionState.RECONNECTING -> "Reconnecting..."
                else -> "Offline"
            },
            style = MaterialTheme.typography.labelSmall,
            color = dotColor,
        )

        // FPS counter (only when streaming)
        if (isStreaming && currentFps > 0) {
            Text(
                text = "• %.1f FPS".format(currentFps),
                style = MaterialTheme.typography.labelSmall,
                color = TextSecondary,
            )
        }
    }
}
