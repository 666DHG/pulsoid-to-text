# pulsoid to text

## Quick Start

**Prerequisites**:
1. Node.js 22+
2. Register a PULSOID account, create a heart rate widget in `Dashboard > Widgets`, and get its URL: `https://pulsoid.net/widget/view/<UUID>`
3. Connect your heart rate device to PULSOID

```bash
# Subscribe to live data stream
node pulsoid-bpm.js https://pulsoid.net/widget/view/<your-widget-id>

# Test mode (simulated BPM, no device needed)
node pulsoid-bpm.js https://pulsoid.net/widget/view/<any-id> --test

# Custom output path + silent mode
node pulsoid-bpm.js <URL> --output C:/obs/bpm.txt --quiet
```

## Options

| Option | Description |
|--------|-------------|
| `<URL>` | PULSOID widget URL (required) |
| `--output, -o <path>` | Output file path (default: `./bpm.txt`) |
| `--test, -t` | Use simulated data — no real device needed |
| `--quiet, -q` | Suppress logs, only show errors |
| `--help, -h` | Show help |

## How It Works

```
User enters widget URL
    │
    ├── Test mode?
    │   └── Yes → Use built-in test WebSocket (simulated data stream)
    │
    └── No → ① Extract widget UUID from URL
              │
              ② POST to public PULSOID JSON-RPC endpoint
              │  Retrieve data stream address (ramielUrl)
              │
              ③ Open WebSocket connection
              │  Incoming data: { data: { heartRate: <BPM> } }
              │
              ④ Parse BPM, atomic write to .txt
                 Write to tmp → rename, prevents partial reads
              │
              ⑤ Auto-reconnect on disconnect
                 Exponential backoff: 1s → 2s → 4s → max 30s
```

## Disclaimer

This project is for educational use only, licensed under MIT. Use may violate PULSOID's Terms of Service. The author assumes no liability.

> This document was written with the assistance of Deepseek V4
