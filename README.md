# CamStream

A real-time video streaming application that enables live camera feed transmission from Android devices to a web-based viewer using H.264 encoding and WebSocket communication.

## Features

- **Real-time Video Streaming**: Stream live camera feed from Android device to web browser
- **H.264 Encoding**: Efficient video compression using H.264 codec
- **WebSocket Communication**: Low-latency bidirectional communication
- **Video Recording**: Record streaming sessions directly on the device
- **Web Player**: Browser-based H.264 video player with jMuxer
- **Settings Management**: Adjustable streaming parameters and configurations
- **Status Indicators**: Real-time connection and stream status monitoring

## Project Structure

```
CamStream/
├── CamStream/              # Android application
│   ├── app/
│   │   ├── src/main/
│   │   │   ├── java/com/camstream/app/
│   │   │   │   ├── MainActivity.kt
│   │   │   │   ├── camera/
│   │   │   │   │   └── H264Encoder.kt
│   │   │   │   ├── network/
│   │   │   │   │   └── WebSocketClient.kt
│   │   │   │   ├── recording/
│   │   │   │   │   └── VideoRecorder.kt
│   │   │   │   ├── ui/
│   │   │   │   │   ├── components/
│   │   │   │   │   ├── screens/
│   │   │   │   │   └── theme/
│   │   │   │   └── viewmodel/
│   │   │   │       └── CameraViewModel.kt
│   │   │   └── res/
│   │   └── build.gradle.kts
│   ├── build.gradle.kts
│   ├── settings.gradle.kts
│   └── gradle.properties
│
└── server/                 # Node.js streaming server
    ├── server.js
    ├── package.json
    └── public/
        ├── index.html
        ├── app.js
        ├── h264-player.js
        ├── style.css
        ├── jmuxer.min.js
```

## Requirements

### Android App
- Android SDK 30+
- Kotlin 1.9+
- Gradle 8.0+
- Camera permissions on device

### Server
- Node.js 14+
- npm or yarn
- WebSocket support

## Installation

### Android App Setup

1. Clone the repository:
```bash
git clone https://github.com/cumc2077/camstreaming.git
cd CamStream
```

2. Open in Android Studio or build from command line:
```bash
./gradlew build
```

3. Deploy to device:
```bash
./gradlew installDebug
```

### Server Setup

1. Navigate to server directory:
```bash
cd server
```

2. Install dependencies:
```bash
npm install
```

3. Start the server:
```bash
npm start
```

The server will start on `http://localhost:3000` by default.

## Usage

1. **Start the server** on your machine
2. **Launch the app** on your Android device
3. **Configure settings** in the app with your server's IP address
4. **Start streaming** and open `http://your-server-ip:3000` in a web browser
5. **View the live feed** in the web player

## Architecture

### Components

- **MainActivity**: Main UI entry point with Jetpack Compose
- **H264Encoder**: Encodes camera frames to H.264 format
- **WebSocketClient**: Manages WebSocket connection to streaming server
- **VideoRecorder**: Handles local video recording
- **CameraViewModel**: MVVM architecture for state management
- **CameraScreen**: Main camera UI component
- **SettingsSheet**: Configuration UI for streaming parameters

### Communication Flow

```
Android Device (Camera) 
  → H264Encoder 
  → WebSocketClient 
  → Server 
  → Web Browser (jMuxer Player)
```

## Technologies Used

### Android
- Kotlin
- Jetpack Compose
- CameraX
- WebSockets
- Coroutines

### Server
- Node.js
- Express.js
- WebSocket (ws)
- jMuxer (H.264 video player)

## Configuration

### Android App Settings
- Server IP address
- Server port
- Video bitrate
- Video resolution
- Frame rate

### Server Configuration
- Port (default: 3000)
- Connection limits
- Buffer size

## Troubleshooting

### Connection Issues
- Ensure both devices are on the same network
- Check firewall settings
- Verify correct server IP and port

### Video Encoding Problems
- Check device camera permissions
- Ensure sufficient device storage
- Monitor CPU usage

### Playback Issues
- Verify browser supports H.264 decoding
- Check network bandwidth
- Ensure WebSocket connection is stable

## Performance Considerations

- Adjust video resolution based on network bandwidth
- Lower bitrate for better compatibility on slow networks
- Monitor device temperature and battery usage
- Use hardware acceleration when available

## Contributing

Contributions are welcome! Please feel free to submit pull requests or open issues for bugs and feature requests.

## License

This project is open source and available under the MIT License.

## Support

For issues, questions, or suggestions, please visit the [GitHub Issues](https://github.com/cumc2077/camstreaming/issues) page.

## Author

Created by cumc2077

---

**Last Updated**: August 2026

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
