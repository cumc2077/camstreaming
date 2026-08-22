package com.camstream.app.ui.components

import android.content.Context
import android.util.Log
import android.util.Size
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.VideoCapture
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.camstream.app.camera.H264Encoder
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private const val TAG = "CameraPreview"

/**
 * Displays the CameraX preview and binds Preview + ImageAnalysis (+ VideoCapture when the
 * device supports three concurrent streams).
 */
@Composable
fun CameraPreview(
    modifier: Modifier = Modifier,
    lensFacing: Int = CameraSelector.LENS_FACING_BACK,
    h264Encoder: H264Encoder,
    onFrameEncoded: () -> Unit = {},
    onVideoCaptureReady: (VideoCapture<Recorder>?) -> Unit = {},
    onCameraReady: (Camera?) -> Unit = {},
    onAnalysisResolution: (width: Int, height: Int) -> Unit = { _, _ -> },
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    // Kept current without restarting the camera when the lambdas change identity.
    val frameEncoded by rememberUpdatedState(onFrameEncoded)
    val videoCaptureReady by rememberUpdatedState(onVideoCaptureReady)
    val cameraReady by rememberUpdatedState(onCameraReady)
    val analysisResolution by rememberUpdatedState(onAnalysisResolution)

    val previewView = remember {
        PreviewView(context).apply {
            // PERFORMANCE is the hardware path; COMPATIBLE forces a TextureView copy per frame.
            implementationMode = PreviewView.ImplementationMode.PERFORMANCE
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
    }

    val cameraExecutor: ExecutorService = remember { Executors.newSingleThreadExecutor() }

    DisposableEffect(Unit) {
        onDispose {
            // Release the camera explicitly; lifecycle binding alone leaves the use cases
            // attached for as long as the Activity lives.
            runCatching {
                ProcessCameraProvider.getInstance(context).get().unbindAll()
            }.onFailure { Log.w(TAG, "unbindAll on dispose failed: ${it.message}") }
            cameraExecutor.shutdown()
        }
    }

    LaunchedEffect(lensFacing) {
        try {
            val cameraProvider = context.getCameraProvider()

            val preview = Preview.Builder()
                .build()
                .also { it.surfaceProvider = previewView.surfaceProvider }

            val resolutionSelector = ResolutionSelector.Builder()
                .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
                .setResolutionStrategy(
                    ResolutionStrategy(
                        Size(1920, 1080),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
                    )
                )
                .build()

            var reportedWidth = 0
            var reportedHeight = 0

            val imageAnalysis = ImageAnalysis.Builder()
                .setResolutionSelector(resolutionSelector)
                .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
                .also { analysis ->
                    analysis.setAnalyzer(cameraExecutor) { image ->
                        try {
                            if (image.width != reportedWidth || image.height != reportedHeight) {
                                reportedWidth = image.width
                                reportedHeight = image.height
                                analysisResolution(reportedWidth, reportedHeight)
                            }
                            // Count only frames the encoder actually accepted, so the FPS
                            // readout reflects what is really being transmitted.
                            if (h264Encoder.isActive() && h264Encoder.encodeFrame(image)) {
                                frameEncoded()
                            }
                        } catch (e: Exception) {
                            Log.e(TAG, "Analysis error", e)
                        } finally {
                            image.close()
                        }
                    }
                }

            val recorder = Recorder.Builder()
                .setQualitySelector(
                    QualitySelector.fromOrderedList(listOf(Quality.FHD, Quality.HD, Quality.SD))
                )
                .build()
            val videoCapture = VideoCapture.withOutput(recorder)

            val cameraSelector = CameraSelector.Builder()
                .requireLensFacing(lensFacing)
                .build()

            cameraProvider.unbindAll()

            try {
                val camera = cameraProvider.bindToLifecycle(
                    lifecycleOwner,
                    cameraSelector,
                    preview,
                    imageAnalysis,
                    videoCapture,
                )
                videoCaptureReady(videoCapture)
                cameraReady(camera)
                Log.d(TAG, "Camera bound with Preview + Analysis + VideoCapture")
            } catch (e: Exception) {
                Log.w(TAG, "3-use-case binding unsupported, falling back: ${e.message}")
                cameraProvider.unbindAll()
                val camera = cameraProvider.bindToLifecycle(
                    lifecycleOwner,
                    cameraSelector,
                    preview,
                    imageAnalysis,
                )
                // Clear the stale handle; recording against an unbound VideoCapture throws.
                videoCaptureReady(null)
                cameraReady(camera)
                Log.d(TAG, "Camera bound with Preview + Analysis (recording unavailable)")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Camera initialization failed", e)
            videoCaptureReady(null)
            cameraReady(null)
        }
    }

    AndroidView(
        factory = { previewView },
        modifier = modifier,
    )
}

private suspend fun Context.getCameraProvider(): ProcessCameraProvider =
    suspendCancellableCoroutine { continuation ->
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener(
            {
                try {
                    continuation.resume(future.get())
                } catch (e: Exception) {
                    // Without this the coroutine hangs forever when provider init fails.
                    continuation.resumeWithException(e)
                }
            },
            ContextCompat.getMainExecutor(this)
        )
    }
