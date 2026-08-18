package com.camstream.app.network

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import java.util.concurrent.TimeUnit

enum class ConnectionState {
    DISCONNECTED, CONNECTING, CONNECTED, RECONNECTING
}

class WebSocketClient {

    private val client = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(30, TimeUnit.SECONDS)
        .build()

    private var webSocket: WebSocket? = null
    private var serverUrl: String = ""
    private var shouldReconnect = false
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    val connectionState: StateFlow<ConnectionState> = _connectionState.asStateFlow()

    private val _statusMessage = MutableStateFlow("")
    val statusMessage: StateFlow<String> = _statusMessage.asStateFlow()

    var onCommandReceived: ((action: String, rawJson: String) -> Unit)? = null
    var onConnected: (() -> Unit)? = null

    fun sendTextMessage(text: String): Boolean {
        val ws = webSocket ?: return false
        return ws.send(text)
    }

    fun connect(url: String) {
        serverUrl = url
        shouldReconnect = true
        _connectionState.value = ConnectionState.CONNECTING
        _statusMessage.value = "Đang kết nối tới $url..."

        val request = Request.Builder()
            .url(url)
            .build()

        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                _connectionState.value = ConnectionState.CONNECTED
                _statusMessage.value = "Đã kết nối ✓"
                // Identify as camera streamer
                webSocket.send("""{"type":"register","role":"streamer","name":"Android Camera"}""")
                onConnected?.invoke()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val json = org.json.JSONObject(text)
                    if (json.optString("type") == "command") {
                        val action = json.optString("action")
                        onCommandReceived?.invoke(action, text)
                    }
                } catch (e: Exception) {
                    // Ignore non-json
                }
                _statusMessage.value = text
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                _connectionState.value = ConnectionState.DISCONNECTED
                _statusMessage.value = "Lỗi kết nối: ${t.message}"
                attemptReconnect()
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                _connectionState.value = ConnectionState.DISCONNECTED
                _statusMessage.value = "Server đóng kết nối"
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                _connectionState.value = ConnectionState.DISCONNECTED
                attemptReconnect()
            }
        })
    }

    /**
     * Send H.264 encoded data as a binary WebSocket message with protocol framing.
     *
     * Protocol format:
     *   Type 0x01 (Config/SPS+PPS): [0x01][H.264 config data]
     *   Type 0x02 (Video Frame):    [0x02][1 byte flags][8 bytes timestamp_us BE][H.264 data]
     *     flags bit 0 = isKeyFrame
     *
     * Returns false if the frame was dropped (disconnected or backpressure).
     */
    fun sendH264Data(
        data: ByteArray,
        isConfig: Boolean,
        isKeyFrame: Boolean,
        presentationTimeUs: Long
    ): Boolean {
        if (_connectionState.value != ConnectionState.CONNECTED) return false
        val ws = webSocket ?: return false

        // Backpressure: skip frame if outgoing queue > 2MB
        if (ws.queueSize() > 2_000_000L) return false

        val packet: ByteArray
        if (isConfig) {
            // Type 0x01: config (SPS/PPS)
            packet = ByteArray(1 + data.size)
            packet[0] = 0x01
            System.arraycopy(data, 0, packet, 1, data.size)
        } else {
            // Type 0x02: video frame with flags + timestamp
            packet = ByteArray(1 + 1 + 8 + data.size)
            packet[0] = 0x02
            packet[1] = if (isKeyFrame) 0x01 else 0x00
            // Big-endian timestamp (8 bytes)
            for (i in 0 until 8) {
                packet[2 + i] = ((presentationTimeUs shr (56 - i * 8)) and 0xFF).toByte()
            }
            System.arraycopy(data, 0, packet, 10, data.size)
        }

        return ws.send(packet.toByteString())
    }

    fun disconnect() {
        shouldReconnect = false
        webSocket?.close(1000, "Client disconnected")
        webSocket = null
        _connectionState.value = ConnectionState.DISCONNECTED
        _statusMessage.value = "Đã ngắt kết nối"
    }

    private fun attemptReconnect() {
        if (!shouldReconnect) return
        _connectionState.value = ConnectionState.RECONNECTING
        _statusMessage.value = "Đang kết nối lại..."
        scope.launch {
            delay(3000)
            if (shouldReconnect) {
                connect(serverUrl)
            }
        }
    }

    fun destroy() {
        shouldReconnect = false
        scope.cancel()
        webSocket?.close(1000, "Client destroyed")
        client.dispatcher.executorService.shutdown()
    }
}
