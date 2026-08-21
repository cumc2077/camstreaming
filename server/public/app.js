/**
 * BoatCam Cockpit FPV - Unified RC Boat & Camera Live Dashboard
 * Integrates Leaflet GPS Map, PS4 Gamepad Controller, H.264 Live Video Player,
 * and Remote Phone Camera Management.
 */

// ──────────────────────────── 1. Binary Protocol Constants ────────────────────────────
const OP_CONTROL  = 0x01;  // 5 bytes: [0x01, throttle_hi, throttle_lo, steer_hi, steer_lo]
const OP_TRIM     = 0x02;  // 3 bytes: [0x02, trim_hi, trim_lo]
const OP_PING     = 0x03;  // 5 bytes: [0x03, ts3, ts2, ts1, ts0]
const OP_PONG     = 0x04;  // 5 bytes: [0x04, ts3, ts2, ts1, ts0]
const OP_GPS      = 0x05;  // 9 bytes: [0x05, lat_i32, lng_i32]
const OP_REGISTER = 0x10;  // 2 bytes: [0x10, role_u8]

const ROLE_ESP32 = 0x01;
const ROLE_WEB   = 0x02;

// ──────────────────────────── 2. DOM Elements ────────────────────────────
// Status Dots & Pills
const dotServer = document.getElementById('dotServer');
const dotEsp32 = document.getElementById('dotEsp32');
const dotCamera = document.getElementById('dotCamera');
const dotGamepad = document.getElementById('dotGamepad');

// Layout Buttons
const btnLayoutPipVideo = document.getElementById('btnLayoutPipVideo');
const btnLayoutPipMap = document.getElementById('btnLayoutPipMap');
const btnLayoutSplit = document.getElementById('btnLayoutSplit');
const btnPipExpandVideo = document.getElementById('btnPipExpandVideo');
const btnPipExpandMap = document.getElementById('btnPipExpandMap');

// Video Player & HUD
const streamCanvas = document.getElementById('streamCanvas');
const streamVideo = document.getElementById('streamVideo');
const cameraOfflineOverlay = document.getElementById('cameraOfflineOverlay');
const quickWsUrl = document.getElementById('quickWsUrl');
const btnCopyQuickWs = document.getElementById('btnCopyQuickWs');
const hudLiveTag = document.getElementById('hudLiveTag');
const hudPhoneRecTag = document.getElementById('hudPhoneRecTag');
const phoneRecTimer = document.getElementById('phoneRecTimer');
const hudWebRecTag = document.getElementById('hudWebRecTag');
const webRecTimer = document.getElementById('webRecTimer');
const hudResolution = document.getElementById('hudResolution');
const hudFps = document.getElementById('hudFps');
const hudBitrate = document.getElementById('hudBitrate');
const hudCameraName = document.getElementById('hudCameraName');

// Camera Controls
const btnPhoneRecord = document.getElementById('btnPhoneRecord');
const btnPhoneRecordText = document.getElementById('btnPhoneRecordText');
const btnWebRecord = document.getElementById('btnWebRecord');
const btnWebRecordText = document.getElementById('btnWebRecordText');
const btnSnapshot = document.getElementById('btnSnapshot');
const btnToggleFlash = document.getElementById('btnToggleFlash');
const btnFlipCamera = document.getElementById('btnFlipCamera');
const btnFilters = document.getElementById('btnFilters');
const btnFullscreen = document.getElementById('btnFullscreen');
const filterPanel = document.getElementById('filterPanel');
const sliderBrightness = document.getElementById('sliderBrightness');
const sliderContrast = document.getElementById('sliderContrast');
const sliderSaturate = document.getElementById('sliderSaturate');
const valBrightness = document.getElementById('valBrightness');
const valContrast = document.getElementById('valContrast');
const valSaturate = document.getElementById('valSaturate');
const presetButtons = document.querySelectorAll('.btn-preset');

// Map Controls
const btnCenterBoat = document.getElementById('btnCenterBoat');
const btnSetHome = document.getElementById('btnSetHome');
const btnClearTrail = document.getElementById('btnClearTrail');

// Telemetry & Control Actions
const itemGps = document.getElementById('itemGps');
const gpsValue = document.getElementById('gpsValue');
const distanceValue = document.getElementById('distanceValue');
const pingValue = document.getElementById('pingValue');
const rcThrottleValue = document.getElementById('rcThrottleValue');
const rcSteeringValue = document.getElementById('rcSteeringValue');
const steeringTrimValue = document.getElementById('steeringTrimValue');
const btnTrimMinus = document.getElementById('btnTrimMinus');
const btnTrimPlus = document.getElementById('btnTrimPlus');
const btnTrimReset = document.getElementById('btnTrimReset');
const btnEmergencyStop = document.getElementById('btnEmergencyStop');

// Modal Info
const infoModal = document.getElementById('infoModal');
const btnInfoModal = document.getElementById('btnInfoModal');
const btnCloseModal = document.getElementById('btnCloseModal');
const btnConfirmModal = document.getElementById('btnConfirmModal');
const ipAddressList = document.getElementById('ipAddressList');

// ──────────────────────────── 3. State Variables ────────────────────────────
let ws = null;
let h264Player = null;

// Telemetry & Rate tracking
let clientFrameCount = 0;
let clientByteCount = 0;
let lastFpsCalcTime = performance.now();
let lastLatencyCalc = 0;
let isFlashActive = false;
let isPhoneRecording = false;
let isWebRecording = false;
let mediaRecorder = null;
let recordedChunks = [];
let webRecTimerInterval = null;
let webRecStartTime = 0;

// Boat Steering Trim
const TRIM_STORAGE_KEY = 'boat-steering-trim-us';
const STEERING_TRIM_STEP_US = 5;
const STEERING_TRIM_MIN_US = -200;
const STEERING_TRIM_MAX_US = 200;
let steeringTrimUs = Number(localStorage.getItem(TRIM_STORAGE_KEY)) || 0;

// Pre-allocated buffers for low-latency transmission
const controlBuf = new ArrayBuffer(5);
const controlView = new DataView(controlBuf);
controlView.setUint8(0, OP_CONTROL);

const trimBuf = new ArrayBuffer(3);
const trimView = new DataView(trimBuf);
trimView.setUint8(0, OP_TRIM);

const pingBuf = new ArrayBuffer(5);
const pingView = new DataView(pingBuf);
pingView.setUint8(0, OP_PING);

// Gamepad & Control State
let gamepadIdx = null;
let controlTimerId = null;
let lastSentThrottle = null;
let lastSentSteering = null;
let lastControlSentAt = 0;
let displayThrottle = 1000;
let displaySteering = 1500;
const CONTROL_KEEPALIVE_MS = 40;
const CONTROL_CHANGE_THRESHOLD = 1;
const MAX_WS_BUFFERED_BYTES = 128;

// Map & GPS State
let map = null;
let boatMarker = null;
let homeMarker = null;
let homeLatLng = null;
let currentLatLng = null;
let boatTrailPolyline = null;
let boatTrailPoints = [];
let homeLinePolyline = null;
let lockBoatView = true;

// ──────────────────────────── 4. H.264 Player Setup ────────────────────────────
function initH264Player() {
  if (!H264Player.isSupported()) {
    console.warn('[H264] WebCodecs/MSE not supported in this browser.');
    return;
  }

  h264Player = new H264Player(streamCanvas, streamVideo);

  h264Player.onResolutionDetected = (width, height) => {
    hudResolution.textContent = `${width} × ${height}`;
    applyVideoFilters();
  };

  h264Player.onFrameDecoded = () => {
    clientFrameCount++;
    const now = performance.now();
    const elapsed = (now - lastFpsCalcTime) / 1000;

    if (elapsed >= 1.0) {
      const fps = Math.round((clientFrameCount / elapsed) * 10) / 10;
      const kbps = Math.round((clientByteCount * 8) / (elapsed * 1000));
      
      hudFps.textContent = `${fps.toFixed(1)} FPS`;
      hudBitrate.textContent = `${kbps} Kbps`;

      clientFrameCount = 0;
      clientByteCount = 0;
      lastFpsCalcTime = now;
    }
  };

  console.log('[H264] Player Initialized');
}

// ──────────────────────────── 5. WebSocket Connection ────────────────────────────
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  quickWsUrl.textContent = wsUrl;

  ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  ws.onopen = () => {
    console.log('[WS] Connected to Server');
    dotServer.className = 'indicator active';

    // 1. Register as Web Client in binary protocol: [0x10, 0x02]
    const regBuf = new Uint8Array([OP_REGISTER, ROLE_WEB]);
    ws.send(regBuf.buffer);

    // 2. Also register via JSON for streamer command routing
    ws.send(JSON.stringify({ type: 'register', role: 'viewer' }));

    // Send saved steering trim
    sendSteeringTrim();
  };

  ws.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      const buffer = event.data;
      if (buffer.byteLength < 2) return;

      const view = new DataView(buffer);
      const firstByte = view.getUint8(0);

      // ── ESP32 Pong (5 bytes) ──
      if (firstByte === OP_PONG && buffer.byteLength === 5) {
        const sentTimestamp = view.getUint32(1, false);
        const now = Date.now() >>> 0;
        const latency = (now - sentTimestamp) >>> 0;
        pingValue.innerHTML = `${latency} <small>ms</small>`;
        return;
      }

      // ── ESP32 GPS (9 bytes) ──
      if (firstByte === OP_GPS && buffer.byteLength === 9) {
        const lat = view.getInt32(1, false) / 1e6;
        const lng = view.getInt32(5, false) / 1e6;
        updateGpsLocation(lat, lng);
        return;
      }

      // ── Phone H.264 Video Stream (0x01 config or 0x02 frame) ──
      if (firstByte === 0x01 || firstByte === 0x02) {
        clientByteCount += buffer.byteLength;
        if (h264Player) {
          h264Player.processPacket(buffer);
        }
        setCameraOnline(true);
        return;
      }

    } else {
      // ── JSON Messages ──
      try {
        const msg = JSON.parse(event.data);
        handleJsonMessage(msg);
      } catch (e) {
        console.error('[WS] JSON parse error:', e);
      }
    }
  };

  ws.onclose = () => {
    console.log('[WS] Disconnected. Reconnecting in 2s...');
    dotServer.className = 'indicator';
    dotEsp32.className = 'indicator';
    setCameraOnline(false);
    setTimeout(connectWebSocket, 2000);
  };

  ws.onerror = (err) => {
    console.error('[WS] Error:', err);
    ws.close();
  };
}

function handleJsonMessage(msg) {
  if (msg.type === 'welcome' || msg.type === 'stats') {
    const data = msg.data || msg;

    if (typeof data.esp32Connected === 'boolean') {
      dotEsp32.className = `indicator ${data.esp32Connected ? 'active' : ''}`;
    }

    if (typeof data.streamerConnected === 'boolean') {
      setCameraOnline(data.streamerConnected, data.streamerName);
    }
  } else if (msg.type === 'esp32_status') {
    dotEsp32.className = `indicator ${msg.connected ? 'active' : ''}`;
  } else if (msg.type === 'streamer_status') {
    setCameraOnline(msg.connected, msg.name);
  } else if (msg.type === 'phone_record_status') {
    const rec = msg.data;
    if (rec.isRecording) {
      isPhoneRecording = true;
      btnPhoneRecord.classList.add('recording');
      btnPhoneRecordText.textContent = 'Dừng Phone';
      hudPhoneRecTag.classList.remove('hidden');
      const sec = Math.floor((rec.durationMs || 0) / 1000);
      phoneRecTimer.textContent = formatSeconds(sec);
    } else {
      isPhoneRecording = false;
      btnPhoneRecord.classList.remove('recording');
      btnPhoneRecordText.textContent = 'Ghi Phone';
      hudPhoneRecTag.classList.add('hidden');
      if (rec.uri) {
        alert('🎉 Đã lưu video chất lượng gốc trực tiếp trên bộ nhớ điện thoại (thư mục Movies/CamStream)!');
      } else if (rec.error) {
        alert('Lỗi ghi hình trên điện thoại: ' + rec.error);
      }
    }
  } else if (msg.type === 'error') {
    alert(msg.message);
  }
}

function setCameraOnline(online, name = 'Android Camera') {
  if (online) {
    dotCamera.className = 'indicator active';
    cameraOfflineOverlay.classList.add('hidden');
    hudLiveTag.classList.remove('hidden');
    hudCameraName.textContent = name;
  } else {
    dotCamera.className = 'indicator';
    cameraOfflineOverlay.classList.remove('hidden');
    hudLiveTag.classList.add('hidden');
  }
}

// Ping interval â€” measure round-trip latency to ESP32 every 500ms
setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512) {
    pingView.setUint32(1, Date.now() >>> 0, false);
    ws.send(pingBuf);
  }
}, 500);

// ──────────────────────────── 6. Leaflet GPS Satellite Map ────────────────────────────
function initLeafletMap() {
  map = L.map('map', { zoomControl: false }).setView([16.82, 107.19], 15);

  L.tileLayer('http://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    maxZoom: 20,
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: '© Google Satellite'
  }).addTo(map);

  const boatIcon = L.divIcon({
    className: 'boat-blue-dot',
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });

  boatMarker = L.marker([16.82, 107.19], { icon: boatIcon }).addTo(map);

  boatTrailPolyline = L.polyline([], {
    color: '#06b6d4',
    weight: 3,
    opacity: 0.85,
    dashArray: '4, 4'
  }).addTo(map);

  homeLinePolyline = L.polyline([], {
    color: '#f59e0b',
    weight: 2,
    opacity: 0.7,
    dashArray: '6, 6'
  }).addTo(map);
}

function updateGpsLocation(lat, lng) {
  currentLatLng = L.latLng(lat, lng);
  gpsValue.innerText = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (!boatMarker) {
    initLeafletMap();
  }

  boatMarker.setLatLng(currentLatLng);

  // Add to track trail
  boatTrailPoints.push(currentLatLng);
  if (boatTrailPoints.length > 500) boatTrailPoints.shift();
  boatTrailPolyline.setLatLngs(boatTrailPoints);

  // Calculate distance to Home Point
  if (homeLatLng) {
    const dist = currentLatLng.distanceTo(homeLatLng);
    distanceValue.innerHTML = `${dist.toFixed(0)} <small>m</small>`;
    homeLinePolyline.setLatLngs([homeLatLng, currentLatLng]);
  }

  if (lockBoatView) {
    map.panTo(currentLatLng, { animate: true, duration: 0.5 });
  }
}

btnSetHome.addEventListener('click', () => {
  if (!currentLatLng) {
    alert('Chưa nhận được tọa độ GPS từ ESP32!');
    return;
  }

  homeLatLng = currentLatLng;

  if (!homeMarker) {
    homeMarker = L.circleMarker(homeLatLng, {
      color: '#f59e0b',
      fillColor: '#f59e0b',
      fillOpacity: 0.9,
      radius: 7
    }).addTo(map);
  } else {
    homeMarker.setLatLng(homeLatLng);
  }

  homeLinePolyline.setLatLngs([homeLatLng, currentLatLng]);
  alert(`🎯 Đã lưu Home Point: ${homeLatLng.lat.toFixed(5)}, ${homeLatLng.lng.toFixed(5)}`);
});

btnCenterBoat.addEventListener('click', () => {
  lockBoatView = !lockBoatView;
  btnCenterBoat.style.background = lockBoatView ? 'var(--accent-cyan)' : '';
  btnCenterBoat.style.color = lockBoatView ? '#000' : '';
  if (currentLatLng) {
    map.setView(currentLatLng, 17);
  }
});

btnClearTrail.addEventListener('click', () => {
  boatTrailPoints = [];
  boatTrailPolyline.setLatLngs([]);
});

itemGps.addEventListener('click', () => {
  if (currentLatLng) {
    navigator.clipboard.writeText(`${currentLatLng.lat},${currentLatLng.lng}`);
    alert('📋 Đã sao chép tọa độ GPS vào bộ nhớ tạm!');
  }
});

// ──────────────────────────── 7. PS4 Gamepad & Keyboard Control ────────────────────────────
function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function mapRange(x, inMin, inMax, outMin, outMax) {
  return (x - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}

function formatTrim(val) {
  return `${val >= 0 ? '+' : ''}${val} µs`;
}

function renderSteeringTrim() {
  steeringTrimValue.innerText = formatTrim(steeringTrimUs);
  btnTrimMinus.disabled = steeringTrimUs <= STEERING_TRIM_MIN_US;
  btnTrimPlus.disabled = steeringTrimUs >= STEERING_TRIM_MAX_US;
}

function sendSteeringTrim() {
  if (ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
    trimView.setInt16(1, steeringTrimUs, false);
    ws.send(trimBuf);
  }
}

function setSteeringTrim(val) {
  steeringTrimUs = clamp(Math.round(val), STEERING_TRIM_MIN_US, STEERING_TRIM_MAX_US);
  localStorage.setItem(TRIM_STORAGE_KEY, String(steeringTrimUs));
  renderSteeringTrim();
  sendSteeringTrim();
}

btnTrimMinus.addEventListener('click', () => setSteeringTrim(steeringTrimUs - STEERING_TRIM_STEP_US));
btnTrimPlus.addEventListener('click', () => setSteeringTrim(steeringTrimUs + STEERING_TRIM_STEP_US));
btnTrimReset.addEventListener('click', () => setSteeringTrim(0));

function shouldSendControl(throttle, steering, now) {
  if (lastSentThrottle === null || lastSentSteering === null) return true;
  const throttleChanged = Math.abs(throttle - lastSentThrottle) >= CONTROL_CHANGE_THRESHOLD;
  const steeringChanged = Math.abs(steering - lastSentSteering) >= CONTROL_CHANGE_THRESHOLD;
  const keepaliveDue = now - lastControlSentAt >= CONTROL_KEEPALIVE_MS;
  return throttleChanged || steeringChanged || keepaliveDue;
}

function sendControlPacket(throttle, steering, force = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
    return;
  }

  const now = performance.now();
  if (!force && !shouldSendControl(throttle, steering, now)) {
    return;
  }

  controlView.setUint16(1, throttle, false);
  controlView.setUint16(3, steering, false);
  ws.send(controlBuf);
  lastSentThrottle = throttle;
  lastSentSteering = steering;
  lastControlSentAt = now;
}

window.addEventListener('gamepadconnected', (e) => {
  gamepadIdx = e.gamepad.index;
  dotGamepad.className = 'indicator active';
  lastSentThrottle = null;
  lastSentSteering = null;
  lastControlSentAt = 0;

  if (controlTimerId === null) {
    controlTimerId = setInterval(pollGamepadControl, 15);
  }
  console.log(`🎮 Gamepad connected: ${e.gamepad.id}`);
});

window.addEventListener('gamepaddisconnected', (e) => {
  if (e.gamepad.index === gamepadIdx) {
    sendControlPacket(1000, 1500, true);
    gamepadIdx = null;
    dotGamepad.className = 'indicator';
    clearInterval(controlTimerId);
    controlTimerId = null;
    console.log('🎮 Gamepad disconnected');
  }
});

function pollGamepadControl() {
  if (gamepadIdx === null) return;
  const gp = navigator.getGamepads()[gamepadIdx];
  if (!gp) return;

  // L2 trigger is button[6], Right stick X is axes[2]
  const l2Raw = gp.buttons[6] ? gp.buttons[6].value : 0;
  const rxRaw = gp.axes[2] !== undefined ? gp.axes[2] : (gp.axes[0] || 0);

  const rcThrottle = Math.round(mapRange(l2Raw, 0, 1, 1000, 2000));
  const rcSteering = Math.round(mapRange(rxRaw, -1, 1, 1000, 2000));

  displayThrottle = rcThrottle;
  displaySteering = rcSteering;
  sendControlPacket(rcThrottle, rcSteering);
}

// Keyboard Controls (W/S/A/D/Space)
let keyThrottle = 1000;
let keySteering = 1500;
let isUsingKeyboard = false;

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  const key = e.key.toLowerCase();
  if (key === 'w') {
    keyThrottle = Math.min(2000, keyThrottle + 50);
    isUsingKeyboard = true;
  } else if (key === 's') {
    keyThrottle = Math.max(1000, keyThrottle - 50);
    isUsingKeyboard = true;
  } else if (key === 'a') {
    keySteering = 1200;
    isUsingKeyboard = true;
  } else if (key === 'd') {
    keySteering = 1800;
    isUsingKeyboard = true;
  } else if (key === ' ' || key === 'spacebar') {
    keyThrottle = 1000;
    keySteering = 1500;
    isUsingKeyboard = true;
    sendControlPacket(1000, 1500, true);
  } else if (key === 'h') {
    btnSetHome.click();
  }

  if (isUsingKeyboard && gamepadIdx === null) {
    displayThrottle = keyThrottle;
    displaySteering = keySteering;
    sendControlPacket(keyThrottle, keySteering);
  }
});

window.addEventListener('keyup', (e) => {
  const key = e.key.toLowerCase();
  if (key === 'a' || key === 'd') {
    keySteering = 1500;
    if (isUsingKeyboard && gamepadIdx === null) {
      displaySteering = keySteering;
      sendControlPacket(keyThrottle, keySteering);
    }
  }
});

btnEmergencyStop.addEventListener('click', () => {
  keyThrottle = 1000;
  keySteering = 1500;
  displayThrottle = 1000;
  displaySteering = 1500;
  sendControlPacket(1000, 1500, true);
});

// Telemetry Display loop
function telemetryDisplayLoop() {
  rcThrottleValue.innerHTML = `${displayThrottle} <small>µs</small>`;
  rcSteeringValue.innerHTML = `${displaySteering} <small>µs</small>`;
  requestAnimationFrame(telemetryDisplayLoop);
}
requestAnimationFrame(telemetryDisplayLoop);

// ──────────────────────────── 8. Camera Controls & Filters ────────────────────────────
btnToggleFlash.addEventListener('click', () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  isFlashActive = !isFlashActive;
  btnToggleFlash.classList.toggle('active', isFlashActive);
  ws.send(JSON.stringify({ type: 'command', action: 'toggle_flash' }));
});

btnFlipCamera.addEventListener('click', () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'command', action: 'switch_camera' }));
});

btnPhoneRecord.addEventListener('click', () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const action = isPhoneRecording ? 'stop_record' : 'start_record';
  ws.send(JSON.stringify({ type: 'command', action: action }));
});

btnSnapshot.addEventListener('click', () => {
  const target = streamCanvas.width > 0 ? streamCanvas : streamVideo;
  if (!target) return;

  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = target.videoWidth || target.width || 1920;
  snapCanvas.height = target.videoHeight || target.height || 1080;
  const snapCtx = snapCanvas.getContext('2d');
  snapCtx.filter = getComputedStyle(target).filter;
  snapCtx.drawImage(target, 0, 0, snapCanvas.width, snapCanvas.height);

  const a = document.createElement('a');
  a.href = snapCanvas.toDataURL('image/png');
  a.download = `BoatCam_Snapshot_${Date.now()}.png`;
  a.click();
});

btnWebRecord.addEventListener('click', () => {
  if (!isWebRecording) {
    startWebRecording();
  } else {
    stopWebRecording();
  }
});

function startWebRecording() {
  const stream = streamCanvas.captureStream(30);
  recordedChunks = [];
  mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

  mediaRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) recordedChunks.push(e.data);
  };

  mediaRecorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BoatCam_WebRec_${Date.now()}.webm`;
    a.click();
  };

  mediaRecorder.start(1000);
  isWebRecording = true;
  btnWebRecordText.textContent = 'Dừng Web';
  hudWebRecTag.classList.remove('hidden');
  webRecStartTime = Date.now();
  webRecTimerInterval = setInterval(() => {
    const sec = Math.floor((Date.now() - webRecStartTime) / 1000);
    webRecTimer.textContent = formatSeconds(sec);
  }, 1000);
}

function stopWebRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  isWebRecording = false;
  btnWebRecordText.textContent = 'Ghi Web';
  hudWebRecTag.classList.add('hidden');
  clearInterval(webRecTimerInterval);
}

// Filters & Presets
btnFilters.addEventListener('click', () => {
  filterPanel.classList.toggle('hidden');
});

function applyVideoFilters() {
  const b = sliderBrightness.value;
  const c = sliderContrast.value;
  const s = sliderSaturate.value;
  valBrightness.textContent = `${b}%`;
  valContrast.textContent = `${c}%`;
  valSaturate.textContent = `${s}%`;

  const filterString = `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
  streamCanvas.style.filter = filterString;
  streamVideo.style.filter = filterString;
}

sliderBrightness.addEventListener('input', applyVideoFilters);
sliderContrast.addEventListener('input', applyVideoFilters);
sliderSaturate.addEventListener('input', applyVideoFilters);

presetButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    presetButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const preset = btn.dataset.preset;

    if (preset === 'normal') {
      sliderBrightness.value = 100;
      sliderContrast.value = 100;
      sliderSaturate.value = 100;
    } else if (preset === 'night') {
      sliderBrightness.value = 160;
      sliderContrast.value = 140;
      sliderSaturate.value = 40;
    } else if (preset === 'bw') {
      sliderBrightness.value = 100;
      sliderContrast.value = 120;
      sliderSaturate.value = 0;
    } else if (preset === 'invert') {
      sliderBrightness.value = 100;
      sliderContrast.value = 100;
      sliderSaturate.value = 100;
      streamCanvas.style.filter = 'invert(100%)';
      streamVideo.style.filter = 'invert(100%)';
      return;
    }
    applyVideoFilters();
  });
});

btnFullscreen.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => console.error(err));
  } else {
    document.exitFullscreen();
  }
});

// ──────────────────────────── 9. Layout Management ────────────────────────────
function setLayout(layoutClass) {
  document.body.className = layoutClass;
  btnLayoutPipVideo.classList.toggle('active', layoutClass === 'layout-pip-video');
  btnLayoutPipMap.classList.toggle('active', layoutClass === 'layout-pip-map');
  btnLayoutSplit.classList.toggle('active', layoutClass === 'layout-split');

  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 400);
}

btnLayoutPipVideo.addEventListener('click', () => setLayout('layout-pip-video'));
btnLayoutPipMap.addEventListener('click', () => setLayout('layout-pip-map'));
btnLayoutSplit.addEventListener('click', () => setLayout('layout-split'));
btnPipExpandVideo.addEventListener('click', () => setLayout('layout-pip-video'));
btnPipExpandMap.addEventListener('click', () => setLayout('layout-pip-map'));

// ──────────────────────────── 10. Info Modal & LAN IPs ────────────────────────────
async function loadNetworkInfo() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    ipAddressList.innerHTML = '';

    if (data.localIps && data.localIps.length > 0) {
      data.localIps.forEach(ip => {
        const row = document.createElement('div');
        row.className = 'ip-card-item';
        row.innerHTML = `
          <span>${ip.name}:</span>
          <code>ws://${ip.address}:${data.port}</code>
        `;
        ipAddressList.appendChild(row);
      });
    } else {
      ipAddressList.innerHTML = `<div class="ip-row">ws://localhost:${data.port}</div>`;
    }
  } catch (err) {
    console.warn('Failed to load status API:', err);
  }
}

btnInfoModal.addEventListener('click', () => {
  infoModal.classList.remove('hidden');
  loadNetworkInfo();
});

btnCloseModal.addEventListener('click', () => infoModal.classList.add('hidden'));
btnConfirmModal.addEventListener('click', () => infoModal.classList.add('hidden'));

btnCopyQuickWs.addEventListener('click', () => {
  navigator.clipboard.writeText(quickWsUrl.textContent);
  alert('📋 Đã sao chép WebSocket URL!');
});

function formatSeconds(sec) {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ──────────────────────────── Initialization ────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initH264Player();
  initLeafletMap();
  connectWebSocket();
  renderSteeringTrim();
});
