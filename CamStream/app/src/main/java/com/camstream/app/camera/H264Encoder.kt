package com.camstream.app.camera

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Bundle
import android.util.Log
import androidx.camera.core.ImageProxy
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Hardware H.264 encoder built on MediaCodec.
 *
 * Threading contract: every method is safe to call from any thread. All MediaCodec
 * access is serialised on [codecLock], so the camera analyser thread cannot touch a
 * codec that another thread is releasing.
 *
 * Output contract: [onEncodedData] receives a *reusable* buffer. The payload lives at
 * `[HEADER_RESERVE, HEADER_RESERVE + dataLength)`, and bytes `[0, HEADER_RESERVE)` are
 * left free so the transport can write its framing header in place instead of
 * allocating and copying a second array per frame. The buffer is only valid for the
 * duration of the callback and must be consumed synchronously.
 */
class H264Encoder(
    private val onEncodedData: (
        packet: ByteArray,
        dataLength: Int,
        isConfig: Boolean,
        isKeyFrame: Boolean,
        presentationTimeUs: Long,
    ) -> Unit,
) {
    companion object {
        private const val TAG = "H264Encoder"
        private const val MIME_TYPE = MediaFormat.MIMETYPE_VIDEO_AVC
        private const val DEFAULT_WIDTH = 1920
        private const val DEFAULT_HEIGHT = 1080
        private const val DEFAULT_BITRATE = 4_000_000 // 4 Mbps
        private const val DEFAULT_FPS = 30
        private const val I_FRAME_INTERVAL = 1 // IDR keyframe every 1s
        private const val DEQUEUE_INPUT_TIMEOUT_US = 2_000L
        private const val DEQUEUE_OUTPUT_TIMEOUT_US = 0L

        /** Bytes reserved at the head of every emitted packet for the transport header. */
        const val HEADER_RESERVE = 10

        /**
         * NV12. Marked deprecated in the SDK docs in favour of COLOR_FormatYUV420Flexible, but
         * it remains the concrete layout encoders actually advertise and the one this class
         * writes, so it is still the correct value to request.
         */
        @Suppress("DEPRECATION")
        private val COLOR_NV12 = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
    }

    /** Surfaces unrecoverable encoder failures so the UI can stop claiming it is live. */
    var onError: ((String) -> Unit)? = null

    private val codecLock = Any()
    private val isRunning = AtomicBoolean(false)

    // Guarded by codecLock.
    private var codec: MediaCodec? = null
    private var colorFormat = COLOR_NV12
    private var inputStride = 0
    private var inputSliceHeight = 0
    private var nv12Buffer: ByteArray? = null
    private var uvRowScratchU: ByteArray? = null
    private var uvRowScratchV: ByteArray? = null
    private var outPacket: ByteArray = ByteArray(HEADER_RESERVE + 64 * 1024)
    private val bufferInfo = MediaCodec.BufferInfo()

    @Volatile
    var width: Int = DEFAULT_WIDTH
        private set

    @Volatile
    var height: Int = DEFAULT_HEIGHT
        private set

    @Volatile
    private var bitrate: Int = DEFAULT_BITRATE

    @Volatile
    private var fps: Int = DEFAULT_FPS

    /**
     * Cached SPS/PPS NAL units. Volatile because it is written on the encoder thread and
     * read on the WebSocket callback thread when a viewer joins.
     */
    @Volatile
    var cachedConfig: ByteArray? = null
        private set

    /** Frames the codec could not accept because it was busy, for diagnostics. */
    val droppedFrames = AtomicLong(0)

    /** Frames deliberately skipped to honour the target FPS. Not an error condition. */
    val throttledFrames = AtomicLong(0)

    // FPS throttle state, encoder thread only.
    private var minFrameIntervalUs = 0L
    private var lastAcceptedPtsUs = Long.MIN_VALUE

    fun configure(
        width: Int = DEFAULT_WIDTH,
        height: Int = DEFAULT_HEIGHT,
        bitrate: Int = DEFAULT_BITRATE,
        fps: Int = DEFAULT_FPS,
    ) {
        this.width = width
        this.height = height
        this.bitrate = bitrate
        this.fps = fps.coerceIn(1, 120)
    }

    fun start() {
        if (isRunning.get()) {
            Log.w(TAG, "Encoder already running")
            return
        }
        synchronized(codecLock) {
            // Throttle to 90% of the nominal interval so jitter does not drop every other frame.
            minFrameIntervalUs = (1_000_000L / fps) * 9 / 10
            lastAcceptedPtsUs = Long.MIN_VALUE
            droppedFrames.set(0)
            throttledFrames.set(0)
            val ok = initCodecLocked(width, height)
            // Only advertise "running" once the codec is genuinely alive, otherwise the UI
            // reports LIVE while no bytes are ever produced.
            isRunning.set(ok)
        }
    }

    fun stop() {
        if (!isRunning.getAndSet(false)) return
        synchronized(codecLock) {
            releaseCodecLocked()
            nv12Buffer = null
            uvRowScratchU = null
            uvRowScratchV = null
            cachedConfig = null
            Log.i(TAG, "Encoder stopped")
        }
    }

    fun isActive(): Boolean = isRunning.get()

    /**
     * Encodes one camera frame. Returns true only if the frame was actually handed to the
     * codec, so callers can keep an honest FPS counter.
     */
    fun encodeFrame(image: ImageProxy): Boolean {
        if (!isRunning.get()) return false

        val presentationTimeUs = image.imageInfo.timestamp / 1000

        synchronized(codecLock) {
            if (!isRunning.get()) return false

            val imgWidth = image.width
            val imgHeight = image.height

            if (codec == null || imgWidth != width || imgHeight != height) {
                Log.i(TAG, "Adapting encoder to frame dimensions: ${imgWidth}x$imgHeight")
                if (!initCodecLocked(imgWidth, imgHeight)) {
                    isRunning.set(false)
                    return false
                }
            }

            val encoder = codec ?: return false

            // Drop before doing any pixel work; this is where the CPU is actually saved
            // when the requested FPS is below the camera's capture rate.
            if (minFrameIntervalUs > 0 && lastAcceptedPtsUs != Long.MIN_VALUE) {
                if (presentationTimeUs - lastAcceptedPtsUs < minFrameIntervalUs) {
                    throttledFrames.incrementAndGet()
                    drainOutputBuffersLocked(encoder)
                    return false
                }
            }

            var queued = false
            try {
                val inputIndex = encoder.dequeueInputBuffer(DEQUEUE_INPUT_TIMEOUT_US)
                if (inputIndex >= 0) {
                    val inputBuffer = encoder.getInputBuffer(inputIndex)
                    if (inputBuffer == null) {
                        encoder.queueInputBuffer(inputIndex, 0, 0, presentationTimeUs, 0)
                    } else {
                        val nv12 = nv12Buffer ?: return false
                        convertYuv420ToSemiPlanar(image, nv12)

                        val frameBytes = inputStride * inputSliceHeight * 3 / 2
                        val writable = minOf(frameBytes, inputBuffer.capacity())
                        inputBuffer.clear()
                        inputBuffer.put(nv12, 0, writable)
                        encoder.queueInputBuffer(inputIndex, 0, writable, presentationTimeUs, 0)
                        lastAcceptedPtsUs = presentationTimeUs
                        queued = true
                    }
                } else {
                    droppedFrames.incrementAndGet()
                }

                drainOutputBuffersLocked(encoder)
            } catch (e: IllegalStateException) {
                Log.e(TAG, "Codec in bad state, tearing down", e)
                releaseCodecLocked()
                isRunning.set(false)
                onError?.invoke("Encoder lỗi: ${e.message}")
                return false
            } catch (e: Exception) {
                Log.e(TAG, "Frame encoding error: ${e.message}", e)
                return false
            }
            return queued
        }
    }

    fun requestKeyFrame() {
        synchronized(codecLock) {
            val encoder = codec ?: return
            try {
                encoder.setParameters(
                    Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }
                )
                Log.d(TAG, "IDR keyframe requested")
            } catch (e: Exception) {
                Log.e(TAG, "Failed to request keyframe: ${e.message}")
            }
        }
    }

    fun updateBitrate(newBitrate: Int) {
        synchronized(codecLock) {
            bitrate = newBitrate
            val encoder = codec ?: return
            try {
                encoder.setParameters(
                    Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, newBitrate) }
                )
                Log.d(TAG, "Bitrate updated to ${newBitrate / 1000} Kbps")
            } catch (e: Exception) {
                Log.e(TAG, "Failed to update bitrate: ${e.message}")
            }
        }
    }

    /** Updates the FPS throttle without restarting the codec. */
    fun updateTargetFps(newFps: Int) {
        val clamped = newFps.coerceIn(1, 120)
        fps = clamped
        synchronized(codecLock) {
            minFrameIntervalUs = (1_000_000L / clamped) * 9 / 10
        }
    }

    // ──────────────────────────── Codec lifecycle ────────────────────────────

    /** Must hold [codecLock]. Returns true when the codec is configured and started. */
    private fun initCodecLocked(targetWidth: Int, targetHeight: Int): Boolean {
        releaseCodecLocked()

        if (targetWidth <= 0 || targetHeight <= 0) {
            onError?.invoke("Kích thước khung hình không hợp lệ")
            return false
        }

        return try {
            colorFormat = selectColorFormat()

            val format = MediaFormat.createVideoFormat(MIME_TYPE, targetWidth, targetHeight).apply {
                setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, I_FRAME_INTERVAL)
                setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat)
                setInteger(
                    MediaFormat.KEY_BITRATE_MODE,
                    MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
                )
                setInteger(MediaFormat.KEY_LATENCY, 1)
            }

            val created = MediaCodec.createEncoderByType(MIME_TYPE)
            created.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            created.start()
            codec = created

            // Honour the codec's real input geometry. Feeding tightly packed data to a
            // codec that wants an aligned stride is what produces sheared output.
            val inFormat = created.inputFormat
            inputStride = inFormat.getIntegerSafe(MediaFormat.KEY_STRIDE, targetWidth)
                .coerceAtLeast(targetWidth)
            inputSliceHeight = inFormat.getIntegerSafe(MediaFormat.KEY_SLICE_HEIGHT, targetHeight)
                .coerceAtLeast(targetHeight)

            // Publish geometry only after a successful start, so a failed re-init cannot
            // leave the conversion routine writing past the end of a stale buffer.
            width = targetWidth
            height = targetHeight

            nv12Buffer = ByteArray(inputStride * inputSliceHeight * 3 / 2)
            val uvSpan = inputStride.coerceAtLeast(targetWidth) + 2
            uvRowScratchU = ByteArray(uvSpan)
            uvRowScratchV = ByteArray(uvSpan)

            Log.i(
                TAG,
                "Encoder started: ${targetWidth}x$targetHeight @ ${bitrate / 1000}Kbps ${fps}fps " +
                    "(stride=$inputStride sliceHeight=$inputSliceHeight colorFormat=$colorFormat)"
            )
            true
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start encoder at ${targetWidth}x$targetHeight", e)
            releaseCodecLocked()
            onError?.invoke("Không khởi động được encoder: ${e.message}")
            false
        }
    }

    /** Must hold [codecLock]. Always leaves [codec] null so a released instance is never reused. */
    private fun releaseCodecLocked() {
        val existing = codec ?: return
        codec = null
        try {
            existing.stop()
        } catch (e: Exception) {
            Log.w(TAG, "Error stopping codec: ${e.message}")
        }
        try {
            existing.release()
        } catch (e: Exception) {
            Log.w(TAG, "Error releasing codec: ${e.message}")
        }
    }

    private fun selectColorFormat(): Int {
        return try {
            val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            for (info in list.codecInfos) {
                if (!info.isEncoder) continue
                if (info.supportedTypes.none { it.equals(MIME_TYPE, ignoreCase = true) }) continue
                val supported = info.getCapabilitiesForType(MIME_TYPE).colorFormats
                if (supported.contains(COLOR_NV12)) return COLOR_NV12
                if (supported.contains(MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)) {
                    return MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
                }
            }
            COLOR_NV12
        } catch (e: Exception) {
            Log.w(TAG, "Color format probe failed, assuming semi-planar: ${e.message}")
            COLOR_NV12
        }
    }

    // ──────────────────────────── Output path ────────────────────────────

    /** Must hold [codecLock]. */
    private fun drainOutputBuffersLocked(encoder: MediaCodec) {
        while (true) {
            val outputIndex = encoder.dequeueOutputBuffer(bufferInfo, DEQUEUE_OUTPUT_TIMEOUT_US)

            when {
                outputIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> return

                outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    Log.d(TAG, "Output format changed: ${encoder.outputFormat}")
                }

                outputIndex < 0 -> {
                    // Covers the deprecated INFO_OUTPUT_BUFFERS_CHANGED and any future code.
                    Log.d(TAG, "Ignoring output index $outputIndex")
                }

                else -> {
                    try {
                        if (bufferInfo.size > 0) {
                            emitOutputLocked(encoder, outputIndex)
                        }
                    } finally {
                        encoder.releaseOutputBuffer(outputIndex, false)
                    }

                    if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
            }
        }
    }

    /** Must hold [codecLock]. */
    private fun emitOutputLocked(encoder: MediaCodec, outputIndex: Int) {
        val outputBuffer = encoder.getOutputBuffer(outputIndex) ?: return
        outputBuffer.position(bufferInfo.offset)
        outputBuffer.limit(bufferInfo.offset + bufferInfo.size)

        val isConfig = (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
        val isKeyFrame = (bufferInfo.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0

        if (isConfig) {
            val config = ByteArray(bufferInfo.size)
            outputBuffer.get(config)
            cachedConfig = config
            Log.i(TAG, "Captured SPS/PPS config: ${config.size} bytes")

            val packet = ensurePacketCapacity(config.size)
            System.arraycopy(config, 0, packet, HEADER_RESERVE, config.size)
            onEncodedData(packet, config.size, true, false, bufferInfo.presentationTimeUs)
            return
        }

        // Keyframes are self-contained: prepend cached SPS/PPS when the codec omitted it,
        // so a viewer that joins mid-stream can decode from the next IDR alone.
        val sps = cachedConfig
        val needsSps = isKeyFrame && sps != null && !startsWithSps(outputBuffer, bufferInfo)
        val prefixLen = if (needsSps) sps!!.size else 0
        val totalLen = prefixLen + bufferInfo.size

        val packet = ensurePacketCapacity(totalLen)
        if (needsSps) {
            System.arraycopy(sps!!, 0, packet, HEADER_RESERVE, prefixLen)
        }
        outputBuffer.get(packet, HEADER_RESERVE + prefixLen, bufferInfo.size)

        onEncodedData(packet, totalLen, false, isKeyFrame, bufferInfo.presentationTimeUs)
    }

    /** Grows the reusable packet buffer geometrically; steady state performs no allocation. */
    private fun ensurePacketCapacity(dataLength: Int): ByteArray {
        val needed = HEADER_RESERVE + dataLength
        var buf = outPacket
        if (buf.size < needed) {
            var size = buf.size
            while (size < needed) size = size shl 1
            buf = ByteArray(size)
            outPacket = buf
        }
        return buf
    }

    /** Peeks at the buffer without disturbing its position. */
    private fun startsWithSps(buffer: java.nio.ByteBuffer, info: MediaCodec.BufferInfo): Boolean {
        if (info.size < 5) return false
        val p = buffer.position()
        val b0 = buffer.get(p)
        val b1 = buffer.get(p + 1)
        val b2 = buffer.get(p + 2)
        val b3 = buffer.get(p + 3)
        if (b0 == 0.toByte() && b1 == 0.toByte() && b2 == 0.toByte() && b3 == 1.toByte()) {
            return (buffer.get(p + 4).toInt() and 0x1F) == 7
        }
        if (b0 == 0.toByte() && b1 == 0.toByte() && b2 == 1.toByte()) {
            return (b3.toInt() and 0x1F) == 7
        }
        return false
    }

    // ──────────────────────────── Colour conversion ────────────────────────────

    /**
     * Converts CameraX YUV_420_888 to the codec's NV12 input layout, honouring row stride,
     * pixel stride and slice height.
     *
     * Chroma is read one row at a time with bulk [java.nio.ByteBuffer.get] calls into heap
     * scratch arrays, then interleaved from those arrays. The previous implementation issued
     * two single-byte direct-buffer reads per chroma sample, which is ~1M JNI-bounds-checked
     * reads per 1080p frame and was the dominant CPU cost in the pipeline.
     */
    private fun convertYuv420ToSemiPlanar(image: ImageProxy, output: ByteArray) {
        val yPlane = image.planes[0]
        val uPlane = image.planes[1]
        val vPlane = image.planes[2]

        val yBuffer = yPlane.buffer
        val uBuffer = uPlane.buffer
        val vBuffer = vPlane.buffer

        val imgWidth = image.width
        val imgHeight = image.height
        val stride = inputStride
        val sliceHeight = inputSliceHeight

        val yRowStride = yPlane.rowStride
        val uvRowStride = uPlane.rowStride
        val uvPixelStride = uPlane.pixelStride

        // ── Luma ──
        if (yRowStride == stride && stride == imgWidth) {
            yBuffer.position(0)
            yBuffer.get(output, 0, imgWidth * imgHeight)
        } else {
            for (row in 0 until imgHeight) {
                yBuffer.position(row * yRowStride)
                yBuffer.get(output, row * stride, imgWidth)
            }
        }

        // ── Chroma, interleaved as U,V,U,V ──
        val uvBase = stride * sliceHeight
        val uvHeight = imgHeight / 2
        val uvWidth = imgWidth / 2
        val scratchU = uvRowScratchU ?: return
        val scratchV = uvRowScratchV ?: return

        // Bytes we must read to reach the last sample of the row.
        val rowSpan = (uvWidth - 1) * uvPixelStride + 1

        for (row in 0 until uvHeight) {
            val srcOffset = row * uvRowStride
            val uAvail = minOf(rowSpan, uBuffer.capacity() - srcOffset, scratchU.size)
            val vAvail = minOf(rowSpan, vBuffer.capacity() - srcOffset, scratchV.size)
            if (uAvail <= 0 || vAvail <= 0) break

            uBuffer.position(srcOffset)
            uBuffer.get(scratchU, 0, uAvail)
            vBuffer.position(srcOffset)
            vBuffer.get(scratchV, 0, vAvail)

            var out = uvBase + row * stride
            if (uvPixelStride == 1) {
                // Planar source: copy U and V rows straight in, interleaving as we go.
                for (col in 0 until uvWidth) {
                    output[out++] = scratchU[col]
                    output[out++] = scratchV[col]
                }
            } else {
                var src = 0
                for (col in 0 until uvWidth) {
                    output[out++] = scratchU[src]
                    output[out++] = scratchV[src]
                    src += uvPixelStride
                }
            }
        }
    }
}

private fun MediaFormat.getIntegerSafe(key: String, fallback: Int): Int =
    try {
        if (containsKey(key)) getInteger(key) else fallback
    } catch (e: Exception) {
        fallback
    }
