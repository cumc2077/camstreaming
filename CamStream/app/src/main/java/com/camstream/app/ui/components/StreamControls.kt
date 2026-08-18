package com.camstream.app.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.FlipCameraAndroid
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.camstream.app.ui.theme.DarkSurface
import com.camstream.app.ui.theme.StreamGreen
import com.camstream.app.ui.theme.StreamRed
import com.camstream.app.ui.theme.TextPrimary
import com.camstream.app.ui.theme.TextSecondary

/**
 * Bottom control bar with Stream, Record, Switch Camera, and Settings buttons.
 * The Stream button is the primary action with animated color transition.
 */
@Composable
fun StreamControls(
    isStreaming: Boolean,
    isRecording: Boolean,
    recordingDurationMs: Long,
    onToggleStream: () -> Unit,
    onToggleRecord: () -> Unit,
    onSwitchCamera: () -> Unit,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
            .background(DarkSurface.copy(alpha = 0.95f))
            .padding(vertical = 20.dp, horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // Recording duration timer
        if (isRecording) {
            Text(
                text = "● " + formatDuration(recordingDurationMs),
                style = MaterialTheme.typography.titleMedium,
                color = StreamRed,
                modifier = Modifier.padding(bottom = 12.dp)
            )
        }

        // Controls row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Settings
            ControlButton(
                icon = Icons.Filled.Settings,
                label = "Cài đặt",
                onClick = onOpenSettings,
                tint = TextSecondary,
            )

            // Record
            ControlButton(
                icon = if (isRecording) Icons.Filled.Stop else Icons.Filled.FiberManualRecord,
                label = if (isRecording) "Dừng ghi" else "Ghi hình",
                onClick = onToggleRecord,
                tint = if (isRecording) StreamRed else TextPrimary,
            )

            // Stream (main button)
            StreamButton(
                isStreaming = isStreaming,
                onClick = onToggleStream,
            )

            // Switch camera
            ControlButton(
                icon = Icons.Filled.FlipCameraAndroid,
                label = "Đổi cam",
                onClick = onSwitchCamera,
                tint = TextSecondary,
            )

            // Spacer for visual balance
            Spacer(modifier = Modifier.size(48.dp))
        }
    }
}

@Composable
private fun StreamButton(
    isStreaming: Boolean,
    onClick: () -> Unit,
) {
    val backgroundColor by animateColorAsState(
        targetValue = if (isStreaming) StreamRed else StreamGreen,
        animationSpec = tween(300),
        label = "streamBtnColor"
    )

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            modifier = Modifier
                .size(72.dp)
                .clip(CircleShape)
                .background(backgroundColor)
                .clickable(onClick = onClick),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = if (isStreaming) Icons.Filled.Stop else Icons.Filled.PlayArrow,
                contentDescription = if (isStreaming) "Dừng Stream" else "Bắt đầu Stream",
                tint = Color.White,
                modifier = Modifier.size(36.dp),
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = if (isStreaming) "Dừng" else "Stream",
            style = MaterialTheme.typography.labelSmall,
            color = backgroundColor,
        )
    }
}

@Composable
private fun ControlButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    tint: Color,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        IconButton(
            onClick = onClick,
            modifier = Modifier.size(48.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = tint,
                modifier = Modifier.size(28.dp),
            )
        }
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = TextSecondary,
        )
    }
}

private fun formatDuration(ms: Long): String {
    val totalSeconds = ms / 1000
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
        "%02d:%02d:%02d".format(hours, minutes, seconds)
    } else {
        "%02d:%02d".format(minutes, seconds)
    }
}
