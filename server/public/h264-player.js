/**
 * H264Player - Universal H.264 video player for browser environments.
 * 
 * Powered by JMuxer (production-grade fMP4 remuxer) for zero-latency,
 * hardware-accelerated H.264 playback across all browsers & networks (HTTP/HTTPS/LAN).
 */
class H264Player {
  constructor(canvas, videoElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.video = videoElement || document.getElementById('streamVideo') || document.createElement('video');

    this.video.muted = true;
    this.video.defaultMuted = true;
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('muted', '');
    this.video.setAttribute('autoplay', '');

    // Initialize JMuxer
    this.jmuxer = new JMuxer({
      node: this.video,
      mode: 'video',
      flushingTime: 0,
      fps: 30,
      clearBuffer: true,
      debug: false,
      onError: (data) => console.warn('[H264Player] JMuxer error:', data),
    });

    this.isConfigured = true;
    this.mode = 'jmuxer';
    this.onResolutionDetected = null;
    this.onFrameDecoded = null;
    this.onError = null;

    // Detect resolution changes
    this.video.addEventListener('loadedmetadata', () => {
      if (this.onResolutionDetected && this.video.videoWidth > 0) {
        this.onResolutionDetected(this.video.videoWidth, this.video.videoHeight);
      }
    });

    this.video.addEventListener('resize', () => {
      if (this.onResolutionDetected && this.video.videoWidth > 0) {
        this.onResolutionDetected(this.video.videoWidth, this.video.videoHeight);
      }
    });

    // Make video visible and sync to canvas for filters/snapshots
    if (this.video) {
      this.video.classList.remove('hidden');
    }
    if (this.canvas) {
      this.canvas.classList.add('hidden');
    }

    this.startCanvasSync();
    console.log('[H264Player] Initialized with JMuxer engine (H.264)');
  }

  static isSupported() {
    return typeof MediaSource !== 'undefined' || typeof VideoDecoder !== 'undefined';
  }

  startCanvasSync() {
    this.syncActive = true;
    const render = () => {
      if (!this.syncActive) return;

      if (this.video && this.video.videoWidth > 0) {
        if (this.canvas.width !== this.video.videoWidth || this.canvas.height !== this.video.videoHeight) {
          this.canvas.width = this.video.videoWidth;
          this.canvas.height = this.video.videoHeight;
        }

        if (this.canvas.width > 0 && this.canvas.height > 0) {
          this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
        }
      }

      requestAnimationFrame(render);
    };
    requestAnimationFrame(render);
  }

  /**
   * Process binary WebSocket packet containing H.264 Annex B stream.
   */
  processPacket(buffer) {
    const data = new Uint8Array(buffer);
    if (data.length < 2) return;

    const packetType = data[0];

    if (packetType === 0x01) {
      // Type 0x01: SPS/PPS configuration
      const configNalu = data.subarray(1);
      this.jmuxer.feed({ video: configNalu });
    } else if (packetType === 0x02) {
      // Type 0x02: Video frame (10-byte header: 1B type + 1B flags + 8B timestamp)
      if (data.length < 10) return;
      const frameNalu = data.subarray(10);
      this.jmuxer.feed({ video: frameNalu });

      if (this.onFrameDecoded) {
        this.onFrameDecoded();
      }

      if (this.video.videoWidth > 0 && this.onResolutionDetected) {
        this.onResolutionDetected(this.video.videoWidth, this.video.videoHeight);
      }
    }
  }

  destroy() {
    this.syncActive = false;
    if (this.jmuxer) {
      try { this.jmuxer.destroy(); } catch (e) {}
    }
    this.jmuxer = null;
  }
}
