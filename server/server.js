const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { WebSocketServer, WebSocket } = require('ws');

const app = express();
const server = http.createServer(app);

// WebSocket Server with high maxPayload for Full HD H.264 video frames and no compression for minimum latency
const wss = new WebSocketServer({
  server,
  perMessageDeflate: false,
  maxPayload: 10 * 1024 * 1024, // 10MB
});

const PORT = process.env.PORT || 3000;

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Helper to get local network IP addresses
function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  return addresses;
}

// Binary Protocol Opcodes (Boat ESP32)
const OP_CONTROL  = 0x01;  // 5 bytes: opcode + uint16 throttle + uint16 steering
const OP_TRIM     = 0x02;  // 3 bytes: opcode + int16 trim
const OP_PING     = 0x03;  // 5 bytes: opcode + uint32 timestamp
const OP_PONG     = 0x04;  // 5 bytes: opcode + uint32 timestamp
const OP_GPS      = 0x05;  // 9 bytes: opcode + int32 lat + int32 lng
const OP_REGISTER = 0x10;  // 2 bytes: opcode + uint8 role

const ROLE_ESP32 = 0x01;
const ROLE_WEB   = 0x02;

// Expected binary message lengths for ESP32 protocol
const EXPECTED_ESP32_LENGTH = {
  [OP_CONTROL]:  5,
  [OP_TRIM]:     3,
  [OP_PING]:     5,
  [OP_PONG]:     5,
  [OP_GPS]:      9,
  [OP_REGISTER]: 2
};

const CONTROL_MAX_BUFFERED_BYTES = 128;
const WS_SEND_BINARY_OPTIONS = { compress: false, binary: true };

// Client management
let esp32Client = null;
let activeStreamer = null;
const webClients = new Set();
const allClients = new Set();

// Cached H.264 SPS/PPS configuration (type 0x01 packet)
let cachedH264Config = null;

// Telemetry Stats
const stats = {
  esp32Connected: false,
  streamerConnected: false,
  streamerName: 'None',
  viewersCount: 0,
  totalFrames: 0,
  bytesReceived: 0,
  currentFps: 0,
  currentBitrateKbps: 0,
  serverStartTime: Date.now(),
  lastGps: null,
};

// Rate calculation variables
let frameCountWindow = 0;
let bytesCountWindow = 0;
let lastRateTime = Date.now();

function sendIfOpen(client, payload, maxBufferedBytes = Infinity) {
  if (client && client.readyState === WebSocket.OPEN && client.bufferedAmount <= maxBufferedBytes) {
    client.send(payload, WS_SEND_BINARY_OPTIONS);
  }
}

function broadcastJsonToWeb(data) {
  const message = JSON.stringify(data);
  for (const client of webClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function broadcastBinaryToWeb(payload) {
  for (const client of webClients) {
    if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 4 * 1024 * 1024) {
      client.send(payload, WS_SEND_BINARY_OPTIONS);
    }
  }
}

function sendCachedConfigToViewer(ws) {
  if (cachedH264Config && ws.readyState === WebSocket.OPEN) {
    ws.send(cachedH264Config, WS_SEND_BINARY_OPTIONS);
    console.log(`[H264] Sent cached SPS/PPS config to viewer`);

    // Request keyframe from camera streamer
    if (activeStreamer && activeStreamer.readyState === WebSocket.OPEN) {
      activeStreamer.send(JSON.stringify({
        type: 'command',
        action: 'request_keyframe'
      }));
    }
  }
}

// Rate calculation & periodic stats broadcast
setInterval(() => {
  const now = Date.now();
  const elapsedSec = (now - lastRateTime) / 1000;
  if (elapsedSec > 0) {
    stats.currentFps = Math.round((frameCountWindow / elapsedSec) * 10) / 10;
    stats.currentBitrateKbps = Math.round((bytesCountWindow * 8) / (elapsedSec * 1000));
    frameCountWindow = 0;
    bytesCountWindow = 0;
    lastRateTime = now;
  }

  stats.esp32Connected = !!(esp32Client && esp32Client.readyState === WebSocket.OPEN);
  stats.streamerConnected = !!(activeStreamer && activeStreamer.readyState === WebSocket.OPEN);
  stats.viewersCount = webClients.size;

  broadcastJsonToWeb({
    type: 'stats',
    data: {
      esp32Connected: stats.esp32Connected,
      streamerConnected: stats.streamerConnected,
      streamerName: stats.streamerName,
      viewersCount: stats.viewersCount,
      totalFrames: stats.totalFrames,
      currentFps: stats.currentFps,
      currentBitrateKbps: stats.currentBitrateKbps,
      uptimeSeconds: Math.floor((Date.now() - stats.serverStartTime) / 1000),
      lastGps: stats.lastGps,
    }
  });
}, 1000);

wss.on('connection', (ws, req) => {
  allClients.add(ws);
  ws.role = 'unknown';
  ws.clientIp = req.socket.remoteAddress;
  ws.isAlive = true;

  if (ws._socket) {
    ws._socket.setNoDelay(true);
  }

  console.log(`[+] New WebSocket connection from ${ws.clientIp}`);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Send initial welcome state
  ws.send(JSON.stringify({
    type: 'welcome',
    message: 'Unified CamStream & Boat RC Server Connected',
    esp32Connected: !!esp32Client,
    streamerConnected: !!activeStreamer,
    streamerName: stats.streamerName,
    viewersCount: webClients.size,
  }));

  ws.on('message', (message, isBinary) => {
    if (isBinary) {
      if (!Buffer.isBuffer(message) || message.length < 2) {
        return;
      }

      const firstByte = message[0];

      // ────────────────── 1. ESP32 Handshake & Binary Telemetry ──────────────────
      if (firstByte === OP_REGISTER && message.length === 2) {
        const role = message[1];
        if (role === ROLE_ESP32) {
          ws.role = 'esp32';
          esp32Client = ws;
          stats.esp32Connected = true;
          console.log(`[ESP32] Connected from ${ws.clientIp}`);
          broadcastJsonToWeb({ type: 'esp32_status', connected: true });
        } else if (role === ROLE_WEB) {
          ws.role = 'web';
          webClients.add(ws);
          stats.viewersCount = webClients.size;
          console.log(`[WEB] Registered as Web Controller/Viewer from ${ws.clientIp}`);
          sendCachedConfigToViewer(ws);
        }
        return;
      }

      // If already registered as ESP32
      if (ws === esp32Client || ws.role === 'esp32') {
        const expectedLen = EXPECTED_ESP32_LENGTH[firstByte];
        if (expectedLen && message.length === expectedLen) {
          if (firstByte === OP_PONG) {
            // Forward Pong to all web clients
            broadcastBinaryToWeb(message);
          } else if (firstByte === OP_GPS) {
            // Parse GPS coordinates and cache
            const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
            const lat = view.getInt32(1, false) / 1e6;
            const lng = view.getInt32(5, false) / 1e6;
            stats.lastGps = { lat, lng, time: Date.now() };

            // Forward binary GPS to web clients
            broadcastBinaryToWeb(message);
          }
        }
        return;
      }

      // ────────────────── 2. Web Controller Binary Messages ──────────────────
      if (ws.role === 'web') {
        const expectedLen = EXPECTED_ESP32_LENGTH[firstByte];
        if (expectedLen && message.length === expectedLen) {
          if (firstByte === OP_CONTROL || firstByte === OP_TRIM) {
            sendIfOpen(esp32Client, message, CONTROL_MAX_BUFFERED_BYTES);
            return;
          } else if (firstByte === OP_PING) {
            sendIfOpen(esp32Client, message);
            return;
          }
        }
      }

      // ────────────────── 3. H.264 Video Stream from Android Phone ──────────────────
      // Type 0x01: SPS/PPS Config (length usually > 10)
      // Type 0x02: Video Frame (header 10B + NALU data)
      if (firstByte === 0x01 || firstByte === 0x02) {
        if (!ws.role || ws.role === 'unknown' || ws.role === 'streamer') {
          if (!ws.isStreamer) {
            ws.isStreamer = true;
            ws.role = 'streamer';
            activeStreamer = ws;
            stats.streamerConnected = true;
            stats.streamerName = ws.streamerName || 'Android Camera';
            console.log(`[CAMERA] Auto-registered active streamer: ${stats.streamerName}`);
            broadcastJsonToWeb({
              type: 'streamer_status',
              connected: true,
              name: stats.streamerName
            });
          }

          if (firstByte === 0x01) {
            // Cache SPS/PPS config
            cachedH264Config = Buffer.from(message);
            console.log(`[H264] Cached SPS/PPS config (${message.length} bytes)`);
          } else if (firstByte === 0x02) {
            stats.totalFrames++;
            if (stats.totalFrames % 60 === 1) {
              console.log(`[H264] Relaying video frame #${stats.totalFrames} (${message.length} bytes) to ${webClients.size} viewers`);
            }
          }

          stats.bytesReceived += message.length;
          frameCountWindow++;
          bytesCountWindow += message.length;

          // Broadcast H.264 frame to all web viewers
          broadcastBinaryToWeb(message);
        }
        return;
      }

    } else {
      // ────────────────── 4. JSON Control & Protocol Messages ──────────────────
      try {
        const text = message.toString();
        const data = JSON.parse(text);

        if (data.type === 'register') {
          if (data.role === 'streamer') {
            ws.isStreamer = true;
            ws.role = 'streamer';
            ws.streamerName = data.name || 'Android Camera';
            activeStreamer = ws;
            stats.streamerConnected = true;
            stats.streamerName = ws.streamerName;
            console.log(`[CAMERA] Registered streamer: ${ws.streamerName}`);
            
            broadcastJsonToWeb({
              type: 'streamer_status',
              connected: true,
              name: ws.streamerName,
            });
          } else if (data.role === 'esp32') {
            ws.role = 'esp32';
            esp32Client = ws;
            stats.esp32Connected = true;
            console.log(`[ESP32] Registered via JSON from ${ws.clientIp}`);
            broadcastJsonToWeb({ type: 'esp32_status', connected: true });
          } else {
            // Viewer / Web Client
            ws.role = 'web';
            webClients.add(ws);
            stats.viewersCount = webClients.size;
            console.log(`[WEB] Registered viewer from ${ws.clientIp}`);
            sendCachedConfigToViewer(ws);
          }
        } else if (data.type === 'command') {
          // Camera command from Web -> forward to active phone Streamer
          if (activeStreamer && activeStreamer.readyState === WebSocket.OPEN) {
            console.log(`[COMMAND] Forwarding '${data.action}' to Phone Camera`);
            activeStreamer.send(JSON.stringify(data));
          } else {
            ws.send(JSON.stringify({
              type: 'error',
              message: 'Điện thoại chưa kết nối để thực thi lệnh!'
            }));
          }
        } else if (data.type === 'phone_record_status') {
          // Status from Phone Streamer -> broadcast to all web viewers
          broadcastJsonToWeb({
            type: 'phone_record_status',
            data: data.data || data
          });
        } else if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        }
      } catch (e) {
        console.error('Failed to parse text message:', e);
      }
    }
  });

  ws.on('close', () => {
    allClients.delete(ws);
    
    if (ws === esp32Client || ws.role === 'esp32') {
      console.log(`[-] ESP32 disconnected`);
      esp32Client = null;
      stats.esp32Connected = false;
      broadcastJsonToWeb({ type: 'esp32_status', connected: false });
    }

    if (ws === activeStreamer || ws.role === 'streamer') {
      console.log(`[-] Streamer disconnected: ${stats.streamerName}`);
      activeStreamer = null;
      stats.streamerConnected = false;
      stats.streamerName = 'None';
      stats.currentFps = 0;
      stats.currentBitrateKbps = 0;
      cachedH264Config = null;
      broadcastJsonToWeb({
        type: 'streamer_status',
        connected: false,
        name: 'None',
      });
    }

    if (webClients.has(ws) || ws.role === 'web') {
      webClients.delete(ws);
      console.log(`[-] Web viewer disconnected. Total viewers: ${webClients.size}`);
    }

    stats.viewersCount = webClients.size;
  });

  ws.on('error', (err) => {
    console.error(`[WS Error] ${ws.clientIp}:`, err.message);
  });
});

// Heartbeat â€” detect zombie disconnects (5 seconds)
const HEARTBEAT_MS = 5000;
const heartbeat = setInterval(() => {
  allClients.forEach((ws) => {
    if (!ws.isAlive) {
      console.log('! Zombie connection terminated:', ws.clientIp, ws.role);
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeat));

// REST API for diagnostics & mobile app helper
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    port: PORT,
    localIps: getLocalIpAddresses(),
    stats: {
      ...stats,
      esp32Connected: !!esp32Client,
      streamerConnected: !!activeStreamer,
      viewersCount: webClients.size,
      totalSockets: allClients.size,
      uptimeSeconds: Math.floor((Date.now() - stats.serverStartTime) / 1000),
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIpAddresses();
  console.log('====================================================');
  console.log(`🚀 Unified CamStream & Boat RC Server on port ${PORT}`);
  console.log(`🛥️ Boat RC: ESP32 Binary Protocol & Telemetry`);
  console.log(`📹 Video:   H.264 Low-Latency Stream (JMuxer)`);
  console.log('----------------------------------------------------');
  console.log(`🌐 Web Cockpit:  http://localhost:${PORT}`);
  ips.forEach(ip => {
    console.log(`📱 LAN Web & WS: http://${ip.address}:${PORT}`);
  });
  console.log('====================================================');
});
