const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const { WebSocketServer, WebSocket } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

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

// Server stats state
const stats = {
  streamerConnected: false,
  streamerName: 'None',
  viewersCount: 0,
  totalFrames: 0,
  bytesReceived: 0,
  currentFps: 0,
  currentBitrateKbps: 0,
  serverStartTime: Date.now(),
};

// Rate calculation variables
let frameCountWindow = 0;
let bytesCountWindow = 0;
let lastRateTime = Date.now();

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

  // Broadcast stats to all connected viewers every second
  broadcastJsonToViewers({
    type: 'stats',
    data: {
      streamerConnected: stats.streamerConnected,
      streamerName: stats.streamerName,
      viewersCount: stats.viewersCount,
      totalFrames: stats.totalFrames,
      currentFps: stats.currentFps,
      currentBitrateKbps: stats.currentBitrateKbps,
      uptimeSeconds: Math.floor((Date.now() - stats.serverStartTime) / 1000),
    }
  });
}, 1000);

// Connected clients tracking
const clients = new Set();
let activeStreamer = null;

// Cached H.264 SPS/PPS configuration (type 0x01 packet)
// Sent to new viewers so they can join mid-stream
let cachedH264Config = null;

function broadcastJsonToViewers(data) {
  const message = JSON.stringify(data);
  for (const client of clients) {
    if (client !== activeStreamer && client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

wss.on('connection', (ws, req) => {
  clients.add(ws);
  ws.isStreamer = false;
  ws.clientIp = req.socket.remoteAddress;

  // Update viewers count
  stats.viewersCount = Array.from(clients).filter(c => !c.isStreamer).length;

  console.log(`[+] Client connected from ${ws.clientIp}. Total clients: ${clients.size}`);

  // Send initial welcome & stats
  ws.send(JSON.stringify({
    type: 'welcome',
    message: 'CamStream WebSocket Server connected',
    streamerConnected: stats.streamerConnected,
    streamerName: stats.streamerName,
    viewersCount: stats.viewersCount,
  }));

  // If a streamer is already active and we have cached H.264 config,
  // send it to the new viewer so they can start decoding immediately
  if (cachedH264Config && !ws.isStreamer && stats.streamerConnected) {
    ws.send(cachedH264Config, { binary: true });
    console.log(`[H264] Sent cached SPS/PPS config to new viewer from ${ws.clientIp}`);

    // Request a keyframe from the streamer so the new viewer gets a clean start
    if (activeStreamer && activeStreamer.readyState === WebSocket.OPEN) {
      activeStreamer.send(JSON.stringify({
        type: 'command',
        action: 'request_keyframe'
      }));
    }
  }

  ws.on('message', (message, isBinary) => {
    if (isBinary) {
      // Binary message = H.264 encoded data packet
      // Protocol: [1 byte type][payload]
      //   type 0x01 = Config (SPS/PPS)
      //   type 0x02 = Video Frame

      if (!ws.isStreamer) {
        ws.isStreamer = true;
        activeStreamer = ws;
        stats.streamerConnected = true;
        stats.streamerName = ws.streamerName || 'Android Camera';
        stats.viewersCount = Array.from(clients).filter(c => !c.isStreamer).length;
        console.log(`[CAMERA] Auto-registered active streamer: ${stats.streamerName}`);
      }

      // Parse packet type
      const packetType = message[0];

      if (packetType === 0x01) {
        // H.264 Configuration (SPS + PPS) - cache for new viewers
        cachedH264Config = Buffer.from(message);
        console.log(`[H264] Cached SPS/PPS config (${message.length} bytes)`);
      } else if (packetType === 0x02) {
        // Video frame - update stats
        stats.totalFrames++;
        if (stats.totalFrames % 60 === 1) {
          console.log(`[H264] Relaying video frame #${stats.totalFrames} (${message.length} bytes) to ${clients.size - 1} viewers`);
        }
      } else {
        console.log(`[H264] Unknown binary packet type: 0x${packetType.toString(16)} (${message.length} bytes)`);
      }

      stats.bytesReceived += message.length;
      frameCountWindow++;
      bytesCountWindow += message.length;

      // Broadcast binary H.264 data to all viewers
      for (const client of clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          // Backpressure check: don't buffer if client is lagging
          if (client.bufferedAmount < 4 * 1024 * 1024) {
            client.send(message, { binary: true });
          }
        }
      }
    } else {
      // Text / JSON control message
      try {
        const text = message.toString();
        const data = JSON.parse(text);

        if (data.type === 'register') {
          if (data.role === 'streamer') {
            ws.isStreamer = true;
            ws.streamerName = data.name || 'Android Camera';
            activeStreamer = ws;
            stats.streamerConnected = true;
            stats.streamerName = ws.streamerName;
            stats.viewersCount = Array.from(clients).filter(c => !c.isStreamer).length;
            console.log(`[CAMERA] Registered streamer: ${ws.streamerName}`);
            
            broadcastJsonToViewers({
              type: 'streamer_status',
              connected: true,
              name: ws.streamerName,
            });
          } else {
            ws.isStreamer = false;
            stats.viewersCount = Array.from(clients).filter(c => !c.isStreamer).length;

            // Send cached config to viewer that just registered
            if (cachedH264Config && stats.streamerConnected) {
              ws.send(cachedH264Config, { binary: true });
              console.log(`[H264] Sent cached config to registered viewer`);
            }
          }
        } else if (data.type === 'command') {
          // Command from Web Viewer -> forward to active phone Streamer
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
          broadcastJsonToViewers({
            type: 'phone_record_status',
            data: data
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
    clients.delete(ws);
    if (ws === activeStreamer || ws.isStreamer) {
      console.log(`[-] Streamer disconnected: ${stats.streamerName}`);
      activeStreamer = null;
      stats.streamerConnected = false;
      stats.streamerName = 'None';
      stats.currentFps = 0;
      stats.currentBitrateKbps = 0;
      cachedH264Config = null; // Clear cached config when streamer disconnects
      broadcastJsonToViewers({
        type: 'streamer_status',
        connected: false,
        name: 'None',
      });
    } else {
      console.log(`[-] Viewer disconnected. Total clients: ${clients.size}`);
    }
    stats.viewersCount = Array.from(clients).filter(c => !c.isStreamer).length;
  });

  ws.on('error', (err) => {
    console.error(`WebSocket error from ${ws.clientIp}:`, err.message);
  });
});

// REST API for checking status
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    port: PORT,
    localIps: getLocalIpAddresses(),
    stats: {
      ...stats,
      clientsCount: clients.size,
      uptimeSeconds: Math.floor((Date.now() - stats.serverStartTime) / 1000),
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIpAddresses();
  console.log('====================================================');
  console.log(`🚀 CamStream Server is running on port ${PORT}`);
  console.log(`📹 Codec: H.264 | Resolution: 1920×1080 Full HD`);
  console.log('----------------------------------------------------');
  console.log(`🌐 Web Dashboard: http://localhost:${PORT}`);
  ips.forEach(ip => {
    console.log(`📱 LAN Access:    http://${ip.address}:${PORT}`);
    console.log(`📹 WebSocket URL: ws://${ip.address}:${PORT}`);
  });
  console.log('====================================================');
});
