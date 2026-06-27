// ════════════════════════════════════════════════════════════
// /collab — 协作模式：多终端共享会话
// ════════════════════════════════════════════════════════════
// 命令：
//   /collab start [port]   启动协作服务器（默认 7777）
//   /collab stop            停止协作服务器
//   /collab status          查看状态 + URL + 在线人数
//   /collab sync            把当前会话全量推送到协作服务器
//
// 启动后：
//   - 本机浏览器打开 http://localhost:7777/
//   - 手机连同一 WiFi，访问 http://<你电脑IP>:7777/
//   - 其他终端用 fm --collab ws://<IP>:7777/upgrade 加入
//
// 同步机制：每次 AI 回复完，自动 push 一条消息到协作服务器
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts'
import { getCollabServer, startCollabServer, stopCollabServer } from '../services/collab.ts'
import { randomUUID } from 'crypto'

export const collabCommand: CommandDef = {
  name: 'collab',
  description: '协作模式：多终端共享会话（手机/其他电脑可实时查看）',
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'status'

    // /collab start [port]
    if (sub === 'start') {
      const port = parseInt(ctx.args[1] ?? '7777', 10)
      if (isNaN(port) || port < 1 || port > 65535) {
        ctx.store?.addErrorCard(`端口无效: ${ctx.args[1]}（1-65535）`)
        return
      }
      try {
        const srv = await startCollabServer(port)
        const ip = srv.getLocalIp()
        ctx.store?.addSystemCard(
          `✓ 协作服务器已启动\n\n` +
          `本机访问: http://localhost:${port}/\n` +
          `手机访问: http://${ip}:${port}/  (手机需连同一 WiFi)\n` +
          `WS 端点:  ws://${ip}:${port}/upgrade  (其他 fm 终端)\n\n` +
          `在线: ${srv.getMessageCount()} 条消息已同步\n` +
          `停止: /collab stop`,
        )
        // 自动 sync 当前会话
        const messages = ctx.session.getMessages()
        for (const m of messages) {
          srv.pushLocalMessage({
            id: m.id || randomUUID(),
            clientId: srv.clientId,
            role: m.role === 'tool' ? 'system' : (m.role as 'user' | 'assistant' | 'system'),
            content: m.content,
            timestamp: m.timestamp,
          })
        }
      } catch (e: any) {
        ctx.store?.addErrorCard(`启动失败: ${e?.message || e}\n可能是端口 ${port} 被占用，换个端口试试`)
      }
      return
    }

    // /collab stop
    if (sub === 'stop') {
      await stopCollabServer()
      ctx.store?.addSystemCard('✓ 协作服务器已停止')
      return
    }

    // /collab sync
    if (sub === 'sync') {
      const srv = getCollabServer()
      if (!srv || !srv.isRunning) {
        ctx.store?.addErrorCard('协作服务器未启动，先用 /collab start')
        return
      }
      const messages = ctx.session.getMessages()
      for (const m of messages) {
        srv.pushLocalMessage({
          id: m.id || randomUUID(),
          clientId: srv.clientId,
          role: m.role === 'tool' ? 'system' : (m.role as 'user' | 'assistant' | 'system'),
          content: m.content,
          timestamp: m.timestamp,
        })
      }
      ctx.store?.addSystemCard(`✓ 已同步 ${messages.length} 条消息到协作服务器`)
      return
    }

    // /collab status
    const srv = getCollabServer()
    if (!srv || !srv.isRunning) {
      ctx.store?.addSystemCard(
        '协作模式未启动\n\n' +
        '用法:\n' +
        '  /collab start [port]  启动协作服务器（默认 7777）\n' +
        '  /collab stop           停止\n' +
        '  /collab sync           把当前会话推送到协作服务器\n' +
        '  /collab status         查看状态\n\n' +
        '启动后：\n' +
        '  - 本机浏览器开 http://localhost:7777/\n' +
        '  - 手机连同一 WiFi，访问 http://<电脑IP>:7777/',
      )
      return
    }
    const ip = srv.getLocalIp()
    ctx.store?.addSystemCard(
      `协作服务器运行中\n\n` +
      `本机: http://localhost:${srv.port}/\n` +
      `手机: http://${ip}:${srv.port}/\n\n` +
      `已同步: ${srv.getMessageCount()} 条消息\n` +
      `客户端 ID: ${srv.clientId.slice(0, 8)}\n\n` +
      `停止: /collab stop`,
    )
  },
}
