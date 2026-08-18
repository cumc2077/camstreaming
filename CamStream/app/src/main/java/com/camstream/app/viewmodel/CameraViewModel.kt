package com.camstream.app.viewmodel

import android.app.Application
import androidx.camera.core.CameraSelector
import androidx.camera.video.Recorder
import androidx.camera.video.VideoCapture
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.camstream.app.camera.H264Encoder
import com.camstream.app.network.ConnectionState
import com.camstream.app.network.WebSocketClient
import com.camstream.app.recording.RecordingEvent
import com.camstream.app.recording.VideoRecorder
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class CameraUiState(
    val isStreaming: Boolean = false,
    val isRecording: Boolean = false,
    val connectionState: ConnectionState = ConnectionState.DISCONNECTED,
    val lensFacing: Int = CameraSelector.LENS_FACING_BACK,
    val serverUrl: String = "ws://192.168.1.100:3000",
    val targetFps: Int = 30,
    val bitrateKbps: Int = 4000,
    val currentFps: Float = 0f,
    val statusMessage: String = "Sẵn sàng",
    val recordingDurationMs: Long = 0L,
    val showSettings: Boolean = false,
)

class CameraViewModel(application: Application) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(CameraUiState())
    val uiState: StateFlow<CameraUiState> = _uiState.asStateFlow()

    private val webSocketClient = WebSocketClient()
    private val videoRecorder = VideoRecorder(application)

    /** H.264 encoder for streaming */
    val h264Encoder = H264Encoder { data, isConfig, isKeyFrame, pts ->
        if (_uiState.value.isStreaming) {
            webSocketClient.sendH264Data(data, isConfig, isKeyFrame, pts)
        }
    }

    /** Active VideoCapture instance for local recording */
    var activeVideoCapture: VideoCapture<Recorder>? = null

    // FPS tracking for H.264 encoded frames
    private var frameCount: Int = 0
    private var fpsStartTime: Long = 0L

    init {
        // When connected, send cached SPS/PPS config immediately
        webSocketClient.onConnected = {
            h264Encoder.cachedConfig?.let { sps ->
                webSocketClient.sendH264Data(sps, isConfig = true, isKeyFrame = false, 0)
            }
            h264Encoder.requestKeyFrame()
        }

        // Handle remote commands from WebSocket (e.g. Web Dashboard triggering record)
        webSocketClient.onCommandReceived = { action, _ ->
            when (action) {
                "toggle_record" -> toggleRecording(activeVideoCapture)
                "start_record" -> if (!_uiState.value.isRecording) toggleRecording(activeVideoCapture)
                "stop_record" -> if (_uiState.value.isRecording) toggleRecording(activeVideoCapture)
                "request_keyframe" -> {
                    h264Encoder.cachedConfig?.let { sps ->
                        webSocketClient.sendH264Data(sps, isConfig = true, isKeyFrame = false, 0)
                    }
                    h264Encoder.requestKeyFrame()
                }
            }
        }

        // Observe WebSocket connection state changes
        viewModelScope.launch {
            webSocketClient.connectionState.collect { state ->
                _uiState.update {
                    it.copy(
                        connectionState = state,
                        statusMessage = when (state) {
                            ConnectionState.DISCONNECTED ->
                                if (it.isStreaming) "Ngắt kết nối" else it.statusMessage
                            ConnectionState.CONNECTING -> "Đang kết nối..."
                            ConnectionState.CONNECTED -> "Đã kết nối ✓"
                            ConnectionState.RECONNECTING -> "Đang kết nối lại..."
                        }
                    )
                }
            }
        }

        // Recording events
        videoRecorder.onRecordingEvent = { event ->
            when (event) {
                is RecordingEvent.Started -> {
                    _uiState.update {
                        it.copy(isRecording = true, statusMessage = "Đang ghi hình...")
                    }
                    webSocketClient.sendTextMessage("""{"type":"phone_record_status","isRecording":true,"durationMs":0}""")
                }
                is RecordingEvent.InProgress -> {
                    _uiState.update { it.copy(recordingDurationMs = event.durationMs) }
                    webSocketClient.sendTextMessage("""{"type":"phone_record_status","isRecording":true,"durationMs":${event.durationMs}}""")
                }
                is RecordingEvent.Completed -> {
                    _uiState.update {
                        it.copy(
                            isRecording = false,
                            recordingDurationMs = 0L,
                            statusMessage = "Đã lưu video ✓"
                        )
                    }
                    webSocketClient.sendTextMessage("""{"type":"phone_record_status","isRecording":false,"durationMs":0,"uri":"${event.uri}"}""")
                }
                is RecordingEvent.Error -> {
                    _uiState.update {
                        it.copy(
                            isRecording = false,
                            recordingDurationMs = 0L,
                            statusMessage = event.message
                        )
                    }
                    webSocketClient.sendTextMessage("""{"type":"phone_record_status","isRecording":false,"error":"${event.message}"}""")
                }
            }
        }
    }

    // ──────────────────────────── Streaming ────────────────────────────

    fun toggleStreaming() {
        if (_uiState.value.isStreaming) stopStreaming() else startStreaming()
    }

    private fun startStreaming() {
        val url = _uiState.value.serverUrl
        if (url.isBlank()) {
            _uiState.update { it.copy(statusMessage = "Vui lòng nhập Server URL") }
            return
        }
        webSocketClient.connect(url)

        // Configure and start H.264 encoder
        h264Encoder.configure(
            width = 1920,
            height = 1080,
            bitrate = _uiState.value.bitrateKbps * 1000,
            fps = _uiState.value.targetFps
        )
        h264Encoder.start()

        // Reset FPS tracking
        frameCount = 0
        fpsStartTime = 0L

        _uiState.update { it.copy(isStreaming = true) }
    }

    private fun stopStreaming() {
        h264Encoder.stop()
        webSocketClient.disconnect()
        _uiState.update {
            it.copy(
                isStreaming = false,
                currentFps = 0f,
                statusMessage = "Đã dừng stream"
            )
        }
    }

    /**
     * Called from CameraPreview after each frame is encoded.
     * Updates FPS counter in UI state.
     */
    fun onFrameEncoded() {
        frameCount++
        val currentTime = System.currentTimeMillis()

        if (fpsStartTime == 0L) {
            fpsStartTime = currentTime
        }

        val elapsed = currentTime - fpsStartTime
        if (elapsed >= 1000) {
            val fps = frameCount * 1000f / elapsed
            _uiState.update { it.copy(currentFps = fps) }
            frameCount = 0
            fpsStartTime = currentTime
        }
    }

    // ──────────────────────────── Recording ────────────────────────────

    fun toggleRecording(videoCapture: VideoCapture<Recorder>?) {
        if (videoCapture == null) {
            _uiState.update { it.copy(statusMessage = "Camera chưa sẵn sàng") }
            return
        }
        if (_uiState.value.isRecording) {
            videoRecorder.stopRecording()
        } else {
            videoRecorder.startRecording(videoCapture)
        }
    }

    // ──────────────────────────── Camera ────────────────────────────

    fun switchCamera() {
        val newFacing = if (_uiState.value.lensFacing == CameraSelector.LENS_FACING_BACK) {
            CameraSelector.LENS_FACING_FRONT
        } else {
            CameraSelector.LENS_FACING_BACK
        }
        _uiState.update { it.copy(lensFacing = newFacing) }
    }

    // ──────────────────────────── Settings ────────────────────────────

    fun updateServerUrl(url: String) {
        _uiState.update { it.copy(serverUrl = url) }
    }

    fun updateBitrateKbps(kbps: Int) {
        _uiState.update { it.copy(bitrateKbps = kbps) }
        if (h264Encoder.isActive()) {
            h264Encoder.updateBitrate(kbps * 1000)
        }
    }

    fun updateTargetFps(fps: Int) {
        _uiState.update { it.copy(targetFps = fps) }
    }

    fun toggleSettings() {
        _uiState.update { it.copy(showSettings = !it.showSettings) }
    }

    // ──────────────────────────── Lifecycle ────────────────────────────

    override fun onCleared() {
        super.onCleared()
        h264Encoder.stop()
        webSocketClient.destroy()
    }
}
