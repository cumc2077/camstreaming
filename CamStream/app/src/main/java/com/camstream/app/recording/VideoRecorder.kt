package com.camstream.app.recording

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.provider.MediaStore
import android.util.Log
import androidx.camera.video.MediaStoreOutputOptions
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Locale

/**
 * Manages local video recording via the CameraX VideoCapture use case.
 * Saves MP4 files to Movies/CamStream through MediaStore.
 */
class VideoRecorder(private val context: Context) {

    private companion object {
        const val TAG = "VideoRecorder"
    }

    @Volatile
    private var recording: Recording? = null

    /** True from start until Finalize, so callers do not treat finalising as stopped. */
    @Volatile
    private var active: Boolean = false

    var onRecordingEvent: ((RecordingEvent) -> Unit)? = null

    /**
     * @param withAudio only enable when RECORD_AUDIO is granted; calling withAudioEnabled()
     *   without the permission throws SecurityException.
     */
    fun startRecording(videoCapture: VideoCapture<Recorder>, withAudio: Boolean) {
        if (active) {
            Log.w(TAG, "Recording already in progress")
            return
        }

        val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US)
            .format(System.currentTimeMillis())

        val contentValues = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "CamStream_$timestamp")
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
            if (Build.VERSION.SDK_INT > Build.VERSION_CODES.P) {
                put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/CamStream")
            }
        }

        val outputOptions = MediaStoreOutputOptions
            .Builder(context.contentResolver, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
            .setContentValues(contentValues)
            .build()

        // prepareRecording/start can throw for a stale or unbound VideoCapture, and
        // withAudioEnabled throws SecurityException without RECORD_AUDIO. Both used to
        // propagate onto whichever thread triggered the command.
        try {
            active = true
            var pending = videoCapture.output.prepareRecording(context, outputOptions)
            if (withAudio) {
                try {
                    pending = pending.withAudioEnabled()
                } catch (e: SecurityException) {
                    Log.w(TAG, "Audio permission missing, recording video only")
                }
            }

            recording = pending.start(ContextCompat.getMainExecutor(context)) { event ->
                when (event) {
                    is VideoRecordEvent.Start ->
                        onRecordingEvent?.invoke(RecordingEvent.Started)

                    is VideoRecordEvent.Status -> {
                        val durationMs = event.recordingStats.recordedDurationNanos / 1_000_000
                        onRecordingEvent?.invoke(RecordingEvent.InProgress(durationMs))
                    }

                    is VideoRecordEvent.Pause ->
                        onRecordingEvent?.invoke(RecordingEvent.Paused)

                    is VideoRecordEvent.Resume ->
                        onRecordingEvent?.invoke(RecordingEvent.Resumed)

                    is VideoRecordEvent.Finalize -> {
                        recording = null
                        active = false
                        if (event.hasError()) {
                            onRecordingEvent?.invoke(
                                RecordingEvent.Error("Lỗi ghi hình: ${event.cause?.message ?: event.error}")
                            )
                        } else {
                            onRecordingEvent?.invoke(
                                RecordingEvent.Completed(event.outputResults.outputUri.toString())
                            )
                        }
                    }
                }
            }
        } catch (e: Exception) {
            active = false
            recording = null
            Log.e(TAG, "Failed to start recording", e)
            onRecordingEvent?.invoke(
                RecordingEvent.Error("Không bắt đầu ghi được: ${e.message}")
            )
        }
    }

    /**
     * Requests a stop. [recording] stays set until Finalize arrives so the MP4 is properly
     * finalised; clearing it here would abandon the file mid-write.
     */
    fun stopRecording() {
        val current = recording ?: return
        try {
            current.stop()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping recording", e)
            recording = null
            active = false
        }
    }

    fun isRecording(): Boolean = active
}

sealed class RecordingEvent {
    data object Started : RecordingEvent()
    data object Paused : RecordingEvent()
    data object Resumed : RecordingEvent()
    data class InProgress(val durationMs: Long) : RecordingEvent()
    data class Completed(val uri: String) : RecordingEvent()
    data class Error(val message: String) : RecordingEvent()
}
