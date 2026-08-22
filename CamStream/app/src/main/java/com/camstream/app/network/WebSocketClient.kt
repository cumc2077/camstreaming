package com.camstream.app.network

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

enum class ConnectionState {
    DISCONNECTED, CONNECTING, CONNECTED, RECONNECTING
}

/**
 * WebSocket transport for the H.264 stream and JSON control channel.
 *
 * Binary framing (written in place into the encoder's reusable buffer):
 *   Type 0x01 (config): [0x01][SPS/PPS]
 *   Type 0x02 (frame):  [0x02][flags:1][timestampUs:8 BE][NALUs]
 *     flags bit 0 = isKeyFrame
 */
class WebSocketClient {

    companion object {
        private const val CONFIG_HEADER_LEN = 1
        private const val FRAME_HEADER_LEN = 10

        /** Outgoing queue ceiling before non-keyframe payloads are shed. */
        private const val QUEUE_SOFT_LIMIT_BYTES = 1_500_000L

        /** Hard ceiling; above this even keyframes are shed to let the socket drain. */
        private const val QUEUE_HARD_LIMIT_BYTES = 6_000_000L

        private const val RECONNECT_BASE_MS = 1_000L
        private const val RECONNECT_MAX_MS = 30_000L
    }

    private val client = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(15, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var webSocket: WebSocket? = null

    @Volatile
    private var serverUrl: String = ""

    @Volatile
    private var shouldReconnect = false

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var reconnectJob: Job? = null
    private var reconnectAttempt = 0

    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    val connectionState: StateFlow<ConnectionState> = _connectionState.asStateFlow()

    /** Frames shed by backpressure since the last connect, for diagnostics. */
    val droppedFrames = AtomicLong(0)

    var onCommandReceived: ((action: String, rawJson: String) -> Unit)? = null
    var onConnected: (() -> Unit)? = null

    /** Raised when the socket sheds data, so the caller can force a fresh IDR. */
    var onBackpressureDrop: (() -> Unit)? = null

    /** Raised for user-visible transport failures (bad URL, handshake refused). */
    var onError: ((String) -> Unit)? = null

    fun sendTextMessage(text: String): Boolean = webSocket?.send(text) ?: false

    fun connect(url: String) {
        val normalized = normalizeUrl(url)
        if (normalized == null) {
            shouldReconnect = false
            _connectionState.value = ConnectionState.DISCONNECTED
            onError?.invoke("Server URL không hợp lệ: $url")
            return
        }

        serverUrl = normalized
        shouldReconnect = true
        openSocket(normalized)
    }

    private fun openSocket(url: String) {
        _connectionState.value =
            if (reconnectAttempt > 0) ConnectionState.RECONNECTING else ConnectionState.CONNECTING

        // Never leave a previous socket dangling; OkHttp keeps its reader thread otherwise.
        webSocket?.cancel()
        webSocket = null

        val request = try {
            Request.Builder().url(url).build()
        } catch (e: IllegalArgumentException) {
            // OkHttp rejects anything that is not http/https/ws/wss. Surface it instead of
            // letting it propagate onto the caller's thread.
            shouldReconnect = false
            _connectionState.value = ConnectionState.DISCONNECTED
            onError?.invoke("Server URL không hợp lệ: $url")
            return
        }

        webSocket = client.newWebSocket(request, listener)
    }

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            reconnectAttempt = 0
            droppedFrames.set(0)
            _connectionState.value = ConnectionState.CONNECTED
            webSocket.send("""{"type":"register","role":"streamer","name":"Android Camera"}""")
            onConnected?.invoke()
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            try {
                val json = JSONObject(text)
                if (json.optString("type") == "command") {
                    onCommandReceived?.invoke(json.optString("action"), text)
                }
            } catch (e: Exception) {
                // Not a JSON control frame; nothing else on this channel is actionable.
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (webSocket !== this@WebSocketClient.webSocket) return
            _connectionState.value = ConnectionState.DISCONNECTED
            onError?.invoke("Lỗi kết nối: ${t.message}")
            scheduleReconnect()
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (webSocket !== this@WebSocketClient.webSocket) return
            _connectionState.value = ConnectionState.DISCONNECTED
            scheduleReconnect()
        }
    }

    /**
     * Frames and sends one encoder packet.
     *
     * [packet] is the encoder's reusable buffer with [headerReserve] bytes free at the head;
     * the header is written into that reserve so no intermediate array is allocated.
     * Returns false if the payload was shed.
     */
    fun sendH264Data(
        packet: ByteArray,
        dataLength: Int,
        isConfig: Boolean,
        isKeyFrame: Boolean,
        presentationTimeUs: Long,
        headerReserve: Int,
    ): Boolean {
        if (_connectionState.value != ConnectionState.CONNECTED) return false
        val ws = webSocket ?: return false

        val queued = ws.queueSize()

        // Config packets carry SPS/PPS. Dropping one leaves every future viewer unable to
        // decode, so they are only shed at the hard limit.
        if (!isConfig) {
            val limit = if (isKeyFrame) QUEUE_HARD_LIMIT_BYTES else QUEUE_SOFT_LIMIT_BYTES
            if (queued > limit) {
                droppedFrames.incrementAndGet()
                // A shed P-frame corrupts the decoder until the next IDR, so ask for one now.
                onBackpressureDrop?.invoke()
                return false
            }
        } else if (queued > QUEUE_HARD_LIMIT_BYTES) {
            droppedFrames.incrementAndGet()
            return false
        }

        val headerLen = if (isConfig) CONFIG_HEADER_LEN else FRAME_HEADER_LEN
        val start = headerReserve - headerLen
        if (start < 0 || headerReserve + dataLength > packet.size) return false

        if (isConfig) {
            packet[start] = 0x01
        } else {
            packet[start] = 0x02
            packet[start + 1] = if (isKeyFrame) 0x01 else 0x00
            var shift = 56
            for (i in 0 until 8) {
                packet[start + 2 + i] = ((presentationTimeUs shr shift) and 0xFF).toByte()
                shift -= 8
            }
        }

        // toByteString copies once, which OkHttp's send(ByteString) contract requires since
        // the caller's array is reused for the next frame.
        return ws.send(packet.toByteString(start, headerLen + dataLength))
    }

    fun disconnect() {
        shouldReconnect = false
        reconnectJob?.cancel()
        reconnectJob = null
        reconnectAttempt = 0
        webSocket?.close(1000, "Client disconnected")
        webSocket = null
        _connectionState.value = ConnectionState.DISCONNECTED
    }

    private fun scheduleReconnect() {
        if (!shouldReconnect) return
        if (reconnectJob?.isActive == true) return

        _connectionState.value = ConnectionState.RECONNECTING

        // Exponential backoff, capped. A flat retry hammers a down server indefinitely.
        val attempt = reconnectAttempt.coerceAtMost(5)
        val delayMs = (RECONNECT_BASE_MS shl attempt).coerceAtMost(RECONNECT_MAX_MS)
        reconnectAttempt++

        reconnectJob = scope.launch {
            delay(delayMs)
            if (shouldReconnect) openSocket(serverUrl)
        }
    }

    fun destroy() {
        shouldReconnect = false
        reconnectJob?.cancel()
        reconnectJob = null
        webSocket?.close(1000, "Client destroyed")
        webSocket = null
        _connectionState.value = ConnectionState.DISCONNECTED
        scope.cancel()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }

    /**
     * Accepts `host:port`, `host`, or a full ws/wss/http/https URL and returns something
     * OkHttp can parse, or null if it is unusable.
     */
    private fun normalizeUrl(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null

        val withScheme = when {
            trimmed.startsWith("ws://", true) ||
                trimmed.startsWith("wss://", true) ||
                trimmed.startsWith("http://", true) ||
                trimmed.startsWith("https://", true) -> trimmed
            trimmed.contains("://") -> return null
            else -> "ws://$trimmed"
        }

        // HttpUrl only parses http/https; ws/wss map onto them for validation purposes.
        val probe = withScheme
            .replaceFirst("ws://", "http://", ignoreCase = true)
            .replaceFirst("wss://", "https://", ignoreCase = true)

        val parsed = probe.toHttpUrlOrNull() ?: return null
        return if (parsed.host.isNotEmpty()) withScheme else null
    }
}
