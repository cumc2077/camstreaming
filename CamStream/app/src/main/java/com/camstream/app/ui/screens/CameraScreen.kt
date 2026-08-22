package com.camstream.app.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.video.Recorder
import androidx.camera.video.VideoCapture
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import com.camstream.app.ui.components.CameraPreview
import com.camstream.app.ui.components.StatusIndicator
import com.camstream.app.ui.components.StreamControls
import com.camstream.app.ui.theme.DarkBackground
import com.camstream.app.viewmodel.CameraViewModel

/**
 * Main camera screen composable. Manages:
 * - Runtime permission requests (Camera + Audio)
 * - Camera preview with overlay controls
 * - Settings bottom sheet
 */
@Composable
fun CameraScreen(
    viewModel: CameraViewModel = viewModel(),
) {
    val uiState by viewModel.uiState.collectAsState()
    val context = LocalContext.current

    // Permission tracking
    var hasCameraPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(
                context, Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED
        )
    }
    var hasAudioPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(
                context, Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        )
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        // Re-read from the system rather than trusting the result map: a key that is absent
        // (because it was already granted) would otherwise be recorded as denied.
        hasCameraPermission = permissions[Manifest.permission.CAMERA]
            ?: (ContextCompat.checkSelfPermission(
                context, Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED)
        hasAudioPermission = permissions[Manifest.permission.RECORD_AUDIO]
            ?: (ContextCompat.checkSelfPermission(
                context, Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED)
    }

    // Recording enables audio only when granted; withAudioEnabled() throws otherwise.
    LaunchedEffect(hasAudioPermission) {
        viewModel.hasAudioPermission = hasAudioPermission
    }

    // Request permissions on first launch
    LaunchedEffect(Unit) {
        if (!hasCameraPermission || !hasAudioPermission) {
            permissionLauncher.launch(
                arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
            )
        }
    }

    // VideoCapture reference for recording
    var videoCapture by remember { mutableStateOf<VideoCapture<Recorder>?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(DarkBackground)
    ) {
        if (hasCameraPermission) {
            // ─────────── Camera Preview (full screen) ───────────
            CameraPreview(
                modifier = Modifier.fillMaxSize(),
                lensFacing = uiState.lensFacing,
                h264Encoder = viewModel.h264Encoder,
                onFrameEncoded = { viewModel.onFrameEncoded() },
                onVideoCaptureReady = {
                    videoCapture = it
                    viewModel.activeVideoCapture = it
                },
                onCameraReady = { viewModel.activeCamera = it },
                onAnalysisResolution = { w, h -> viewModel.onAnalysisResolution(w, h) },
            )

            // ─────────── Top overlay: Status ───────────
            Column(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = 16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                StatusIndicator(
                    connectionState = uiState.connectionState,
                    isStreaming = uiState.isStreaming,
                    currentFps = uiState.currentFps,
                    droppedFrames = uiState.droppedFrames,
                )

                // Status message below indicator
                if (uiState.statusMessage.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = uiState.statusMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            // ─────────── Bottom overlay: Controls ───────────
            StreamControls(
                isStreaming = uiState.isStreaming,
                isRecording = uiState.isRecording,
                recordingDurationMs = uiState.recordingDurationMs,
                onToggleStream = { viewModel.toggleStreaming() },
                onToggleRecord = { viewModel.toggleRecording(videoCapture) },
                onSwitchCamera = { viewModel.switchCamera() },
                onOpenSettings = { viewModel.toggleSettings() },
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        } else {
            // ─────────── Permission Request Screen ───────────
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(32.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = "📷",
                    style = MaterialTheme.typography.headlineLarge,
                )
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = "Cần quyền truy cập Camera",
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground,
                )
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = "Vui lòng cấp quyền Camera và Microphone\nđể sử dụng ứng dụng",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(modifier = Modifier.height(24.dp))
                Button(
                    onClick = {
                        permissionLauncher.launch(
                            arrayOf(
                                Manifest.permission.CAMERA,
                                Manifest.permission.RECORD_AUDIO
                            )
                        )
                    }
                ) {
                    Text("Cấp quyền")
                }
            }
        }

        // ─────────── Settings Sheet (overlay) ───────────
        if (uiState.showSettings) {
            SettingsSheet(
                serverUrl = uiState.serverUrl,
                bitrateKbps = uiState.bitrateKbps,
                targetFps = uiState.targetFps,
                onServerUrlChange = { viewModel.updateServerUrl(it) },
                onBitrateChange = { viewModel.updateBitrateKbps(it) },
                onFpsChange = { viewModel.updateTargetFps(it) },
                onDismiss = { viewModel.toggleSettings() },
            )
        }
    }
}
