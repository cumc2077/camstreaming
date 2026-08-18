package com.camstream.app.camera

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.util.Log
import androidx.camera.core.ImageProxy
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Robust H.264 hardware encoder using Android MediaCodec.
 *
 * Converts YUV_420_888 frames from CameraX to NV12 without buffer overflow/underflow,
 * and encodes them into standard H.264 NAL units.
 */
class H264Encoder(
    private val onEncodedData: (data: ByteArray, isConfig: Boolean, isKeyFrame: Boolean, presentationTimeUs: Long) -> Unit
) {
    companion object {
        private const val TAG = "H264Encoder"
        private const val MIME_TYPE = MediaFormat.MIMETYPE_VIDEO_AVC
        private const val DEFAULT_WIDTH = 1920
        private const val DEFAULT_HEIGHT = 1080
        private const val DEFAULT_BITRATE = 4_000_000 // 4 Mbps
        private const val DEFAULT_FPS = 30
        private const val I_FRAME_INTERVAL = 1 // IDR keyframe every 1s
        private const val TIMEOUT_US = 10_000L
    }

    private var codec: MediaCodec? = null
    private val isRunning = AtomicBoolean(false)

    var width: Int = DEFAULT_WIDTH
        private set
    var height: Int = DEFAULT_HEIGHT
        private set
    private var bitrate: Int = DEFAULT_BITRATE
    private var fps: Int = DEFAULT_FPS

    // Cached SPS/PPS NAL units
    var cachedConfig: ByteArray? = null
        private set

    // Reusable NV12 buffer
    private var nv12Buffer: ByteArray? = null

    fun configure(width: Int = DEFAULT_WIDTH, height: Int = DEFAULT_HEIGHT,
                  bitrate: Int = DEFAULT_BITRATE, fps: Int = DEFAULT_FPS) {
        this.width = width
        this.height = height
        this.bitrate = bitrate
        this.fps = fps
    }

    fun start() {
        if (isRunning.getAndSet(true)) {
            Log.w(TAG, "Encoder already running")
            return
        }
        initCodec(width, height)
    }

    private fun initCodec(targetWidth: Int, targetHeight: Int) {
        try {
            codec?.stop()
            codec?.release()
        } catch (e: Exception) {
            // ignore
        }

        try {
            this.width = targetWidth
            this.height = targetHeight

            val format = MediaFormat.createVideoFormat(MIME_TYPE, width, height).apply {
                setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, I_FRAME_INTERVAL)
                setInteger(
                    MediaFormat.KEY_COLOR_FORMAT,
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
                )
                try {
                    setInteger(MediaFormat.KEY_LATENCY, 1)
                } catch (ignored: Exception) {}
            }

            codec = MediaCodec.createEncoderByType(MIME_TYPE).apply {
                configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                start()
            }

            nv12Buffer = ByteArray(width * height * 3 / 2)
            Log.i(TAG, "Encoder started successfully: ${width}x${height} @ ${bitrate / 1000}Kbps, ${fps}fps")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start encoder at ${targetWidth}x${targetHeight}", e)
        }
    }

    fun encodeFrame(image: ImageProxy) {
        if (!isRunning.get()) return

        val imgWidth = image.width
        val imgHeight = image.height
        if (codec == null || imgWidth != width || imgHeight != height) {
            Log.i(TAG, "Adapting encoder to frame dimensions: ${imgWidth}x${imgHeight}")
            initCodec(imgWidth, imgHeight)
        }

        val encoder = codec ?: return

        try {
            val nv12 = nv12Buffer ?: ByteArray(imgWidth * imgHeight * 3 / 2).also { nv12Buffer = it }
            convertYuv420ToNv12(image, nv12)

            val inputIndex = encoder.dequeueInputBuffer(TIMEOUT_US)
            if (inputIndex >= 0) {
                val inputBuffer = encoder.getInputBuffer(inputIndex) ?: return
                inputBuffer.clear()
                val bufferSize = imgWidth * imgHeight * 3 / 2
                inputBuffer.put(nv12, 0, bufferSize)

                val presentationTimeUs = image.imageInfo.timestamp / 1000
                encoder.queueInputBuffer(inputIndex, 0, bufferSize, presentationTimeUs, 0)
            }

            drainOutputBuffers()
        } catch (e: Exception) {
            Log.e(TAG, "Frame encoding error: ${e.message}", e)
        }
    }

    private fun drainOutputBuffers() {
        val encoder = codec ?: return
        val bufferInfo = MediaCodec.BufferInfo()

        while (true) {
            val outputIndex = encoder.dequeueOutputBuffer(bufferInfo, TIMEOUT_US)

            when {
                outputIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> break

                outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    Log.d(TAG, "Output format changed: ${encoder.outputFormat}")
                }

                outputIndex >= 0 -> {
                    val outputBuffer = encoder.getOutputBuffer(outputIndex) ?: continue

                    if (bufferInfo.size > 0) {
                        outputBuffer.position(bufferInfo.offset)
                        outputBuffer.limit(bufferInfo.offset + bufferInfo.size)
                        val rawData = ByteArray(bufferInfo.size)
                        outputBuffer.get(rawData)

                        val isConfig = (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
                        val isKeyFrame = (bufferInfo.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0

                        if (isConfig) {
                            cachedConfig = rawData.clone()
                            Log.i(TAG, "Captured SPS/PPS config: ${rawData.size} bytes")
                            onEncodedData(rawData, true, false, bufferInfo.presentationTimeUs)
                        } else {
                            if (isKeyFrame && cachedConfig != null && !hasSpsHeader(rawData)) {
                                val sps = cachedConfig!!
                                val fullKeyFrame = ByteArray(sps.size + rawData.size)
                                System.arraycopy(sps, 0, fullKeyFrame, 0, sps.size)
                                System.arraycopy(rawData, 0, fullKeyFrame, sps.size, rawData.size)
                                onEncodedData(fullKeyFrame, false, true, bufferInfo.presentationTimeUs)
                            } else {
                                onEncodedData(rawData, false, isKeyFrame, bufferInfo.presentationTimeUs)
                            }
                        }
                    }

                    encoder.releaseOutputBuffer(outputIndex, false)

                    if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
                        break
                    }
                }
            }
        }
    }

    private fun hasSpsHeader(data: ByteArray): Boolean {
        if (data.size < 5) return false
        if (data[0] == 0.toByte() && data[1] == 0.toByte() && data[2] == 0.toByte() && data[3] == 1.toByte()) {
            val type = data[4].toInt() and 0x1F
            return type == 7
        }
        if (data[0] == 0.toByte() && data[1] == 0.toByte() && data[2] == 1.toByte()) {
            val type = data[3].toInt() and 0x1F
            return type == 7
        }
        return false
    }

    fun requestKeyFrame() {
        try {
            val params = android.os.Bundle()
            params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
            codec?.setParameters(params)
            Log.d(TAG, "IDR keyframe requested")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to request keyframe: ${e.message}")
        }
    }

    fun updateBitrate(newBitrate: Int) {
        try {
            val params = android.os.Bundle()
            params.putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, newBitrate)
            codec?.setParameters(params)
            bitrate = newBitrate
            Log.d(TAG, "Bitrate updated to ${newBitrate / 1000} Kbps")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to update bitrate: ${e.message}")
        }
    }

    fun stop() {
        if (!isRunning.getAndSet(false)) return
        try {
            codec?.stop()
            codec?.release()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping encoder: ${e.message}")
        }
        codec = null
        nv12Buffer = null
        Log.i(TAG, "Encoder stopped")
    }

    fun isActive(): Boolean = isRunning.get()

    /**
     * Safe YUV_420_888 to NV12 conversion that handles stride, pixel stride,
     * and slice offsets without any BufferUnderflowException.
     */
    private fun convertYuv420ToNv12(image: ImageProxy, output: ByteArray) {
        val yPlane = image.planes[0]
        val uPlane = image.planes[1]
        val vPlane = image.planes[2]

        val yBuffer = yPlane.buffer
        val uBuffer = uPlane.buffer
        val vBuffer = vPlane.buffer

        val imgWidth = image.width
        val imgHeight = image.height

        val yRowStride = yPlane.rowStride
        val uvRowStride = uPlane.rowStride
        val uvPixelStride = uPlane.pixelStride

        // Copy Y plane
        var outputOffset = 0
        if (yRowStride == imgWidth) {
            yBuffer.position(0)
            yBuffer.get(output, 0, imgWidth * imgHeight)
            outputOffset = imgWidth * imgHeight
        } else {
            for (row in 0 until imgHeight) {
                yBuffer.position(row * yRowStride)
                yBuffer.get(output, outputOffset, imgWidth)
                outputOffset += imgWidth
            }
        }

        // Copy UV plane (interleaved NV12 format)
        val uvHeight = imgHeight / 2
        val uvWidth = imgWidth / 2

        for (row in 0 until uvHeight) {
            val rowOffset = row * uvRowStride
            for (col in 0 until uvWidth) {
                val colOffset = col * uvPixelStride
                output[outputOffset++] = uBuffer.get(rowOffset + colOffset)
                output[outputOffset++] = vBuffer.get(rowOffset + colOffset)
            }
        }
    }
}
