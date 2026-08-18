/**
 * CamStream - Web Dashboard Client Logic
 * Uses H.264 decoding via WebCodecs API for low-latency Full HD streaming.
 */

// DOM Elements
const canvas = document.getElementById('streamCanvas');
const ctx = canvas.getContext('2d');
const imgFallback = document.getElementById('streamImage');
const placeholderOverlay = document.getElementById('placeholderOverlay');
const streamStatusBadge = document.getElementById('streamStatusBadge');
const streamStatusText = document.getElementById('streamStatusText');
const viewerCountEl = document.getElementById('viewerCount');

// HUD
const hudLiveTag = document.getElementById('hudLiveTag');
const hudPhoneRecTag = document.getElementById('hudPhoneRecTag');
const phoneRecTimer = document.getElementById('phoneRecTimer');
const hudRecTag = document.getElementById('hudRecTag');
const recTimer = document.getElementById('recTimer');
const hudResolution = document.getElementById('hudResolution');
const hudCameraName = document.getElementById('hudCameraName');
const hudFps = document.getElementById('hudFps');
const hudBitrate = document.getElementById('hudBitrate');
const hudCodecTag = document.getElementById('hudCodecTag');

// Telemetry Stats
const statFps = document.getElementById('statFps');
const statBitrate = document.getElementById('statBitrate');
const statTotalFrames = document.getElementById('statTotalFrames');
const statLatency = document.getElementById('statLatency');
const sysUptime = document.getElementById('sysUptime');
const sysStreamerName = document.getElementById('sysStreamerName');
const sysResolution = document.getElementById('sysResolution');
const ipListEl = document.getElementById('ipList');
const quickWsUrl = document.getElementById('quickWsUrl');

// Controls
const btnPhoneRecord = document.getElementById('btnPhoneRecord');
const btnPhoneRecordText = document.getElementById('btnPhoneRecordText');
const btnSnapshot = document.getElementById('btnSnapshot');
const btnRecord = document.getElementById('btnRecord');
const btnRecordText = document.getElementById('btnRecordText');
const btnFlip = document.getElementById('btnFlip');
const btnGrid = document.getElementById('btnGrid');
const btnFilters = document.getElementById('btnFilters');
const btnFullscreen = document.getElementById('btnFullscreen');
const videoContainer = document.getElementById('videoContainer');
const gridOverlay = document.getElementById('gridOverlay');
const filterTray = document.getElementById('filterTray');

// Sliders
const sliderBrightness = document.getElementById('sliderBrightness');
const sliderContrast = document.getElementById('sliderContrast');
const sliderSaturate = document.getElementById('sliderSaturate');
const valBrightness = document.getElementById('valBrightness');
const valContrast = document.getElementById('valContrast');
const valSaturate = document.getElementById('valSaturate');
const presetButtons = document.querySelectorAll('.btn-preset');

// Modal
const helpModal = document.getElementById('helpModal');
const btnHelp = document.getElementById('btnHelp');
const btnCloseHelp = document.getElementById('btnCloseHelp');
const btnConfirmHelp = document.getElementById('btnConfirmHelp');
const btnCopyUrl = document.getElementById('btnCopyUrl');

// State
let ws = null;
let isStreamerOnline = false;
let isFlipped = false;
let isRecording = false;
let isPhoneRecording = false;
let mediaRecorder = null;
let recordedChunks = [];
let recordStartTime = 0;
let recordTimerInterval = null;

// H.264 Player instance
let h264Player = null;

// Client FPS & Bitrate Tracking
let clientFrameCount = 0;
let clientByteCount = 0;
let totalFramesReceived = 0;
let lastFpsCalcTime = performance.now();
let lastFrameTime = performance.now();

// Filter State
const filters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  customCss: '',
};

// ──────────────────────────── H.264 Player Init ────────────────────────────

function initH264Player() {
  if (!H264Player.isSupported()) {
    console.error('[H264] Browser does not support WebCodecs or MediaSource API!');
    placeholderOverlay.querySelector('h3').textContent =
      'Trình duyệt không hỗ trợ MediaSource hoặc WebCodecs API.';
    return;
  }

  const streamVideo = document.getElementById('streamVideo');
  h264Player = new H264Player(canvas, streamVideo);

  h264Player.onResolutionDetected = (width, height) => {
    const resText = `${width} × ${height}`;
    hudResolution.textContent = resText;
    sysResolution.textContent = resText;
    console.log(`[H264] Resolution detected: ${resText}`);
  };

  h264Player.onFrameDecoded = () => {
    const now = performance.now();
    const frameInterval = now - lastFrameTime;
    lastFrameTime = now;

    totalFramesReceived++;
    clientFrameCount++;

    if (!isStreamerOnline) {
      setStreamState(true);
    }

    // Calculate approximate inter-frame latency
    statLatency.innerHTML = `${Math.round(frameInterval)} <small>ms</small>`;
  };

  h264Player.onError = (e) => {
    console.error('[H264] Player error:', e);
  };

  console.log(`[H264] Player initialized successfully (${h264Player.mode.toUpperCase()} Engine)`);
}

// ──────────────────────────── WebSocket Client ────────────────────────────

function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;

  quickWsUrl.textContent = wsUrl;
  console.log(`Connecting to WebSocket: ${wsUrl}`);

  ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer'; // Use ArrayBuffer for H.264 binary data

  ws.onopen = () => {
    console.log('[WS] Connected to streaming server');
    // Register as web viewer
    ws.send(JSON.stringify({ type: 'register', role: 'viewer' }));
  };

  ws.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      // Received Binary H.264 Data
      handleBinaryH264(event.data);
    } else {
      // Received JSON Control / Stats
      try {
        const msg = JSON.parse(event.data);
        handleJsonMessage(msg);
      } catch (err) {
        console.error('[WS] Failed to parse JSON:', err);
      }
    }
  };

  ws.onclose = () => {
    console.log('[WS] Disconnected. Reconnecting in 2s...');
    setStreamState(false);
    setTimeout(connectWebSocket, 2000);
  };

  ws.onerror = (err) => {
    console.error('[WS] Error:', err);
    ws.close();
  };
}

// ──────────────────────────── H.264 Frame Handling ────────────────────────────

function handleBinaryH264(buffer) {
  clientByteCount += buffer.byteLength;

  if (h264Player) {
    h264Player.processPacket(buffer);
  }
}

// ──────────────────────────── JSON Telemetry ────────────────────────────

function handleJsonMessage(msg) {
  if (msg.type === 'welcome' || msg.type === 'stats') {
    const data = msg.data || msg;

    if (typeof data.streamerConnected === 'boolean') {
      setStreamState(data.streamerConnected, data.streamerName);
    }

    if (data.viewersCount !== undefined) {
      viewerCountEl.textContent = data.viewersCount;
    }

    if (data.uptimeSeconds !== undefined) {
      sysUptime.textContent = formatSeconds(data.uptimeSeconds);
    }

    if (data.currentBitrateKbps !== undefined) {
      statBitrate.innerHTML = `${data.currentBitrateKbps} <small>Kbps</small>`;
      hudBitrate.textContent = `${data.currentBitrateKbps} Kbps`;
    }
  } else if (msg.type === 'streamer_status') {
    setStreamState(msg.connected, msg.name);
  } else if (msg.type === 'phone_record_status') {
    const data = msg.data;
    if (data.isRecording) {
      isPhoneRecording = true;
      btnPhoneRecord.classList.add('recording');
      btnPhoneRecordText.textContent = '⏹️ Dừng ghi Phone';
      hudPhoneRecTag.classList.remove('hidden');
      const sec = Math.floor((data.durationMs || 0) / 1000);
      phoneRecTimer.textContent = formatSeconds(sec);
    } else {
      isPhoneRecording = false;
      btnPhoneRecord.classList.remove('recording');
      btnPhoneRecordText.textContent = '⏺️ Ghi trên Phone';
      hudPhoneRecTag.classList.add('hidden');
      if (data.uri) {
        alert('🎉 Đã lưu video chất lượng gốc trực tiếp trên bộ nhớ điện thoại (thư mục Movies/CamStream)!');
      } else if (data.error) {
        alert('Lỗi ghi hình trên điện thoại: ' + data.error);
      }
    }
  } else if (msg.type === 'error') {
    alert(msg.message);
  }
}

function setStreamState(online, name = 'Android Camera') {
  isStreamerOnline = online;

  if (online) {
    streamStatusBadge.classList.add('live');
    streamStatusText.textContent = 'Trực tiếp';
    hudLiveTag.classList.remove('hidden');
    if (hudCodecTag) hudCodecTag.classList.remove('hidden');
    placeholderOverlay.classList.add('hidden');
    hudCameraName.textContent = name;
    sysStreamerName.textContent = name;
  } else {
    streamStatusBadge.classList.remove('live');
    streamStatusText.textContent = 'Offline';
    hudLiveTag.classList.add('hidden');
    if (hudCodecTag) hudCodecTag.classList.add('hidden');
    placeholderOverlay.classList.remove('hidden');
    hudFps.textContent = '0.0 FPS';
    statFps.textContent = '0.0';
    sysStreamerName.textContent = 'Chưa kết nối';

    // Reset H264 player on disconnect
    if (h264Player) {
      h264Player.destroy();
      initH264Player();
    }
  }
}

// ──────────────────────────── Client FPS Loop ────────────────────────────

setInterval(() => {
  const now = performance.now();
  const elapsedSec = (now - lastFpsCalcTime) / 1000;

  if (elapsedSec > 0 && isStreamerOnline) {
    const fps = (clientFrameCount / elapsedSec).toFixed(1);
    statFps.textContent = fps;
    hudFps.textContent = `${fps} FPS`;
    statTotalFrames.textContent = totalFramesReceived.toLocaleString();

    clientFrameCount = 0;
    clientByteCount = 0;
    lastFpsCalcTime = now;
  }
}, 1000);

// ──────────────────────────── Controls & Actions ────────────────────────────

// Remote Phone Recording Trigger
btnPhoneRecord.addEventListener('click', () => {
  if (!isStreamerOnline) {
    alert('Điện thoại chưa kết nối để thực hiện ghi hình!');
    return;
  }

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'command',
      action: 'toggle_record'
    }));
  }
});

// Snapshot - capture from canvas (which receives decoded H.264 frames)
btnSnapshot.addEventListener('click', () => {
  if (!isStreamerOnline) {
    alert('Camera chưa phát luồng!');
    return;
  }

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = canvas.width;
  tempCanvas.height = canvas.height;
  const tempCtx = tempCanvas.getContext('2d');

  if (isFlipped) {
    tempCtx.translate(tempCanvas.width, 0);
    tempCtx.scale(-1, 1);
  }
  tempCtx.filter = getComputedStyle(canvas).filter;
  tempCtx.drawImage(canvas, 0, 0);

  const link = document.createElement('a');
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  link.download = `CamStream_Snapshot_${dateStr}.jpg`;
  link.href = tempCanvas.toDataURL('image/jpeg', 0.95);
  link.click();
});

// Browser Recording via Canvas stream
btnRecord.addEventListener('click', () => {
  if (!isStreamerOnline && !isRecording) {
    alert('Camera chưa phát luồng để ghi hình!');
    return;
  }

  if (isRecording) {
    stopBrowserRecording();
  } else {
    startBrowserRecording();
  }
});

function startBrowserRecording() {
  try {
    const stream = canvas.captureStream(30);
    recordedChunks = [];

    const options = { mimeType: 'video/webm;codecs=vp9' };
    if (!MediaRecorder.isTypeSupported(options.mimeType)) {
      delete options.mimeType;
    }

    mediaRecorder = new MediaRecorder(stream, options);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        recordedChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.download = `CamStream_Record_${dateStr}.webm`;
      a.href = url;
      a.click();
      URL.revokeObjectURL(url);
    };

    mediaRecorder.start(1000);
    isRecording = true;
    btnRecord.classList.add('recording');
    btnRecordText.textContent = 'Dừng Ghi';
    hudRecTag.classList.remove('hidden');

    recordStartTime = Date.now();
    recordTimerInterval = setInterval(updateRecTimer, 1000);
    updateRecTimer();
  } catch (err) {
    console.error('Recording error:', err);
    alert('Trình duyệt của bạn không hỗ trợ ghi hình Canvas trực tiếp: ' + err.message);
  }
}

function stopBrowserRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  isRecording = false;
  btnRecord.classList.remove('recording');
  btnRecordText.textContent = 'Ghi Web';
  hudRecTag.classList.add('hidden');
  clearInterval(recordTimerInterval);
}

function updateRecTimer() {
  const elapsedSec = Math.floor((Date.now() - recordStartTime) / 1000);
  recTimer.textContent = formatSeconds(elapsedSec);
}

// Flip Horizontal
btnFlip.addEventListener('click', () => {
  isFlipped = !isFlipped;
  canvas.classList.toggle('flipped', isFlipped);
  imgFallback.classList.toggle('flipped', isFlipped);
  const streamVideo = document.getElementById('streamVideo');
  if (streamVideo) streamVideo.classList.toggle('flipped', isFlipped);
  btnFlip.classList.toggle('active', isFlipped);
});

// Grid Toggle
btnGrid.addEventListener('click', () => {
  gridOverlay.classList.toggle('hidden');
  btnGrid.classList.toggle('active', !gridOverlay.classList.contains('hidden'));
});

// Filter Tray Toggle
btnFilters.addEventListener('click', () => {
  filterTray.classList.toggle('hidden');
  btnFilters.classList.toggle('active', !filterTray.classList.contains('hidden'));
});

// Fullscreen
btnFullscreen.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    videoContainer.requestFullscreen().catch(err => console.error(err));
  } else {
    document.exitFullscreen();
  }
});

// Filter Adjustments
function applyFilters() {
  const filterStr = `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturate}%) ${filters.customCss}`;
  canvas.style.filter = filterStr;
  imgFallback.style.filter = filterStr;
  const streamVideo = document.getElementById('streamVideo');
  if (streamVideo) streamVideo.style.filter = filterStr;
}

sliderBrightness.addEventListener('input', (e) => {
  filters.brightness = e.target.value;
  valBrightness.textContent = `${filters.brightness}%`;
  applyFilters();
});

sliderContrast.addEventListener('input', (e) => {
  filters.contrast = e.target.value;
  valContrast.textContent = `${filters.contrast}%`;
  applyFilters();
});

sliderSaturate.addEventListener('input', (e) => {
  filters.saturate = e.target.value;
  valSaturate.textContent = `${filters.saturate}%`;
  applyFilters();
});

presetButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    presetButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    const preset = btn.dataset.preset;
    if (preset === 'normal') {
      filters.brightness = 100;
      filters.contrast = 100;
      filters.saturate = 100;
      filters.customCss = '';
    } else if (preset === 'night') {
      filters.brightness = 120;
      filters.contrast = 130;
      filters.saturate = 150;
      filters.customCss = 'hue-rotate(90deg) sepia(50%)';
    } else if (preset === 'bw') {
      filters.brightness = 100;
      filters.contrast = 120;
      filters.saturate = 0;
      filters.customCss = 'grayscale(100%)';
    } else if (preset === 'invert') {
      filters.brightness = 100;
      filters.contrast = 100;
      filters.saturate = 100;
      filters.customCss = 'invert(100%)';
    }

    sliderBrightness.value = filters.brightness;
    sliderContrast.value = filters.contrast;
    sliderSaturate.value = filters.saturate;
    valBrightness.textContent = `${filters.brightness}%`;
    valContrast.textContent = `${filters.contrast}%`;
    valSaturate.textContent = `${filters.saturate}%`;
    applyFilters();
  });
});

// ──────────────────────────── Modals & Network Info ────────────────────────────

btnHelp.addEventListener('click', () => helpModal.classList.remove('hidden'));
btnCloseHelp.addEventListener('click', () => helpModal.classList.add('hidden'));
btnConfirmHelp.addEventListener('click', () => helpModal.classList.add('hidden'));
helpModal.addEventListener('click', (e) => {
  if (e.target === helpModal) helpModal.classList.add('hidden');
});

btnCopyUrl.addEventListener('click', () => {
  navigator.clipboard.writeText(quickWsUrl.textContent).then(() => {
    btnCopyUrl.textContent = '✓ Đã copy';
    setTimeout(() => { btnCopyUrl.textContent = '📋 Copy'; }, 2000);
  });
});

// Fetch LAN IP addresses from server API
async function fetchServerStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();

    if (data.localIps && data.localIps.length > 0) {
      ipListEl.innerHTML = '';
      data.localIps.forEach((ip) => {
        const item = document.createElement('div');
        item.className = 'ip-item';
        item.innerHTML = `
          <div>
            <div class="ip-label">${ip.name}</div>
            <div class="ip-url">ws://${ip.address}:${data.port}</div>
          </div>
          <button class="btn-copy" onclick="navigator.clipboard.writeText('ws://${ip.address}:${data.port}')">Copy</button>
        `;
        ipListEl.appendChild(item);
      });

      // Update default quick WS url with first LAN IP
      const firstLan = data.localIps.find(i => i.name.toLowerCase().includes('wi-fi') || i.name.toLowerCase().includes('wlan')) || data.localIps[0];
      if (firstLan) {
        quickWsUrl.textContent = `ws://${firstLan.address}:${data.port}`;
      }
    }
  } catch (err) {
    console.error('Failed to fetch server status:', err);
    ipListEl.innerHTML = '<div class="ip-item">ws://localhost:3000</div>';
  }
}

function formatSeconds(sec) {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

// Initialize
initH264Player();
fetchServerStatus();
connectWebSocket();
