package com.camstream.app.recording

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.provider.MediaStore
import androidx.camera.video.MediaStoreOutputOptions
import androidx.camera.video.Recording
import androidx.camera.video.Recorder
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Locale

/**
 * Manages local video recording using CameraX VideoCapture use case.
 * Saves MP4 files to device gallery (Movies/CamStream folder) via MediaStore.
 */
class VideoRecorder(private val context: Context) {

    private var recording: Recording? = null

    var onRecordingEvent: ((RecordingEvent) -> Unit)? = null

    fun startRecording(videoCapture: VideoCapture<Recorder>) {
        val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US)
            .format(System.currentTimeMillis())
        val name = "CamStream_$timestamp"

        val contentValues = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
            if (Build.VERSION.SDK_INT > Build.VERSION_CODES.P) {
                put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/CamStream")
            }
        }

        val mediaStoreOutputOptions = MediaStoreOutputOptions
            .Builder(context.contentResolver, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
            .setContentValues(contentValues)
            .build()

        recording = videoCapture.output
            .prepareRecording(context, mediaStoreOutputOptions)
            .withAudioEnabled()
            .start(ContextCompat.getMainExecutor(context)) { event ->
                when (event) {
                    is VideoRecordEvent.Start -> {
                        onRecordingEvent?.invoke(RecordingEvent.Started)
                    }
                    is VideoRecordEvent.Finalize -> {
                        if (event.hasError()) {
                            onRecordingEvent?.invoke(
                                RecordingEvent.Error("Lỗi ghi hình: ${event.cause?.message}")
                            )
                        } else {
                            onRecordingEvent?.invoke(
                                RecordingEvent.Completed(event.outputResults.outputUri.toString())
                            )
                        }
                        recording = null
                    }
                    is VideoRecordEvent.Status -> {
                        val durationMs = event.recordingStats.recordedDurationNanos / 1_000_000
                        onRecordingEvent?.invoke(RecordingEvent.InProgress(durationMs))
                    }
                }
            }
    }

    fun stopRecording() {
        recording?.stop()
        recording = null
    }

    fun isRecording(): Boolean = recording != null
}

sealed class RecordingEvent {
    data object Started : RecordingEvent()
    data class InProgress(val durationMs: Long) : RecordingEvent()
    data class Completed(val uri: String) : RecordingEvent()
    data class Error(val message: String) : RecordingEvent()
}
