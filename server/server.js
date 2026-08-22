const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { WebSocketServer, WebSocket } = require('ws');

const app = express();
const server = http.createServer(app);

// No compression and a large payload ceiling: H.264 is already compressed, and
// perMessageDeflate would add latency and CPU for nothing.
const wss = new WebSocketServer({
  server,
  perMessageDeflate: false,
  maxPayload: 4 * 1024 * 1024,
  clientTracking: false, // we maintain allClients ourselves
});

const PORT = Number(process.env.PORT) || 3000;
const MAX_CLIENTS = Number(process.env.MAX_CLIENTS) || 32;

// Nagle is disabled per socket below; keepAlive catches half-open TCP connections.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

// ──────────────────────────── Static assets ────────────────────────────
const PUBLIC_DIR = path.join(__dirname, 'public');

app.use(
  express.static(PUBLIC_DIR, {
    etag: true,
    lastModified: true,
    // The vendored jmuxer bundle and stylesheet never change within a release, so let the
    // browser reuse them instead of revalidating on every cockpit reload.
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('jmuxer.min.js')) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      } else if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

// Bound the body size; no route reads a body today, but the default is 100 KB per request.
app.use(express.json({ limit: '16kb' }));

// ──────────────────────────── Helpers ────────────────────────────
let cachedLocalIps = null;
let cachedLocalIpsAt = 0;
const LOCAL_IP_TTL_MS = 30_000;

/** Interface enumeration is a syscall; cache it since /api/status can be polled. */
function getLocalIpAddresses() {
  const now = Date.now();
  if (cachedLocalIps && now - cachedLocalIpsAt < LOCAL_IP_TTL_MS) return cachedLocalIps;

  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  cachedLocalIps = addresses;
  cachedLocalIpsAt = now;
  return addresses;
}

// ──────────────────────────── Binary protocol (boat ESP32) ────────────────────────────
const OP_CONTROL = 0x01; // 5 bytes: opcode + uint16 throttle + uint16 steering
const OP_TRIM = 0x02; // 3 bytes: opcode + int16 trim
const OP_PING = 0x03; // 5 bytes: opcode + uint32 timestamp
const OP_PONG = 0x04; // 5 bytes: opcode + uint32 timestamp
const OP_GPS = 0x05; // 9 bytes: opcode + int32 lat + int32 lng
const OP_REGISTER = 0x10; // 2 bytes: opcode + uint8 role

const ROLE_ESP32 = 0x01;
const ROLE_WEB = 0x02;

// H.264 framing from the phone.
const PKT_H264_CONFIG = 0x01;
const PKT_H264_FRAME = 0x02;

const EXPECTED_ESP32_LENGTH = {
  [OP_CONTROL]: 5,
  [OP_TRIM]: 3,
  [OP_PING]: 5,
  [OP_PONG]: 5,
  [OP_GPS]: 9,
  [OP_REGISTER]: 2,
};

const CONTROL_MAX_BUFFERED_BYTES = 128;
const PING_MAX_BUFFERED_BYTES = 4 * 1024;
const COMMAND_MAX_BUFFERED_BYTES = 64 * 1024;
const JSON_MAX_BUFFERED_BYTES = 256 * 1024;
const VIDEO_MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

/** Commands the phone actually implements. Anything else is dropped at the relay. */
const ALLOWED_COMMANDS = new Set([
  'start_record',
  'stop_record',
  'toggle_record',
  'request_keyframe',
  'switch_camera',
  'toggle_flash',
]);

const WS_SEND_BINARY_OPTIONS = { compress: false, binary: true };
const WS_SEND_TEXT_OPTIONS = { compress: false, binary: false };

// ──────────────────────────── Client state ────────────────────────────
let esp32Client = null;
let activeStreamer = null;
const webClients = new Set();
const allClients = new Set();

/** Latest SPS/PPS packet (framing byte included), replayed to joining viewers. */
let cachedH264Config = null;

const stats = {
  esp32Connected: false,
  streamerConnected: false,
  streamerName: 'None',
  viewersCount: 0,
  totalFrames: 0,
  bytesReceived: 0,
  droppedFrames: 0,
  currentFps: 0,
  currentBitrateKbps: 0,
  serverStartTime: Date.now(),
  lastGps: null,
};

let frameCountWindow = 0;
let bytesCountWindow = 0;
let lastRateTime = Date.now();

// ──────────────────────────── Logging ────────────────────────────
// Frame relaying is 30x/second per stream; unthrottled logging is itself a bottleneck
// and lets any peer grow stdout without bound.
const LOG_THROTTLE_MS = 10_000;
const lastLogAt = new Map();

function logThrottled(key, message) {
  const now = Date.now();
  const previous = lastLogAt.get(key) || 0;
  if (now - previous < LOG_THROTTLE_MS) return;
  lastLogAt.set(key, now);
  console.log(message);
}

// ──────────────────────────── Send helpers ────────────────────────────
function sendIfOpen(client, payload, maxBufferedBytes, options = WS_SEND_BINARY_OPTIONS) {
  if (!client || client.readyState !== WebSocket.OPEN) return false;
  if (client.bufferedAmount > maxBufferedBytes) return false;
  client.send(payload, options);
  return true;
}

/**
 * Broadcasts JSON to viewers with a backpressure ceiling. Without the ceiling a viewer that
 * stops reading accumulates a stats message every second in the send queue with no bound.
 */
function broadcastJsonToWeb(data) {
  if (webClients.size === 0) return;
  const message = JSON.stringify(data);
  for (const client of webClients) {
    if (client.readyState === WebSocket.OPEN && client.bufferedAmount <= JSON_MAX_BUFFERED_BYTES) {
      client.send(message, WS_SEND_TEXT_OPTIONS);
    }
  }
}

function broadcastBinaryToWeb(payload, maxBufferedBytes) {
  let dropped = 0;
  for (const client of webClients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (client.bufferedAmount > maxBufferedBytes) {
      dropped++;
      continue;
    }
    client.send(payload, WS_SEND_BINARY_OPTIONS);
  }
  return dropped;
}

function requestKeyFrameFromStreamer() {
  sendIfOpen(
    activeStreamer,
    JSON.stringify({ type: 'command', action: 'request_keyframe' }),
    COMMAND_MAX_BUFFERED_BYTES,
    WS_SEND_TEXT_OPTIONS
  );
}

function sendCachedConfigToViewer(ws) {
  if (!cachedH264Config || ws.readyState !== WebSocket.OPEN) return;
  ws.send(cachedH264Config, WS_SEND_BINARY_OPTIONS);
  // The config alone is not decodable; the viewer also needs the next IDR.
  requestKeyFrameFromStreamer();
}

function registerWebClient(ws) {
  if (ws.role === 'web') return; // the cockpit registers over both binary and JSON
  ws.role = 'web';
  webClients.add(ws);
  stats.viewersCount = webClients.size;
  console.log(`[WEB] Viewer registered from ${ws.clientIp} (total ${webClients.size})`);
  sendCachedConfigToViewer(ws);
}

// ──────────────────────────── Rate & stats loop ────────────────────────────
const statsInterval = setInterval(() => {
  const now = Date.now();
  const elapsedSec = (now - lastRateTime) / 1000;
  if (elapsedSec > 0) {
    stats.currentFps = Math.round((frameCountWindow / elapsedSec) * 10) / 10;
    stats.currentBitrateKbps = Math.round((bytesCountWindow * 8) / (elapsedSec * 1000));
    frameCountWindow = 0;
    bytesCountWindow = 0;
    lastRateTime = now;
  }

  stats.esp32Connected = esp32Client !== null && esp32Client.readyState === WebSocket.OPEN;
  stats.streamerConnected = activeStreamer !== null && activeStreamer.readyState === WebSocket.OPEN;
  stats.viewersCount = webClients.size;

  // Nothing to tell anyone, so skip the stringify entirely.
  if (webClients.size === 0) return;

  broadcastJsonToWeb({
    type: 'stats',
    data: {
      esp32Connected: stats.esp32Connected,
      streamerConnected: stats.streamerConnected,
      streamerName: stats.streamerName,
      viewersCount: stats.viewersCount,
      totalFrames: stats.totalFrames,
      droppedFrames: stats.droppedFrames,
      currentFps: stats.currentFps,
      currentBitrateKbps: stats.currentBitrateKbps,
      uptimeSeconds: Math.floor((now - stats.serverStartTime) / 1000),
      lastGps: stats.lastGps,
    },
  });
}, 1000);

// ──────────────────────────── Connection handling ────────────────────────────
wss.on('connection', (ws, req) => {
  if (allClients.size >= MAX_CLIENTS) {
    console.warn(`[!] Connection limit (${MAX_CLIENTS}) reached, rejecting ${req.socket.remoteAddress}`);
    ws.close(1013, 'Server at capacity');
    return;
  }

  allClients.add(ws);
  ws.role = 'unknown';
  ws.clientIp = req.socket.remoteAddress;
  ws.isAlive = true;

  if (ws._socket) {
    // Control packets are tiny; Nagle would coalesce and add latency.
    ws._socket.setNoDelay(true);
  }

  console.log(`[+] Connection from ${ws.clientIp} (total ${allClients.size})`);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.send(
    JSON.stringify({
      type: 'welcome',
      message: 'Unified CamStream & Boat RC Server Connected',
      esp32Connected: esp32Client !== null,
      streamerConnected: activeStreamer !== null,
      streamerName: stats.streamerName,
      viewersCount: webClients.size,
    }),
    WS_SEND_TEXT_OPTIONS
  );

  ws.on('message', (message, isBinary) => {
    if (isBinary) {
      handleBinaryMessage(ws, message);
    } else {
      handleTextMessage(ws, message);
    }
  });

  ws.on('close', () => {
    allClients.delete(ws);

    // Compare by identity, not by role. Keying on ws.role means a stale streamer or ESP32
    // disconnecting clears the singleton belonging to the live one.
    if (ws === esp32Client) {
      console.log('[-] ESP32 disconnected');
      esp32Client = null;
      stats.esp32Connected = false;
      broadcastJsonToWeb({ type: 'esp32_status', connected: false });
    }

    if (ws === activeStreamer) {
      console.log(`[-] Streamer disconnected: ${stats.streamerName}`);
      activeStreamer = null;
      stats.streamerConnected = false;
      stats.streamerName = 'None';
      stats.currentFps = 0;
      stats.currentBitrateKbps = 0;
      cachedH264Config = null;
      broadcastJsonToWeb({ type: 'streamer_status', connected: false, name: 'None' });
    }

    if (webClients.delete(ws)) {
      console.log(`[-] Viewer disconnected (total ${webClients.size})`);
    }

    stats.viewersCount = webClients.size;
  });

  ws.on('error', (err) => {
    console.error(`[WS Error] ${ws.clientIp}: ${err.message}`);
  });
});

function handleBinaryMessage(ws, message) {
  if (!Buffer.isBuffer(message) || message.length < 2) return;

  const firstByte = message[0];

  // ── 1. Role registration ──
  if (firstByte === OP_REGISTER && message.length === 2) {
    const role = message[1];
    if (role === ROLE_ESP32) {
      attachEsp32(ws);
    } else if (role === ROLE_WEB) {
      registerWebClient(ws);
    }
    return;
  }

  // ── 2. ESP32 telemetry ──
  if (ws === esp32Client) {
    if (EXPECTED_ESP32_LENGTH[firstByte] !== message.length) return;

    if (firstByte === OP_PONG) {
      broadcastBinaryToWeb(message, CONTROL_MAX_BUFFERED_BYTES * 8);
    } else if (firstByte === OP_GPS) {
      // Buffer's own readers avoid allocating a DataView per packet.
      stats.lastGps = {
        lat: message.readInt32BE(1) / 1e6,
        lng: message.readInt32BE(5) / 1e6,
        time: Date.now(),
      };
      broadcastBinaryToWeb(message, CONTROL_MAX_BUFFERED_BYTES * 8);
    }
    return;
  }

  // ── 3. Web controller -> ESP32 ──
  if (ws.role === 'web') {
    if (EXPECTED_ESP32_LENGTH[firstByte] !== message.length) return;

    if (firstByte === OP_CONTROL || firstByte === OP_TRIM) {
      sendIfOpen(esp32Client, message, CONTROL_MAX_BUFFERED_BYTES);
    } else if (firstByte === OP_PING) {
      // Was unbounded: a client looping pings grew the ESP32 send queue without limit.
      sendIfOpen(esp32Client, message, PING_MAX_BUFFERED_BYTES);
    }
    return;
  }

  // ── 4. H.264 video from the phone ──
  if (firstByte !== PKT_H264_CONFIG && firstByte !== PKT_H264_FRAME) return;
  if (ws.role !== 'unknown' && ws.role !== 'streamer') return;

  if (ws !== activeStreamer) {
    if (activeStreamer !== null && activeStreamer.readyState === WebSocket.OPEN) {
      // A second concurrent streamer would otherwise silently replace the first.
      logThrottled('extra-streamer', `[CAMERA] Ignoring video from second streamer ${ws.clientIp}`);
      return;
    }
    attachStreamer(ws, ws.streamerName || 'Android Camera');
  }

  if (firstByte === PKT_H264_CONFIG) {
    // Copy: ws may reuse the receive buffer, and this is retained across frames.
    cachedH264Config = Buffer.from(message);
    console.log(`[H264] Cached SPS/PPS config (${message.length} bytes)`);
  } else {
    stats.totalFrames++;
    logThrottled(
      'relay',
      `[H264] Relaying frames (#${stats.totalFrames}, ${stats.currentFps} fps, ` +
        `${stats.currentBitrateKbps} Kbps) to ${webClients.size} viewers`
    );
  }

  stats.bytesReceived += message.length;
  frameCountWindow++;
  bytesCountWindow += message.length;

  if (webClients.size === 0) return;

  const dropped = broadcastBinaryToWeb(message, VIDEO_MAX_BUFFERED_BYTES);
  if (dropped > 0) {
    stats.droppedFrames += dropped;
    // A viewer that missed a P-frame stays corrupt until the next IDR, so pull one forward.
    requestKeyFrameFromStreamer();
    logThrottled('backpressure', `[H264] Shed frames for ${dropped} congested viewer(s)`);
  }
}

function handleTextMessage(ws, message) {
  let data;
  try {
    data = JSON.parse(message.toString());
  } catch (e) {
    logThrottled(`badjson-${ws.clientIp}`, `[!] Malformed JSON from ${ws.clientIp}`);
    return;
  }
  if (!data || typeof data !== 'object') return;

  switch (data.type) {
    case 'register': {
      if (data.role === 'streamer') {
        const name = typeof data.name === 'string' ? data.name.slice(0, 64) : 'Android Camera';
        if (activeStreamer !== null && activeStreamer !== ws && activeStreamer.readyState === WebSocket.OPEN) {
          sendIfOpen(
            ws,
            JSON.stringify({ type: 'error', message: 'Đã có streamer khác đang kết nối!' }),
            JSON_MAX_BUFFERED_BYTES,
            WS_SEND_TEXT_OPTIONS
          );
          return;
        }
        attachStreamer(ws, name);
      } else if (data.role === 'esp32') {
        attachEsp32(ws);
      } else {
        registerWebClient(ws);
      }
      return;
    }

    case 'command': {
      if (typeof data.action !== 'string') return;
      // Allow-list: the relay used to forward any object verbatim to the phone.
      if (!ALLOWED_COMMANDS.has(data.action)) {
        logThrottled(`badcmd-${data.action}`, `[COMMAND] Rejected unknown action '${data.action}'`);
        return;
      }
      if (activeStreamer === null || activeStreamer.readyState !== WebSocket.OPEN) {
        sendIfOpen(
          ws,
          JSON.stringify({ type: 'error', message: 'Điện thoại chưa kết nối để thực thi lệnh!' }),
          JSON_MAX_BUFFERED_BYTES,
          WS_SEND_TEXT_OPTIONS
        );
        return;
      }
      sendIfOpen(
        activeStreamer,
        JSON.stringify({ type: 'command', action: data.action }),
        COMMAND_MAX_BUFFERED_BYTES,
        WS_SEND_TEXT_OPTIONS
      );
      return;
    }

    case 'phone_record_status': {
      if (ws !== activeStreamer) return;
      broadcastJsonToWeb({ type: 'phone_record_status', data: data.data || data });
      return;
    }

    case 'ping': {
      sendIfOpen(
        ws,
        JSON.stringify({ type: 'pong', timestamp: Date.now() }),
        JSON_MAX_BUFFERED_BYTES,
        WS_SEND_TEXT_OPTIONS
      );
      return;
    }

    default:
      return;
  }
}

function attachEsp32(ws) {
  if (esp32Client === ws) return;
  if (esp32Client !== null && esp32Client.readyState === WebSocket.OPEN) {
    console.warn(`[ESP32] Replacing existing ESP32 (${esp32Client.clientIp}) with ${ws.clientIp}`);
    esp32Client.close(1000, 'Replaced by new ESP32');
  }
  ws.role = 'esp32';
  esp32Client = ws;
  stats.esp32Connected = true;
  console.log(`[ESP32] Connected from ${ws.clientIp}`);
  broadcastJsonToWeb({ type: 'esp32_status', connected: true });
}

function attachStreamer(ws, name) {
  ws.role = 'streamer';
  ws.streamerName = name;
  activeStreamer = ws;
  stats.streamerConnected = true;
  stats.streamerName = name;
  // Stale config from a previous streamer would not match the new SPS/PPS.
  cachedH264Config = null;
  console.log(`[CAMERA] Streamer attached: ${name} (${ws.clientIp})`);
  broadcastJsonToWeb({ type: 'streamer_status', connected: true, name });
}

// ──────────────────────────── Heartbeat ────────────────────────────
const HEARTBEAT_MS = 5000;
const heartbeat = setInterval(() => {
  for (const ws of allClients) {
    if (!ws.isAlive) {
      console.log(`! Zombie connection terminated: ${ws.clientIp} (${ws.role})`);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  // Prevent the throttle map from growing with per-IP keys from churning clients.
  if (lastLogAt.size > 256) lastLogAt.clear();
}, HEARTBEAT_MS);

// ──────────────────────────── REST ────────────────────────────
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    port: PORT,
    localIps: getLocalIpAddresses(),
    stats: {
      ...stats,
      esp32Connected: esp32Client !== null,
      streamerConnected: activeStreamer !== null,
      viewersCount: webClients.size,
      totalSockets: allClients.size,
      uptimeSeconds: Math.floor((Date.now() - stats.serverStartTime) / 1000),
    },
  });
});

// ──────────────────────────── Error handling & shutdown ────────────────────────────
wss.on('error', (err) => {
  console.error('[WSS Error]', err.message);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`✗ Port ${PORT} is already in use. Set PORT=<other> and retry.`);
  } else {
    console.error('[HTTP Error]', err.message);
  }
  process.exit(1);
});

// A single unexpected throw inside a ws callback used to kill the process mid-flight,
// dropping the boat's control link with it.
process.on('uncaughtException', (err) => {
  console.error('[Uncaught]', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[UnhandledRejection]', reason);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, shutting down...`);
  clearInterval(heartbeat);
  clearInterval(statsInterval);
  for (const ws of allClients) {
    try {
      ws.close(1001, 'Server shutting down');
    } catch (e) {
      /* already closing */
    }
  }
  wss.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ──────────────────────────── Listen ────────────────────────────
server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIpAddresses();
  console.log('====================================================');
  console.log(`🚀 Unified CamStream & Boat RC Server on port ${PORT}`);
  console.log(`🛥️ Boat RC: ESP32 Binary Protocol & Telemetry`);
  console.log(`📹 Video:   H.264 Low-Latency Stream (JMuxer)`);
  console.log('----------------------------------------------------');
  console.log(`🌐 Web Cockpit:  http://localhost:${PORT}`);
  ips.forEach((ip) => {
    console.log(`📱 LAN Web & WS: http://${ip.address}:${PORT}`);
  });
  console.log('⚠  No authentication: anyone on this network can control the boat.');
  console.log('====================================================');
});
