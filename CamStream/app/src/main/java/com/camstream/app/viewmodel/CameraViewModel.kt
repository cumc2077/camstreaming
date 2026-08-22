package com.camstream.app.viewmodel

import android.app.Application
import androidx.camera.core.Camera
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
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

data class CameraUiState(
    val isStreaming: Boolean = false,
    val isRecording: Boolean = false,
    val isTorchOn: Boolean = false,
    val connectionState: ConnectionState = ConnectionState.DISCONNECTED,
    val lensFacing: Int = CameraSelector.LENS_FACING_BACK,
    val serverUrl: String = "ws://192.168.1.100:3000",
    val targetFps: Int = 30,
    val bitrateKbps: Int = 4000,
    val currentFps: Float = 0f,
    val droppedFrames: Long = 0L,
    val statusMessage: String = "Sẵn sàng",
    val recordingDurationMs: Long = 0L,
    val showSettings: Boolean = false,
    /** Actual resolution CameraX gave the analyser; the encoder adopts it. */
    val analysisWidth: Int = 1920,
    val analysisHeight: Int = 1080,
)

class CameraViewModel(application: Application) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(CameraUiState())
    val uiState: StateFlow<CameraUiState> = _uiState.asStateFlow()

    private val webSocketClient = WebSocketClient()
    private val videoRecorder = VideoRecorder(application)

    /**
     * Streaming gate. Read on the camera thread every frame, so it is atomic rather than a
     * read of [_uiState], which allocates nothing but is a volatile object dereference.
     */
    private val isStreaming = AtomicBoolean(false)

    /** H.264 encoder. The callback runs on the camera analyser thread. */
    val h264Encoder = H264Encoder { packet, dataLength, isConfig, isKeyFrame, pts ->
        if (isStreaming.get()) {
            webSocketClient.sendH264Data(
                packet = packet,
                dataLength = dataLength,
                isConfig = isConfig,
                isKeyFrame = isKeyFrame,
                presentationTimeUs = pts,
                headerReserve = H264Encoder.HEADER_RESERVE,
            )
        }
    }

    /**
     * VideoCapture bound by the preview. Volatile because it is written on the main thread and
     * read on the WebSocket reader thread when a remote record command arrives.
     */
    @Volatile
    var activeVideoCapture: VideoCapture<Recorder>? = null

    /** Bound camera, used for torch control. */
    @Volatile
    var activeCamera: Camera? = null

    /** True when RECORD_AUDIO has been granted; gates audio on recordings. */
    @Volatile
    var hasAudioPermission: Boolean = false

    // FPS tracking. Mutated on the camera thread, so atomics rather than plain fields.
    private val frameCount = AtomicInteger(0)
    private val fpsWindowStart = AtomicLong(0L)

    init {
        h264Encoder.onError = { message ->
            isStreaming.set(false)
            _uiState.update {
                it.copy(isStreaming = false, currentFps = 0f, statusMessage = message)
            }
            webSocketClient.disconnect()
        }

        webSocketClient.onError = { message ->
            _uiState.update { it.copy(statusMessage = message) }
        }

        // A shed frame corrupts the decoder until the next IDR; pull one forward.
        webSocketClient.onBackpressureDrop = {
            h264Encoder.requestKeyFrame()
        }

        webSocketClient.onConnected = {
            resendConfigAndKeyFrame()
        }

        webSocketClient.onCommandReceived = { action, _ ->
            // Runs on the OkHttp reader thread. Recording touches CameraX, which must be
            // driven from the main thread, so hop before acting.
            viewModelScope.launch {
                when (action) {
                    "toggle_record" -> toggleRecording(activeVideoCapture)
                    "start_record" -> if (!_uiState.value.isRecording) toggleRecording(activeVideoCapture)
                    "stop_record" -> if (_uiState.value.isRecording) toggleRecording(activeVideoCapture)
                    "switch_camera" -> switchCamera()
                    "toggle_flash" -> toggleTorch()
                    "request_keyframe" -> resendConfigAndKeyFrame()
                }
            }
        }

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

        videoRecorder.onRecordingEvent = { event ->
            when (event) {
                is RecordingEvent.Started -> {
                    _uiState.update {
                        it.copy(isRecording = true, statusMessage = "Đang ghi hình...")
                    }
                    sendRecordStatus(isRecording = true, durationMs = 0L)
                }
                is RecordingEvent.InProgress -> {
                    _uiState.update { it.copy(recordingDurationMs = event.durationMs) }
                    sendRecordStatus(isRecording = true, durationMs = event.durationMs)
                }
                is RecordingEvent.Paused -> {
                    _uiState.update { it.copy(statusMessage = "Tạm dừng ghi hình") }
                }
                is RecordingEvent.Resumed -> {
                    _uiState.update { it.copy(statusMessage = "Đang ghi hình...") }
                }
                is RecordingEvent.Completed -> {
                    _uiState.update {
                        it.copy(
                            isRecording = false,
                            recordingDurationMs = 0L,
                            statusMessage = "Đã lưu video ✓"
                        )
                    }
                    sendRecordStatus(isRecording = false, durationMs = 0L, uri = event.uri)
                }
                is RecordingEvent.Error -> {
                    _uiState.update {
                        it.copy(
                            isRecording = false,
                            recordingDurationMs = 0L,
                            statusMessage = event.message
                        )
                    }
                    sendRecordStatus(isRecording = false, durationMs = 0L, error = event.message)
                }
            }
        }
    }

    private fun resendConfigAndKeyFrame() {
        h264Encoder.cachedConfig?.let { config ->
            // Frame it through the same reserve layout the encoder uses.
            val packet = ByteArray(H264Encoder.HEADER_RESERVE + config.size)
            System.arraycopy(config, 0, packet, H264Encoder.HEADER_RESERVE, config.size)
            webSocketClient.sendH264Data(
                packet = packet,
                dataLength = config.size,
                isConfig = true,
                isKeyFrame = false,
                presentationTimeUs = 0L,
                headerReserve = H264Encoder.HEADER_RESERVE,
            )
        }
        h264Encoder.requestKeyFrame()
    }

    /**
     * Builds the status payload with JSONObject rather than string interpolation. Exception
     * messages and content URIs can contain quotes and backslashes, which would otherwise
     * produce malformed JSON that the server rejects.
     */
    private fun sendRecordStatus(
        isRecording: Boolean,
        durationMs: Long,
        uri: String? = null,
        error: String? = null,
    ) {
        val payload = JSONObject().apply {
            put("type", "phone_record_status")
            put("isRecording", isRecording)
            put("durationMs", durationMs)
            uri?.let { put("uri", it) }
            error?.let { put("error", it) }
        }
        webSocketClient.sendTextMessage(payload.toString())
    }

    // ──────────────────────────── Streaming ────────────────────────────

    fun toggleStreaming() {
        if (_uiState.value.isStreaming) stopStreaming() else startStreaming()
    }

    private fun startStreaming() {
        val state = _uiState.value
        if (state.serverUrl.isBlank()) {
            _uiState.update { it.copy(statusMessage = "Vui lòng nhập Server URL") }
            return
        }

        // The encoder adopts whatever resolution CameraX actually gave the analyser, and
        // re-adapts on the first frame if it differs.
        h264Encoder.configure(
            width = state.analysisWidth,
            height = state.analysisHeight,
            bitrate = state.bitrateKbps * 1000,
            fps = state.targetFps,
        )
        h264Encoder.start()

        if (!h264Encoder.isActive()) {
            // onError already populated statusMessage; do not claim to be live.
            return
        }

        frameCount.set(0)
        fpsWindowStart.set(0L)

        webSocketClient.connect(state.serverUrl)
        if (_uiState.value.connectionState == ConnectionState.DISCONNECTED) {
            // connect() rejected the URL synchronously.
            h264Encoder.stop()
            return
        }

        isStreaming.set(true)
        _uiState.update { it.copy(isStreaming = true, droppedFrames = 0L) }
    }

    private fun stopStreaming() {
        isStreaming.set(false)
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
     * Called from the camera analyser thread once per frame that the encoder actually accepted.
     * Only touches [_uiState] once per second, so the hot path does no recomposition work.
     */
    fun onFrameEncoded() {
        frameCount.incrementAndGet()
        val now = System.currentTimeMillis()

        if (fpsWindowStart.compareAndSet(0L, now)) return

        val start = fpsWindowStart.get()
        val elapsed = now - start
        if (elapsed < 1000) return
        if (!fpsWindowStart.compareAndSet(start, now)) return

        val frames = frameCount.getAndSet(0)
        val fps = frames * 1000f / elapsed
        val dropped = h264Encoder.droppedFrames.get() + webSocketClient.droppedFrames.get()
        _uiState.update { it.copy(currentFps = fps, droppedFrames = dropped) }
    }

    /** Reported by the preview once CameraX resolves the real analysis resolution. */
    fun onAnalysisResolution(width: Int, height: Int) {
        _uiState.update { it.copy(analysisWidth = width, analysisHeight = height) }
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
            videoRecorder.startRecording(videoCapture, withAudio = hasAudioPermission)
        }
    }

    // ──────────────────────────── Camera ────────────────────────────

    fun switchCamera() {
        val newFacing = if (_uiState.value.lensFacing == CameraSelector.LENS_FACING_BACK) {
            CameraSelector.LENS_FACING_FRONT
        } else {
            CameraSelector.LENS_FACING_BACK
        }
        // The torch does not survive a rebind, so reflect that in the UI state.
        _uiState.update { it.copy(lensFacing = newFacing, isTorchOn = false) }
    }

    /** Toggles the flashlight; the web cockpit exposes this as `toggle_flash`. */
    fun toggleTorch() {
        val camera = activeCamera ?: run {
            _uiState.update { it.copy(statusMessage = "Camera chưa sẵn sàng") }
            return
        }
        if (!camera.cameraInfo.hasFlashUnit()) {
            _uiState.update { it.copy(statusMessage = "Thiết bị không có đèn flash") }
            return
        }
        val next = !_uiState.value.isTorchOn
        camera.cameraControl.enableTorch(next)
        _uiState.update { it.copy(isTorchOn = next) }
    }

    // ──────────────────────────── Settings ────────────────────────────

    fun updateServerUrl(url: String) {
        _uiState.update { it.copy(serverUrl = url) }
    }

    fun updateBitrateKbps(kbps: Int) {
        _uiState.update { it.copy(bitrateKbps = kbps) }
        h264Encoder.updateBitrate(kbps * 1000)
    }

    fun updateTargetFps(fps: Int) {
        _uiState.update { it.copy(targetFps = fps) }
        // Applied live: the encoder throttles frames rather than only hinting the rate control.
        h264Encoder.updateTargetFps(fps)
    }

    fun toggleSettings() {
        _uiState.update { it.copy(showSettings = !it.showSettings) }
    }

    // ──────────────────────────── Lifecycle ────────────────────────────

    override fun onCleared() {
        super.onCleared()
        isStreaming.set(false)
        // Finalise any in-flight MP4 before tearing the rest down, otherwise the file is
        // left unfinalised and unplayable.
        videoRecorder.stopRecording()
        h264Encoder.stop()
        webSocketClient.destroy()
        activeVideoCapture = null
        activeCamera = null
    }
}
