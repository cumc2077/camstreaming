/**
 * H264Player - browser playback for the phone's Annex B H.264 stream.
 *
 * Powered by JMuxer (fMP4 remux into MSE) for low-latency, hardware-accelerated decode.
 * The <video> element is what the user sees; the <canvas> is only used as a capture surface
 * for snapshots and browser-side recording, so it is synced on demand rather than every frame.
 */
class H264Player {
  constructor(canvas, videoElement) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: false, desynchronized: true }) : null;
    this.video =
      videoElement || document.getElementById('streamVideo') || document.createElement('video');

    this.video.muted = true;
    this.video.defaultMuted = true;
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('muted', '');
    this.video.setAttribute('autoplay', '');

    this.onResolutionDetected = null;
    this.onFrameDecoded = null;
    this.onError = null;

    this.width = 0;
    this.height = 0;
    this.syncActive = false;
    this.syncHandle = null;

    // Resolution is reported from real media events, not once per frame. The old per-frame
    // callback drove ~30 style recalculations a second for a value that rarely changes.
    this._onMeta = () => this._reportResolution();
    this.video.addEventListener('loadedmetadata', this._onMeta);
    this.video.addEventListener('resize', this._onMeta);

    this._createMuxer();

    if (this.video) this.video.classList.remove('hidden');
    if (this.canvas) this.canvas.classList.add('hidden');

    console.log('[H264Player] Initialized with JMuxer engine (H.264)');
  }

  _createMuxer() {
    this.jmuxer = new JMuxer({
      node: this.video,
      mode: 'video',
      flushingTime: 0,
      fps: 30,
      clearBuffer: true,
      debug: false,
      onError: (data) => {
        console.warn('[H264Player] JMuxer error:', data);
        if (this.onError) this.onError(data);
      },
    });
    this.isConfigured = true;
    this.mode = 'jmuxer';
  }

  /** JMuxer requires MediaSource; WebCodecs alone is not enough. */
  static isSupported() {
    return typeof MediaSource !== 'undefined' && typeof JMuxer !== 'undefined';
  }

  _reportResolution() {
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    if (w > 0 && (w !== this.width || h !== this.height)) {
      this.width = w;
      this.height = h;
      if (this.onResolutionDetected) this.onResolutionDetected(w, h);
    }
  }

  /**
   * Mirrors the video into the canvas. Only needed while capturing (canvas.captureStream),
   * so it stays off during normal viewing; a hidden 1080p drawImage per frame is pure waste.
   */
  setCanvasSyncEnabled(enabled) {
    if (enabled === this.syncActive) return;
    this.syncActive = enabled;

    if (!enabled) {
      if (this.syncHandle !== null) cancelAnimationFrame(this.syncHandle);
      this.syncHandle = null;
      return;
    }

    const render = () => {
      if (!this.syncActive) {
        this.syncHandle = null;
        return;
      }
      this.drawToCanvas();
      this.syncHandle = requestAnimationFrame(render);
    };
    this.syncHandle = requestAnimationFrame(render);
  }

  /** One-shot copy of the current video frame into the canvas. */
  drawToCanvas() {
    if (!this.canvas || !this.ctx) return false;
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    if (w <= 0 || h <= 0) return false;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.drawImage(this.video, 0, 0, w, h);
    return true;
  }

  /**
   * Feeds one binary packet.
   *   0x01: [type][SPS/PPS]
   *   0x02: [type][flags][timestampUs:8][NALUs]
   */
  processPacket(buffer) {
    if (!this.jmuxer) return;

    const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (data.length < 2) return;

    const packetType = data[0];

    if (packetType === 0x01) {
      if (data.length <= 1) return;
      this.jmuxer.feed({ video: data.subarray(1) });
      return;
    }

    if (packetType !== 0x02) return;
    // Header is 10 bytes; a packet of exactly 10 carries no NALU payload.
    if (data.length <= 10) return;

    this.jmuxer.feed({ video: data.subarray(10) });
    if (this.onFrameDecoded) this.onFrameDecoded();
  }

  /**
   * Tears down and rebuilds the muxer. Required when the streamer reconnects: the new
   * stream carries a fresh SPS/PPS and possibly a different resolution, which a reused
   * MediaSource can stall on.
   */
  reset() {
    if (this.jmuxer) {
      try {
        this.jmuxer.destroy();
      } catch (e) {
        /* already torn down */
      }
      this.jmuxer = null;
    }
    this.width = 0;
    this.height = 0;
    try {
      this.video.removeAttribute('src');
      this.video.load();
    } catch (e) {
      /* ignore */
    }
    this._createMuxer();
    console.log('[H264Player] Decoder reset for new stream');
  }

  destroy() {
    this.setCanvasSyncEnabled(false);
    this.video.removeEventListener('loadedmetadata', this._onMeta);
    this.video.removeEventListener('resize', this._onMeta);
    if (this.jmuxer) {
      try {
        this.jmuxer.destroy();
      } catch (e) {
        /* ignore */
      }
      this.jmuxer = null;
    }
  }
}
