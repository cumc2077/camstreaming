package com.camstream.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.camstream.app.ui.theme.AccentBlue
import com.camstream.app.ui.theme.AccentPurple
import com.camstream.app.ui.theme.DarkBackground
import com.camstream.app.ui.theme.DarkCard
import com.camstream.app.ui.theme.DarkSurface
import com.camstream.app.ui.theme.TextPrimary
import com.camstream.app.ui.theme.TextSecondary

/**
 * Bottom sheet overlay for stream settings:
 * - Server URL
 * - H.264 bitrate slider (500-8000 Kbps)
 * - Target FPS slider (1-30)
 */
@Composable
fun SettingsSheet(
    serverUrl: String,
    bitrateKbps: Int,
    targetFps: Int,
    onServerUrlChange: (String) -> Unit,
    onBitrateChange: (Int) -> Unit,
    onFpsChange: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxSize()) {
        // Scrim backdrop
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(DarkBackground.copy(alpha = 0.6f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss,
                )
        )

        // Sheet content
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                .background(DarkSurface)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {}, // Prevent click-through
                )
                .padding(24.dp),
        ) {
            // ── Header ──
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "⚙️ Cài đặt Stream",
                    style = MaterialTheme.typography.titleLarge,
                    color = TextPrimary,
                )
                IconButton(onClick = onDismiss) {
                    Icon(
                        Icons.Filled.Close,
                        contentDescription = "Đóng",
                        tint = TextSecondary,
                    )
                }
            }

            Spacer(modifier = Modifier.height(24.dp))

            // ── Server URL ──
            Text(
                text = "Server URL",
                style = MaterialTheme.typography.titleMedium,
                color = TextPrimary,
            )
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedTextField(
                value = serverUrl,
                onValueChange = onServerUrlChange,
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("ws://192.168.1.100:3000") },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = AccentBlue,
                    unfocusedBorderColor = DarkCard,
                    focusedTextColor = TextPrimary,
                    unfocusedTextColor = TextPrimary,
                    cursorColor = AccentBlue,
                    focusedPlaceholderColor = TextSecondary,
                    unfocusedPlaceholderColor = TextSecondary,
                ),
            )

            Spacer(modifier = Modifier.height(24.dp))

            // ── H.264 Bitrate ──
            Text(
                text = "Bitrate H.264: ${bitrateKbps} Kbps",
                style = MaterialTheme.typography.titleMedium,
                color = TextPrimary,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Slider(
                value = bitrateKbps.toFloat(),
                onValueChange = { onBitrateChange(it.toInt()) },
                valueRange = 500f..8000f,
                steps = 14,
                colors = SliderDefaults.colors(
                    thumbColor = AccentBlue,
                    activeTrackColor = AccentBlue,
                    inactiveTrackColor = DarkCard,
                ),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("500 Kbps (tiết kiệm)", style = MaterialTheme.typography.labelSmall, color = TextSecondary)
                Text("8000 Kbps (sắc nét)", style = MaterialTheme.typography.labelSmall, color = TextSecondary)
            }

            Spacer(modifier = Modifier.height(24.dp))

            // ── Target FPS ──
            Text(
                text = "FPS mục tiêu: $targetFps",
                style = MaterialTheme.typography.titleMedium,
                color = TextPrimary,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Slider(
                value = targetFps.toFloat(),
                onValueChange = { onFpsChange(it.toInt()) },
                valueRange = 1f..30f,
                steps = 28,
                colors = SliderDefaults.colors(
                    thumbColor = AccentPurple,
                    activeTrackColor = AccentPurple,
                    inactiveTrackColor = DarkCard,
                ),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("1 FPS", style = MaterialTheme.typography.labelSmall, color = TextSecondary)
                Text("30 FPS", style = MaterialTheme.typography.labelSmall, color = TextSecondary)
            }

            Spacer(modifier = Modifier.height(24.dp))

            // ── Info ──
            Text(
                text = "📹 Codec: H.264 | Độ phân giải: 1920×1080 (Full HD)\n💡 Bitrate thấp + FPS thấp = tiết kiệm bandwidth\n📶 Khuyến nghị: 2000-4000 Kbps, FPS 15-30",
                style = MaterialTheme.typography.bodySmall,
                color = TextSecondary,
            )

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}
