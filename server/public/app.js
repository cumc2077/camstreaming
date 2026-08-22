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

// Mobile & Language Controls
const btnToggleCockpit = document.getElementById('btnToggleCockpit');
const btnTopFullscreen = document.getElementById('btnTopFullscreen');
const btnLangToggle = document.getElementById('btnLangToggle');
const langLabel = document.getElementById('langLabel');

// i18n DOM Element References
const txtLayoutFpv = document.getElementById('txtLayoutFpv');
const txtLayoutMap = document.getElementById('txtLayoutMap');
const txtLayoutSplit = document.getElementById('txtLayoutSplit');
const txtOfflineWait = document.getElementById('txtOfflineWait');
const txtOfflineDesc = document.getElementById('txtOfflineDesc');
const lblBrightness = document.getElementById('lblBrightness');
const lblContrast = document.getElementById('lblContrast');
const lblSaturate = document.getElementById('lblSaturate');
const presetNormal = document.getElementById('presetNormal');
const presetNight = document.getElementById('presetNight');
const presetBw = document.getElementById('presetBw');
const presetInvert = document.getElementById('presetInvert');
const txtMapLock = document.getElementById('txtMapLock');
const txtMapHome = document.getElementById('txtMapHome');
const txtMapClear = document.getElementById('txtMapClear');
const lblGps = document.getElementById('lblGps');
const lblHomeDist = document.getElementById('lblHomeDist');
const lblPing = document.getElementById('lblPing');
const lblThrottle = document.getElementById('lblThrottle');
const lblSteering = document.getElementById('lblSteering');
const lblTrim = document.getElementById('lblTrim');
const txtModalTitle = document.getElementById('txtModalTitle');
const txtModalSecApp = document.getElementById('txtModalSecApp');
const txtModalAppDesc = document.getElementById('txtModalAppDesc');
const txtModalSecGuide = document.getElementById('txtModalSecGuide');
const txtGuidePad = document.getElementById('txtGuidePad');
const txtGuideKb = document.getElementById('txtGuideKb');
const txtGuideCam = document.getElementById('txtGuideCam');

// Modal Info
const infoModal = document.getElementById('infoModal');
const btnInfoModal = document.getElementById('btnInfoModal');
const btnCloseModal = document.getElementById('btnCloseModal');
const btnConfirmModal = document.getElementById('btnConfirmModal');
const ipAddressList = document.getElementById('ipAddressList');

// ──────────────────────────── 2.5. Internationalization (i18n) ────────────────────────────
const I18N = {
  vi: {
    page_title: 'BoatCam Cockpit FPV - Thuyền RC & Camera',
    srv_title: 'Server WebSocket',
    esp_title: 'ESP32 Điều khiển Thuyền & GPS',
    cam_title: 'Camera H.264 Android',
    pad_title: 'Tay cầm Gamepad/PS4',
    
    layout_fpv: 'FPV',
    layout_fpv_title: 'Camera FPV Chính',
    layout_map: 'Bản đồ',
    layout_map_title: 'Bản đồ GPS Chính',
    layout_split: 'Chia đôi',
    layout_split_title: 'Chia đôi màn hình',
    toggle_cockpit_title: 'Ẩn/Hiện Bảng chỉ số',
    fullscreen_title: 'Toàn màn hình',
    exit_fullscreen_title: 'Thoát toàn màn hình',
    lang_toggle_title: 'Chuyển sang Tiếng Anh (English)',
    info_modal_title: 'Thông tin kết nối & Trợ giúp',

    offline_wait: 'Đang chờ luồng Camera FPV...',
    offline_desc: 'Mở app <strong>CamStream</strong> trên điện thoại và bấm <strong>Stream</strong>',
    copy_btn: '📋 Copy',
    copied_alert: '📋 Đã sao chép WebSocket URL!',
    copy_failed: '⚠️ Không sao chép được, hãy copy thủ công',

    rec_phone_start: 'Ghi Phone',
    rec_phone_stop: 'Dừng Phone',
    rec_phone_title: 'Ghi video MP4 gốc trên điện thoại',
    rec_web_start: 'Ghi Web',
    rec_web_stop: 'Dừng Web',
    rec_web_title: 'Ghi video WebM trên trình duyệt',
    snap_title: 'Chụp ảnh khung hình',
    flash_title: 'Đèn Flash điện thoại',
    flip_title: 'Đổi camera trước/sau',
    filter_title: 'Bộ lọc màu FPV',
    fs_cam_title: 'Toàn màn hình FPV',

    filter_bright: 'Độ sáng',
    filter_contrast: 'Độ tương phản',
    filter_saturate: 'Độ bão hòa',
    preset_normal: 'Chuẩn',
    preset_night: 'Night',
    preset_bw: 'B&W',
    preset_invert: 'Invert',

    map_lock: 'Khóa Thuyền',
    map_lock_title: 'Tập trung vào vị trí thuyền',
    map_home: 'HOME',
    map_home_title: 'Đặt vị trí Home Point hiện tại',
    map_clear: 'Xóa vết',
    map_clear_title: 'Xóa đường vẽ di chuyển',
    pip_expand_video: 'Mở rộng Video chính',
    pip_expand_map: 'Mở rộng Bản đồ chính',

    tele_gps: 'GPS',
    tele_home: 'VỀ HOME',
    tele_ping: 'PING',
    tele_throttle: 'GA',
    tele_steering: 'LÁI',
    tele_trim: 'TRIM',
    tele_stop: '🛑 STOP',
    tele_stop_title: 'Ngắt ga khẩn cấp (Phím Space)',

    gps_waiting: 'Đang chờ...',
    gps_copied: '📋 Đã sao chép tọa độ GPS vào bộ nhớ tạm!',
    no_gps_alert: 'Chưa nhận được tọa độ GPS từ ESP32!',
    home_set_alert: '🎯 Đã lưu Home Point:',
    rec_saved_phone: '🎉 Đã lưu video chất lượng gốc trực tiếp trên bộ nhớ điện thoại (thư mục Movies/CamStream)!',
    rec_error_phone: 'Lỗi ghi hình trên điện thoại: ',
    rec_error_web: 'Lỗi ghi hình trên trình duyệt: ',
    rec_unsupported: 'Trình duyệt này không hỗ trợ ghi hình.',
    no_video_alert: 'Chưa có hình để chụp/ghi.',

    modal_title: 'ℹ️ Thông tin Trạm Điều khiển Cockpit',
    modal_sec_app: '📱 Kết nối Ứng dụng Android CamStream',
    modal_app_desc: 'Nhập địa chỉ sau vào app <strong>CamStream</strong> trên điện thoại:',
    modal_sec_guide: '🎮 Hướng dẫn điều khiển Thuyền',
    modal_guide_pad: '<strong>Tay cầm PS4 / Gamepad:</strong> Cần trái/L2 = Ga, Cần phải (Rx) = Lái.',
    modal_guide_kb: '<strong>Bàn phím PC:</strong> Phím <code>W / S</code> = Tăng/Giảm Ga, Phím <code>A / D</code> = Lái Trái/Phải, Phím <code>Space</code> = Phanh an toàn, Phím <code>H</code> = Set Home.',
    modal_guide_cam: '<strong>Đèn & Camera Phone:</strong> Bật đèn pha, đổi camera trước/sau, hoặc ghi hình MP4 từ thanh công cụ nổi.',
    modal_confirm: 'Đã hiểu'
  },
  en: {
    page_title: 'BoatCam Cockpit FPV - RC Boat & Camera',
    srv_title: 'WebSocket Server',
    esp_title: 'ESP32 Boat Controller & GPS',
    cam_title: 'Android H.264 Camera',
    pad_title: 'PS4 / Gamepad Controller',

    layout_fpv: 'FPV',
    layout_fpv_title: 'FPV Main Camera',
    layout_map: 'Map',
    layout_map_title: 'GPS Main Map',
    layout_split: 'Split',
    layout_split_title: 'Split Screen View',
    toggle_cockpit_title: 'Toggle Telemetry Ribbon',
    fullscreen_title: 'Fullscreen',
    exit_fullscreen_title: 'Exit Fullscreen',
    lang_toggle_title: 'Switch to Vietnamese (Tiếng Việt)',
    info_modal_title: 'Connection Info & Help',

    offline_wait: 'Waiting for FPV Camera Stream...',
    offline_desc: 'Open <strong>CamStream</strong> app on phone and tap <strong>Stream</strong>',
    copy_btn: '📋 Copy',
    copied_alert: '📋 WebSocket URL copied to clipboard!',
    copy_failed: '⚠️ Copy failed, please copy manually',

    rec_phone_start: 'Phone Rec',
    rec_phone_stop: 'Stop Phone',
    rec_phone_title: 'Record original MP4 directly on phone',
    rec_web_start: 'Web Rec',
    rec_web_stop: 'Stop Web',
    rec_web_title: 'Record WebM video in browser',
    snap_title: 'Capture Snapshot',
    flash_title: 'Toggle Phone Flashlight',
    flip_title: 'Flip Front/Back Camera',
    filter_title: 'FPV Color Filters',
    fs_cam_title: 'FPV Fullscreen',

    filter_bright: 'Brightness',
    filter_contrast: 'Contrast',
    filter_saturate: 'Saturation',
    preset_normal: 'Normal',
    preset_night: 'Night',
    preset_bw: 'B&W',
    preset_invert: 'Invert',

    map_lock: 'Lock Boat',
    map_lock_title: 'Center view on boat position',
    map_home: 'HOME',
    map_home_title: 'Set current position as Home Point',
    map_clear: 'Clear Trail',
    map_clear_title: 'Clear movement trail on map',
    pip_expand_video: 'Expand Main Video',
    pip_expand_map: 'Expand Main Map',

    tele_gps: 'GPS',
    tele_home: 'HOME DIST',
    tele_ping: 'PING',
    tele_throttle: 'THROTTLE',
    tele_steering: 'STEER',
    tele_trim: 'TRIM',
    tele_stop: '🛑 STOP',
    tele_stop_title: 'Emergency Stop (Spacebar)',

    gps_waiting: 'Waiting...',
    gps_copied: '📋 GPS coordinates copied to clipboard!',
    no_gps_alert: 'No GPS coordinates received from ESP32 yet!',
    home_set_alert: '🎯 Home Point saved at:',
    rec_saved_phone: '🎉 Original video saved directly to phone storage (Movies/CamStream folder)!',
    rec_error_phone: 'Phone recording error: ',
    rec_error_web: 'Browser recording error: ',
    rec_unsupported: 'Browser recording is not supported here.',
    no_video_alert: 'No video available to capture or record.',

    modal_title: 'ℹ️ Cockpit Station Information',
    modal_sec_app: '📱 Connect Android CamStream App',
    modal_app_desc: 'Enter the following URL in <strong>CamStream</strong> app on phone:',
    modal_sec_guide: '🎮 Boat Control Instructions',
    modal_guide_pad: '<strong>PS4 / Gamepad:</strong> Left stick / L2 = Throttle, Right stick (Rx) = Steering.',
    modal_guide_kb: '<strong>PC Keyboard:</strong> <code>W / S</code> = Throttle Up/Down, <code>A / D</code> = Steer Left/Right, <code>Space</code> = Emergency Brake, <code>H</code> = Set Home.',
    modal_guide_cam: '<strong>Phone Cam & Lights:</strong> Toggle flashlight, switch camera, or record MP4 from floating tool pill.',
    modal_confirm: 'Got it'
  }
};

let currentLang = localStorage.getItem('cockpit_lang') || 'vi';

function t(key) {
  const dict = I18N[currentLang] || I18N.vi;
  // Fall back to Vietnamese before the raw key, so a key missing from one dictionary
  // still renders as text rather than an identifier.
  return dict[key] || I18N.vi[key] || key;
}

function applyLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'vi';
  localStorage.setItem('cockpit_lang', currentLang);
  document.documentElement.lang = currentLang;

  const dict = I18N[currentLang];
  document.title = dict.page_title;

  // Language button label shows the NEXT language you can switch to
  if (langLabel) langLabel.textContent = currentLang === 'vi' ? 'EN' : 'VI';
  if (btnLangToggle) btnLangToggle.title = dict.lang_toggle_title;

  // Status pills
  const pillSrv = document.getElementById('pillServer');
  const pillEsp = document.getElementById('pillEsp32');
  const pillCam = document.getElementById('pillCamera');
  const pillPad = document.getElementById('pillGamepad');
  if (pillSrv) pillSrv.title = dict.srv_title;
  if (pillEsp) pillEsp.title = dict.esp_title;
  if (pillCam) pillCam.title = dict.cam_title;
  if (pillPad) pillPad.title = dict.pad_title;

  // Layout switcher
  if (txtLayoutFpv) txtLayoutFpv.textContent = dict.layout_fpv;
  if (btnLayoutPipVideo) btnLayoutPipVideo.title = dict.layout_fpv_title;
  if (txtLayoutMap) txtLayoutMap.textContent = dict.layout_map;
  if (btnLayoutPipMap) btnLayoutPipMap.title = dict.layout_map_title;
  if (txtLayoutSplit) txtLayoutSplit.textContent = dict.layout_split;
  if (btnLayoutSplit) btnLayoutSplit.title = dict.layout_split_title;

  // Action icons
  if (btnToggleCockpit) btnToggleCockpit.title = dict.toggle_cockpit_title;
  if (btnTopFullscreen) {
    const isFs = isFullscreenActive();
    btnTopFullscreen.title = isFs ? dict.exit_fullscreen_title : dict.fullscreen_title;
  }
  if (btnInfoModal) btnInfoModal.title = dict.info_modal_title;

  // Offline radar overlay
  if (txtOfflineWait) txtOfflineWait.textContent = dict.offline_wait;
  if (txtOfflineDesc) txtOfflineDesc.innerHTML = dict.offline_desc;

  // Camera floating buttons
  if (btnPhoneRecord) {
    btnPhoneRecord.title = dict.rec_phone_title;
    btnPhoneRecordText.textContent = isPhoneRecording ? dict.rec_phone_stop : dict.rec_phone_start;
  }
  if (btnWebRecord) {
    btnWebRecord.title = dict.rec_web_title;
    btnWebRecordText.textContent = isWebRecording ? dict.rec_web_stop : dict.rec_web_start;
  }
  if (btnSnapshot) btnSnapshot.title = dict.snap_title;
  if (btnToggleFlash) btnToggleFlash.title = dict.flash_title;
  if (btnFlipCamera) btnFlipCamera.title = dict.flip_title;
  if (btnFilters) btnFilters.title = dict.filter_title;
  if (btnFullscreen) btnFullscreen.title = dict.fs_cam_title;
  if (btnPipExpandVideo) btnPipExpandVideo.title = dict.pip_expand_video;
  if (btnPipExpandMap) btnPipExpandMap.title = dict.pip_expand_map;

  // Filters panel
  if (lblBrightness) lblBrightness.textContent = dict.filter_bright;
  if (lblContrast) lblContrast.textContent = dict.filter_contrast;
  if (lblSaturate) lblSaturate.textContent = dict.filter_saturate;
  if (presetNormal) presetNormal.textContent = dict.preset_normal;
  if (presetNight) presetNight.textContent = dict.preset_night;
  if (presetBw) presetBw.textContent = dict.preset_bw;
  if (presetInvert) presetInvert.textContent = dict.preset_invert;

  // Map controls
  if (txtMapLock) txtMapLock.textContent = dict.map_lock;
  if (btnCenterBoat) btnCenterBoat.title = dict.map_lock_title;
  if (txtMapHome) txtMapHome.textContent = dict.map_home;
  if (btnSetHome) btnSetHome.title = dict.map_home_title;
  if (txtMapClear) txtMapClear.textContent = dict.map_clear;
  if (btnClearTrail) btnClearTrail.title = dict.map_clear_title;

  // Telemetry strip
  if (lblGps) lblGps.textContent = dict.tele_gps;
  if (lblHomeDist) lblHomeDist.textContent = dict.tele_home;
  if (lblPing) lblPing.textContent = dict.tele_ping;
  if (lblThrottle) lblThrottle.textContent = dict.tele_throttle;
  if (lblSteering) lblSteering.textContent = dict.tele_steering;
  if (lblTrim) lblTrim.textContent = dict.tele_trim;
  if (btnEmergencyStop) {
    btnEmergencyStop.title = dict.tele_stop_title;
  }

  // Modal
  if (txtModalTitle) txtModalTitle.textContent = dict.modal_title;
  if (txtModalSecApp) txtModalSecApp.textContent = dict.modal_sec_app;
  if (txtModalAppDesc) txtModalAppDesc.innerHTML = dict.modal_app_desc;
  if (txtModalSecGuide) txtModalSecGuide.textContent = dict.modal_sec_guide;
  if (txtGuidePad) txtGuidePad.innerHTML = dict.modal_guide_pad;
  if (txtGuideKb) txtGuideKb.innerHTML = dict.modal_guide_kb;
  if (txtGuideCam) txtGuideCam.innerHTML = dict.modal_guide_cam;
  if (btnConfirmModal) btnConfirmModal.textContent = dict.modal_confirm;
}

// ──────────────────────────── 3. State Variables ────────────────────────────
let ws = null;
let h264Player = null;

// Telemetry & Rate tracking
let clientFrameCount = 0;
let clientByteCount = 0;
let lastFpsCalcTime = performance.now();
let isFlashActive = false;
let isPhoneRecording = false;
let isWebRecording = false;
let mediaRecorder = null;
let recordedChunks = [];
let webRecTimerInterval = null;
let webRecStartTime = 0;
let lastRecordingUrl = null;

// WebSocket reconnect backoff
let reconnectAttempt = 0;
let reconnectTimer = null;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;

// Tracks whether the phone is currently streaming, so the decoder can be reset when a new
// stream starts rather than being fed a second SPS/PPS on a stale MediaSource.
let streamerWasOnline = false;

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
    console.warn('[H264] MediaSource/JMuxer not available in this browser.');
    return;
  }

  h264Player = new H264Player(streamCanvas, streamVideo);

  // Fires only on real metadata/resize events now, not once per decoded frame.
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
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  quickWsUrl.textContent = wsUrl;

  ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  ws.onopen = () => {
    console.log('[WS] Connected to Server');
    reconnectAttempt = 0;
    dotServer.className = 'indicator active';

    // Register as a web client. The server treats the binary and JSON forms as the same
    // registration, so one is enough; sending both replayed the SPS/PPS twice per load.
    const regBuf = new Uint8Array([OP_REGISTER, ROLE_WEB]);
    ws.send(regBuf.buffer);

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
        // Mark online first: this is what triggers the decoder reset on a new stream, and
        // resetting after feeding would throw away the config packet we just handed over.
        setCameraOnline(true);
        if (h264Player) {
          h264Player.processPacket(buffer);
        }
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
    dotServer.className = 'indicator';
    dotEsp32.className = 'indicator';
    dotGamepad.className = gamepadIdx !== null ? 'indicator active' : 'indicator';
    setCameraOnline(false);

    // Exponential backoff with jitter. A flat 2s retry hammers a server that is down and
    // produces a thundering herd when several cockpits reconnect together.
    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(2, Math.min(reconnectAttempt, 4)),
      RECONNECT_MAX_MS
    );
    const jittered = Math.round(delay * (0.75 + Math.random() * 0.5));
    reconnectAttempt++;
    console.log(`[WS] Disconnected. Reconnecting in ${jittered}ms...`);
    reconnectTimer = setTimeout(connectWebSocket, jittered);
  };

  ws.onerror = (err) => {
    console.error('[WS] Error:', err);
    // onclose fires next and owns the reconnect scheduling.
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
      btnPhoneRecordText.textContent = t('rec_phone_stop');
      hudPhoneRecTag.classList.remove('hidden');
      const sec = Math.floor((rec.durationMs || 0) / 1000);
      phoneRecTimer.textContent = formatSeconds(sec);
    } else {
      isPhoneRecording = false;
      btnPhoneRecord.classList.remove('recording');
      btnPhoneRecordText.textContent = t('rec_phone_start');
      hudPhoneRecTag.classList.add('hidden');
      if (rec.uri) {
        alert(t('rec_saved_phone'));
      } else if (rec.error) {
        alert(t('rec_error_phone') + rec.error);
      }
    }
  } else if (msg.type === 'error') {
    alert(msg.message);
  }
}

function setCameraOnline(online, name = 'Android Camera') {
  if (online) {
    // A fresh stream needs a fresh decoder: the new SPS/PPS may describe a different
    // resolution, which a reused MediaSource can stall on.
    if (!streamerWasOnline && h264Player) {
      h264Player.reset();
    }
    streamerWasOnline = true;
    dotCamera.className = 'indicator active';
    cameraOfflineOverlay.classList.add('hidden');
    hudLiveTag.classList.remove('hidden');
    hudCameraName.textContent = name;
  } else {
    streamerWasOnline = false;
    dotCamera.className = 'indicator';
    cameraOfflineOverlay.classList.remove('hidden');
    hudLiveTag.classList.add('hidden');
  }
}

/** Copies text with a real success/failure path; clipboard is unavailable on insecure origins. */
async function copyToClipboard(text, successMessage) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      alert(successMessage);
      return;
    }
    // http://<lan-ip> is not a secure context, which is exactly how this cockpit is served.
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(helper);
    alert(ok ? successMessage : `${t('copy_failed')}: ${text}`);
  } catch (err) {
    console.warn('[Clipboard] copy failed:', err);
    alert(`${t('copy_failed')}: ${text}`);
  }
}

// Ping interval — measure round-trip latency to ESP32 every 500ms
setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512) {
    pingView.setUint32(1, Date.now() >>> 0, false);
    ws.send(pingBuf);
  }
}, 500);

// ──────────────────────────── 6. Leaflet GPS Satellite Map ────────────────────────────
function initLeafletMap() {
  map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([16.82, 107.19], 15);

  // Protocol-relative: a hardcoded http:// URL is blocked as mixed content when the
  // cockpit is served over HTTPS, leaving the map blank.
  L.tileLayer('//{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    maxZoom: 20,
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: '© Google Satellite',
    // Keep tiles cached across pans instead of re-fetching them.
    keepBuffer: 4,
    updateWhenIdle: true,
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
    alert(t('no_gps_alert'));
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
  alert(`${t('home_set_alert')} ${homeLatLng.lat.toFixed(5)}, ${homeLatLng.lng.toFixed(5)}`);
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
    copyToClipboard(`${currentLatLng.lat},${currentLatLng.lng}`, t('gps_copied'));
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
let shownThrottle = null;
let shownSteering = null;

function telemetryDisplayLoop() {
  // Only touch the DOM when a value actually changed; this ran two innerHTML writes per
  // frame, which forces a parse and layout ~60 times a second for static numbers.
  if (displayThrottle !== shownThrottle) {
    shownThrottle = displayThrottle;
    rcThrottleValue.innerHTML = `${displayThrottle} <small>µs</small>`;
  }
  if (displaySteering !== shownSteering) {
    shownSteering = displaySteering;
    rcSteeringValue.innerHTML = `${displaySteering} <small>µs</small>`;
  }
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
  if (!h264Player || !h264Player.drawToCanvas()) {
    alert(t('no_video_alert'));
    return;
  }

  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = streamCanvas.width;
  snapCanvas.height = streamCanvas.height;
  const snapCtx = snapCanvas.getContext('2d');
  snapCtx.filter = getComputedStyle(streamVideo).filter;
  snapCtx.drawImage(streamCanvas, 0, 0, snapCanvas.width, snapCanvas.height);

  // toBlob + object URL instead of toDataURL: a 1080p PNG data URI is a multi-megabyte
  // string that has to be built and held in memory in one piece.
  snapCanvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BoatCam_Snapshot_${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, 'image/png');
});

btnWebRecord.addEventListener('click', () => {
  if (!isWebRecording) {
    startWebRecording();
  } else {
    stopWebRecording();
  }
});

function startWebRecording() {
  if (!h264Player) return;
  if (!h264Player.drawToCanvas()) {
    alert(t('no_video_alert'));
    return;
  }

  // captureStream needs the canvas continuously updated, so the mirror loop runs only
  // for the duration of the recording rather than for the page's lifetime.
  h264Player.setCanvasSyncEnabled(true);

  const stream = streamCanvas.captureStream(30);
  recordedChunks = [];

  // Prefer VP9/VP8 explicitly; bare 'video/webm' is rejected by some browsers.
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = candidates.find(
    (type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)
  );
  if (!mimeType) {
    alert(t('rec_unsupported'));
    h264Player.setCanvasSyncEnabled(false);
    return;
  }

  try {
    mediaRecorder = new MediaRecorder(stream, { mimeType });
  } catch (err) {
    console.error('[WebRec] MediaRecorder failed:', err);
    alert(`${t('rec_error_web')}${err.message}`);
    h264Player.setCanvasSyncEnabled(false);
    return;
  }

  mediaRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) recordedChunks.push(e.data);
  };

  mediaRecorder.onstop = () => {
    // Stop mirroring as soon as the recording ends.
    if (h264Player) h264Player.setCanvasSyncEnabled(false);
    stream.getTracks().forEach((track) => track.stop());

    const blob = new Blob(recordedChunks, { type: mimeType });
    // Release the chunks; they were pinning the whole recording in memory indefinitely.
    recordedChunks = [];

    if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
    lastRecordingUrl = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = lastRecordingUrl;
    a.download = `BoatCam_WebRec_${Date.now()}.webm`;
    a.click();

    // Revoke once the download has been handed to the browser, so the blob can be freed.
    setTimeout(() => {
      if (lastRecordingUrl) {
        URL.revokeObjectURL(lastRecordingUrl);
        lastRecordingUrl = null;
      }
    }, 30_000);
  };

  mediaRecorder.onerror = (e) => {
    console.error('[WebRec] error:', e.error);
    stopWebRecording();
  };

  mediaRecorder.start(1000);
  isWebRecording = true;
  btnWebRecordText.textContent = t('rec_web_stop');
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
  } else if (h264Player) {
    h264Player.setCanvasSyncEnabled(false);
  }
  isWebRecording = false;
  btnWebRecordText.textContent = t('rec_web_start');
  hudWebRecTag.classList.add('hidden');
  if (webRecTimerInterval !== null) {
    clearInterval(webRecTimerInterval);
    webRecTimerInterval = null;
  }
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

function isFullscreenActive() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
}

function toggleFullscreen() {
  if (!isFullscreenActive()) {
    const docEl = document.documentElement;
    const reqFs = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.mozRequestFullScreen || docEl.msRequestFullscreen;
    if (reqFs) {
      reqFs.call(docEl).catch(err => console.warn('Fullscreen error:', err));
    }
  } else {
    const exitFs = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
    if (exitFs) {
      exitFs.call(document).catch(err => console.warn('Exit fullscreen error:', err));
    }
  }
}

function updateFullscreenUI() {
  const isFs = isFullscreenActive();
  
  if (btnTopFullscreen) {
    btnTopFullscreen.classList.toggle('active', isFs);
    const iconEnter = btnTopFullscreen.querySelector('.icon-enter-fs');
    const iconExit = btnTopFullscreen.querySelector('.icon-exit-fs');
    if (iconEnter) iconEnter.classList.toggle('hidden', isFs);
    if (iconExit) iconExit.classList.toggle('hidden', !isFs);
    btnTopFullscreen.setAttribute('title', isFs ? t('exit_fullscreen_title') : t('fullscreen_title'));
  }

  if (btnFullscreen) {
    btnFullscreen.classList.toggle('active', isFs);
    btnFullscreen.setAttribute('title', isFs ? t('exit_fullscreen_title') : t('fs_cam_title'));
  }

  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 300);
}

if (btnTopFullscreen) {
  btnTopFullscreen.addEventListener('click', toggleFullscreen);
}

if (btnFullscreen) {
  btnFullscreen.addEventListener('click', toggleFullscreen);
}

['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach(evt => {
  document.addEventListener(evt, updateFullscreenUI);
});

// Language Switcher Event
if (btnLangToggle) {
  btnLangToggle.addEventListener('click', () => {
    const nextLang = currentLang === 'vi' ? 'en' : 'vi';
    applyLanguage(nextLang);
  });
}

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

// Toggle Cockpit Telemetry Bar (Mobile Fullscreen FPV)
if (btnToggleCockpit) {
  btnToggleCockpit.addEventListener('click', () => {
    const isCollapsed = document.body.classList.toggle('cockpit-collapsed');
    btnToggleCockpit.classList.toggle('active', isCollapsed);
    setTimeout(() => {
      if (map) map.invalidateSize();
    }, 350);
  });
}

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
  copyToClipboard(quickWsUrl.textContent, t('copied_alert'));
});

function formatSeconds(sec) {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// Responsive resize & orientation handling for Leaflet map
window.addEventListener('resize', () => {
  if (map) map.invalidateSize();
});

window.addEventListener('orientationchange', () => {
  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 350);
});

// ──────────────────────────── Initialization ────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  applyLanguage(currentLang);
  initH264Player();
  initLeafletMap();
  connectWebSocket();
  renderSteeringTrim();
});
