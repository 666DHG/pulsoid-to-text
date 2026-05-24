# pulsoid to text

## 快速使用

**前置准备**：
1. 需要 Node.js 22+
2. 注册一个 PULSOID 账号，并在 `Dashboard > Widgets` 创建一个心率小部件，获取其 URL，格式为 `https://pulsoid.net/widget/view/<UUID>`
3. 心率设备接入 PULSOID

```bash
# 订阅实时数据流
node pulsoid-bpm.js https://pulsoid.net/widget/view/<你的小部件ID>

# 测试模式（模拟 BPM 数据，无需设备）
node pulsoid-bpm.js https://pulsoid.net/widget/view/<任意ID> --test

# 自定义输出路径 + 静默运行
node pulsoid-bpm.js <URL> --output C:/obs/bpm.txt --quiet
```

## 命令行选项

| 选项 | 说明 |
|------|------|
| `<URL>` | PULSOID 小部件链接（必填） |
| `--output, -o <路径>` | 输出文件路径，默认 `./bpm.txt` |
| `--test, -t` | 使用模拟数据，无需真实设备 |
| `--quiet, -q` | 静默模式，仅显示错误 |
| `--help, -h` | 显示帮助信息 |

## 工作原理

```
用户输入 URL
    │
    ├── 测试模式？
    │   └── 是 → 使用内置测试 WebSocket（模拟数据流）
    │
    └── 否 → ① 从 URL 中提取小部件 UUID
              │
              ② POST 到公开的 PULSOID JSON-RPC 接口
              │  获取数据流地址（ramielUrl）
              │
              ③ 建立 WebSocket 长连接
              │  接收数据: { data: { heartRate: <BPM> } }
              │
              ④ 解析 BPM，原子写入 .txt
              │  先写 tmp → rename，防止读到半截文件
              │
              ⑤ 断线自动重连（指数退避：1s → 2s → 4s → 最多 30s）
```

## 免责声明

本项目仅供技术学习使用，MIT 协议授权。使用本脚本可能违反 PULSOID 服务条款，作者不承担任何责任。

> 本文档由 Deepseek V4 协助编写