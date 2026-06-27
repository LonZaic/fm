// ════════════════════════════════════════════════════════════
// services/collab.ts — 协作模式：多终端共享会话（CRDT 同步）
// ════════════════════════════════════════════════════════════
// 设计：
//   1. 启动一个轻量 WebSocket 服务器（默认 localhost:7777）
//   2. 其他终端/手机连接到 ws://<你的IP>:7777 即可加入
//   3. 用 LWW (Last-Write-Wins) Map 作为简化 CRDT：
//      每条消息有 clientId+timestamp，后写覆盖先写，自动收敛
//   4. 新连接加入时，自动 sync 当前完整历史
//   5. 任何客户端发消息 → 广播给所有人
//
// 使用场景：
//   - 团队 pair programming：一人写代码，另一人手机上看
//   - 多人围观：AI 在某终端跑，其他人手机连上看实时进度
//   - 多 agent 协作：电脑开多个终端连同一会话，每个跑一个 agent
//
// 不依赖外部库：用 Node.js 内置 http + ws 协议手写（轻量）
// ════════════════════════════════════════════════════════════
import { createServer, type Server, type IncomingMessage } from 'http'
import { Socket } from 'net'
import { randomUUID } from 'crypto'

export interface CollabMessage {
  id: string           // 消息 UUID（CRDT key）
  clientId: string     // 发送者 ID
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: number
}

export interface CollabEvent {
  type: 'hello' | 'sync' | 'message' | 'presence' | 'bye'
  clientId?: string
  messages?: CollabMessage[]
  message?: CollabMessage
  presence?: { clientId: string; name: string }[]
}

// ─── CRDT 存储：LWW Map ────────────────────────────────

/** LWW Map：每条消息按 id 存储，后写覆盖先写（自动收敛） */
class LWWMap {
  private map = new Map<string, CollabMessage>()

  set(msg: CollabMessage): boolean {
    const existing = this.map.get(msg.id)
    // LWW: 已存在且更新的不覆盖
    if (existing && existing.timestamp >= msg.timestamp) return false
    this.map.set(msg.id, msg)
    return true
  }

  get(id: string): CollabMessage | undefined {
    return this.map.get(id)
  }

  all(): CollabMessage[] {
    return Array.from(this.map.values()).sort((a, b) => a.timestamp - b.timestamp)
  }

  size(): number {
    return this.map.size
  }
}

// ─── 协作服务器 ───────────────────────────────────────

export class CollabServer {
  private http: Server
  private sockets = new Set<Socket>()
  private messages = new LWWMap()
  private presence = new Map<string, { name: string; lastSeen: number }>()
  public readonly clientId = randomUUID()
  public port: number = 0
  public isRunning = false

  constructor() {
    this.http = createServer((req, res) => this.handleHttp(req, res))
    this.http.on('connection', (s) => {
      this.sockets.add(s)
      s.on('close', () => this.sockets.delete(s))
    })
  }

  /** 启动协作服务器 */
  async start(port = 7777): Promise<number> {
    return new Promise((resolve, reject) => {
      this.http.listen(port, () => {
        this.isRunning = true
        this.port = port
        resolve(port)
      })
      this.http.on('error', reject)
    })
  }

  async stop(): Promise<void> {
    if (!this.isRunning) return
    await new Promise<void>((resolve) => {
      this.http.close(() => {
        this.isRunning = false
        resolve()
      })
    })
    for (const s of this.sockets) s.destroy()
    this.sockets.clear()
  }

  /** HTTP 接口：手机浏览器 GET / 拿到完整会话 HTML */
  private handleHttp(req: IncomingMessage, res: any): void {
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(this.renderHtml())
      return
    }
    if (req.url === '/api/messages') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ messages: this.messages.all(), presence: Array.from(this.presence.entries()) }))
      return
    }
    if (req.url?.startsWith('/upgrade') && req.headers.upgrade === 'websocket') {
      this.handleWsUpgrade(req, res)
      return
    }
    res.writeHead(404)
    res.end('Not Found')
  }

  /** 渲染手机端 HTML（轮询 /api/messages 拿最新） */
  private renderHtml(): string {
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>fm 协作</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, system-ui, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 12px; }
  .msg { padding: 10px 12px; border-radius: 10px; margin-bottom: 8px; max-width: 100%; word-wrap: break-word; }
  .user { background: #1f6feb; }
  .assistant { background: #238636; white-space: pre-wrap; }
  .system { background: #424f57; font-size: 12px; }
  .head { font-size: 11px; opacity: 0.8; margin-bottom: 4px; }
  .presence { position: fixed; top: 8px; right: 8px; background: #21262d; padding: 4px 8px; border-radius: 12px; font-size: 11px; }
</style>
</head>
<body>
<div class="presence" id="p">0 在线</div>
<div id="m"></div>
<script>
let lastLen = 0;
async function poll() {
  try {
    const r = await fetch('/api/messages');
    const d = await r.json();
    const el = document.getElementById('m');
    if (d.messages.length !== lastLen) {
      lastLen = d.messages.length;
      el.innerHTML = d.messages.map(m =>
        '<div class="msg ' + m.role + '"><div class="head">' + m.role + ' · ' + new Date(m.timestamp).toLocaleTimeString() +
        '</div>' + escapeHtml(m.content) + '</div>'
      ).join('');
      window.scrollTo(0, document.body.scrollHeight);
    }
    document.getElementById('p').textContent = (d.presence?.length || 0) + ' 在线';
  } catch (e) {}
}
function escapeHtml(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
poll();
setInterval(poll, 1500);
</script>
</body>
</html>`
  }

  /** WebSocket 升级：实现 RFC 6455 子集（无依赖） */
  private handleWsUpgrade(req: IncomingMessage, socket: Socket): void {
    // 简化：手写 WebSocket 握手 + 帧解析
    const key = req.headers['sec-websocket-key'] as string
    if (!key) { socket.destroy(); return }

    const accept = require('crypto').createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    )

    const clientId = randomUUID()
    this.presence.set(clientId, { name: '匿名', lastSeen: Date.now() })

    // 先发 sync（完整历史）
    this.sendEvent(socket, { type: 'sync', messages: this.messages.all(), clientId })
    // 广播 presence
    this.broadcastPresence()

    socket.on('data', (buf: Buffer) => {
      try {
        const evt = this.parseFrame(buf)
        if (!evt) return
        if (evt.type === 'message' && evt.message) {
          // LWW 合并到本地
          if (this.messages.set(evt.message)) {
            // 广播给其他客户端
            this.broadcast({ type: 'message', message: evt.message }, socket)
          }
        } else if (evt.type === 'hello' && evt.clientId) {
          if (this.presence.has(clientId)) {
            this.presence.set(clientId, { name: '匿名', lastSeen: Date.now() })
          }
          this.broadcastPresence()
        }
      } catch {
        // 解析失败，忽略
      }
    })

    socket.on('close', () => {
      this.presence.delete(clientId)
      this.broadcastPresence()
    })
  }

  /** 主终端（非 WebSocket 客户端）推送一条消息到协作服务器 */
  pushLocalMessage(msg: CollabMessage): void {
    if (this.messages.set(msg)) {
      this.broadcast({ type: 'message', message: msg })
    }
  }

  /** 广播事件给所有连接的客户端 */
  private broadcast(evt: CollabEvent, except?: Socket): void {
    for (const s of this.sockets) {
      if (s === except || s.destroyed) continue
      this.sendEvent(s, evt)
    }
  }

  private broadcastPresence(): void {
    const presence = Array.from(this.presence.entries()).map(([clientId, v]) => ({ clientId, name: v.name }))
    this.broadcast({ type: 'presence', presence })
  }

  /** 发送 JSON 事件给单个 socket（WebSocket 帧） */
  private sendEvent(socket: Socket, evt: CollabEvent): void {
    const payload = JSON.stringify(evt)
    const data = Buffer.from(payload)
    const frame = this.encodeFrame(data)
    if (!socket.destroyed) socket.write(frame)
  }

  /** 编码 WebSocket 帧（服务端→客户端不掩码） */
  private encodeFrame(data: Buffer): Buffer {
    const len = data.length
    let header: Buffer
    if (len < 126) {
      header = Buffer.alloc(2)
      header[0] = 0x81 // FIN + text frame
      header[1] = len
    } else if (len < 65536) {
      header = Buffer.alloc(4)
      header[0] = 0x81
      header[1] = 126
      header.writeUInt16BE(len, 2)
    } else {
      header = Buffer.alloc(10)
      header[0] = 0x81
      header[1] = 127
      header.writeBigUInt64BE(BigInt(len), 2)
    }
    return Buffer.concat([header, data])
  }

  /** 解析 WebSocket 帧（客户端→服务端带掩码） */
  private parseFrame(buf: Buffer): CollabEvent | null {
    if (buf.length < 6) return null
    const opcode = buf[0]! & 0x0f
    if (opcode !== 1) return null // 只处理 text frame
    let payloadLen = buf[1]! & 0x7f
    let offset = 2
    if (payloadLen === 126) {
      payloadLen = buf.readUInt16BE(2)
      offset = 4
    } else if (payloadLen === 127) {
      payloadLen = Number(buf.readBigUInt64BE(2))
      offset = 10
    }
    const mask = Buffer.from(buf.subarray(offset, offset + 4))
    offset += 4
    const payload = Buffer.from(buf.subarray(offset, offset + payloadLen))
    // 解掩码
    for (let i = 0; i < payload.length; i++) {
      payload[i] = payload[i]! ^ mask[i % 4]!
    }
    try {
      return JSON.parse(payload.toString('utf-8')) as CollabEvent
    } catch {
      return null
    }
  }

  /** 获取本机局域网 IP（给手机连接用） */
  getLocalIp(): string {
    try {
      const nets = require('os').networkInterfaces()
      for (const name of Object.keys(nets)) {
        for (const net of nets[name]!) {
          if (net.family === 'IPv4' && !net.internal) {
            return net.address
          }
        }
      }
    } catch {}
    return '127.0.0.1'
  }

  /** 当前消息数 */
  getMessageCount(): number {
    return this.messages.size()
  }
}

// ─── 全局单例 ───────────────────────────────────────

let globalServer: CollabServer | null = null

export function getCollabServer(): CollabServer | null {
  return globalServer
}

export async function startCollabServer(port = 7777): Promise<CollabServer> {
  if (globalServer && globalServer.isRunning) return globalServer
  globalServer = new CollabServer()
  await globalServer.start(port)
  return globalServer
}

export async function stopCollabServer(): Promise<void> {
  if (globalServer) {
    await globalServer.stop()
    globalServer = null
  }
}
