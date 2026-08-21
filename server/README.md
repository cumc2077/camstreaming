# BoatCam Cockpit FPV & RC Server (Hệ thống điều khiển Thuyền RC GPS & Camera Stream)

Hệ thống Server Node.js hợp nhất toàn diện phục vụ cho:
1. **Điều khiển Thuyền RC ESP32 & Giám sát GPS thời gian thực** (Binary WebSocket Protocol).
2. **Truyền Video Live Camera FPV H.264 từ điện thoại Android** (WebCodecs / JMuxer).
3. **Giao diện Cockpit FPV cao cấp** hỗ trợ bản đồ vệ tinh Google Satellite, tay cầm PS4 Gamepad, bàn phím, điều khiển đèn Flash/đổi camera/ghi hình từ xa.

---

## 🌟 Tính năng chính

- **WebSocket Router hợp nhất**: Quản lý đồng thời kết nối từ ESP32 (Đò), Điện thoại Android (Camera) và Trình duyệt Web (Cockpit UI).
- **Video Live FPV H.264 không độ trễ**: Giải mã trực tiếp bằng phần cứng thông qua JMuxer / fMP4.
- **Bản đồ vệ tinh Leaflet GPS**: Tự động theo dõi vị trí thuyền theo thời gian thực, vẽ vết di chuyển, lưu Home Point và tính khoảng cách chính xác.
- **Điều khiển tay cầm PS4 & Bàn phím**:
  - Cần ga L2 / Phím `W/S`: Điều tốc ESC (1000 - 2000 µs).
  - Cần lái Rx / Phím `A/D`: Servo bánh lái (1000 - 2000 µs).
  - Phím `Space`: Ngắt ga khẩn cấp.
  - Phím `H`: Thiết lập Home Point.
- **Trim bánh lái điện tử**: Nút tinh chỉnh +/- 5 µs và lưu trạng thái vào LocalStorage.
- **Điều khiển Camera từ xa**:
  - Bật/Tắt đèn Flashlight của điện thoại.
  - Chuyển đổi camera trước/sau.
  - Ghi hình MP4 chất lượng gốc trực tiếp trên thẻ nhớ điện thoại.
  - Ghi video WebM trên trình duyệt & Chụp ảnh.
  - Bộ lọc hình ảnh FPV (Night Vision, Tương phản, Đen trắng).
- **Chế độ hiển thị FPV linh hoạt**:
  - **FPV Cam (PiP)**: Camera chính toàn màn hình + Bản đồ nhỏ ở góc.
  - **Bản đồ (PiP)**: Bản đồ chính toàn màn hình + Camera nhỏ ở góc.
  - **Chia đôi (Split)**: Trái xem Camera, Phải xem Bản đồ vệ tinh.

---

## 📁 Cấu trúc thư mục

```text
.
├── arduino/
│   └── esp/
│       └── esp.ino             # Firmware ESP32 (Điều khiển Servo, ESC, GPS)
├── public/
│   ├── index.html              # Giao diện Cockpit FPV Web
│   ├── app.js                  # Logic WebSocket, Bản đồ GPS, Gamepad, H.264
│   ├── h264-player.js          # Player giải mã video H.264 fMP4
│   ├── jmuxer.min.js           # Thư viện fMP4 demuxer
│   └── style.css               # Phong cách giao diện FPV Cockpit
├── package.json
└── server.js                   # WebSocket Server hợp nhất
```

---

## 🚀 Cài đặt & Khởi động Server

### 1. Cài đặt thư viện:
```bash
npm install
```

### 2. Chạy server:
```bash
npm start
```
Mặc định server sẽ lắng nghe tại cổng `3000`:
- **Giao diện Cockpit:** `http://localhost:3000`
- **LAN Access:** `http://<IP_LAN_CUA_MAY>:3000`
- **WebSocket URL:** `ws://<IP_LAN_CUA_MAY>:3000`

---

## ⚙️ Cấu hình thiết bị kết nối

### 1. Cấu hình ESP32 (Firmware `arduino/esp/esp.ino`):
```cpp
const char* ssid = "TEN_WIFI";
const char* password = "MAT_KHAU_WIFI";
const char* server_host = "IP_MAY_CHAY_SERVER"; // Ví dụ: 192.168.1.184
const int server_port = 3000;
```

### 2. Cấu hình App Android CamStream:
1. Mở ứng dụng **CamStream** trên điện thoại.
2. Vào phần **Cài đặt** (⚙️).
3. Nhập **Server URL**: `ws://IP_MAY_CHAY_SERVER:3000`
4. Bấm **Stream**.
