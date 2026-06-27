// ============================================================
// core/pty/bridge.ts — PTY ↔ TUI 桥接
// ============================================================
// 职责:
//   1. isInteractiveCommand(cmd) — 检测命令是否需要 PTY 交互
//   2. runInteractivePty(cmd, opts) — 在 PTY 中执行交互式命令
//      - spawn PTY 会话
//      - 设置为活跃 PTY（ptyManager.setActive）
//      - 签发票据（TUI 层 consume 后才能 write）
//      - 等待 PTY 退出（或超时）
//      - 返回累积输出
//   3. emitPtyEvent / onPtyEvent — 事件总线（TUI 层订阅实时输出）
//
// TUI 层（PtyBridge.tsx）的职责:
//   - 轮询 ptyManager.active
//   - 发现活跃 PTY 时:
//     a. 订阅 onData → 实时渲染输出
//     b. 注册 useInput → 转发键盘按键到 PTY
//   - PTY 退出后: 停止转发，恢复正常输入
// ============================================================
import { ptyManager } from './index.js'
import { issue } from './ticket.js'
import { EventEmitter } from 'events'

// ── 交互式命令检测 ──
// 这些命令会读取 stdin / 需要 TTY / 打开全屏编辑器
// spawn 模式下它们会挂起或报错，必须走 PTY

const INTERACTIVE_PATTERNS: RegExp[] = [
  // 包管理器交互式
  /\bnpm\s+init\b/,                          // npm init / npm init -y（-y 虽然非交互，但走 PTY 也无妨）
  /\bnpm\s+create\b/,                        // npm create vite@latest
  /\bnpx\s+create-/,                         // npx create-react-app
  /\bpnpm\s+(init|create)\b/,                // pnpm init / pnpm create
  /\byarn\s+(init|create)\b/,                 // yarn init / yarn create
  /\bbun\s+(init|create)\b/,                  // bun init / bun create

  // REPL / 解释器
  /\bpython3?\s*$/,                          // python（无参数 → REPL）
  /\bpython3?\s+-i\b/,                       // python -i（交互模式）
  /\bipython3?\s*$/,                         // ipython
  /\bnode\s*$/,                              // node（无参数 → REPL）
  /\bbun\s*$/,                               // bun（无参数 → REPL）
  /\birb\s*$/,                               // ruby REPL
  /\blua\s*$/,                               // lua REPL
  /\bphp\s+-a\b/,                            // php 交互模式
  /\bpsql\s*$/,                              // postgres REPL
  /\bmysql\s+(-u\s+\S+\s+)?(-p\b)?/,        // mysql（有 -p → 要输密码）
  /\bmongo\s*$/,                             // mongodb shell
  /\bredis-cli\s*$/,                         // redis CLI

  // 编辑器
  /\bvim?\s+/,                               // vim / vi
  /\bnano\s+/,                               // nano
  /\bemacs\s+/,                              // emacs
  /\bcode\s+/,                               // vscode CLI（打开编辑器）

  // 终端复用 / 远程
  /\bssh\s+/,                                // ssh
  /\bsftp\s+/,                               // sftp
  /\btelnet\s+/,                             // telnet
  /\bmosh\s+/,                               // mobile shell

  // 分页器 / 查看器（全屏）
  /\bless\s+/,                               // less
  /\bmore\s+/,                               // more
  /\bman\s+/,                                // man

  // 系统监控（全屏刷新）
  /\btop\b/,                                 // top
  /\bhtop\b/,                                // htop
  /\bbtop\b/,                                // btop

  // Windows 专属
  /\bpowershell(\.exe)?\s*$/,                // powershell（无参数 → 交互）
  /\bpwsh(\.exe)?\s*$/,                      // pwsh
  /\bcmd(\.exe)?\s*$/,                       // cmd（无参数 → 交互）

  // 通用: read 命令（shell 读取输入）
  /\bread\s+/,                               // read var

  // docker exec -it（交互式容器）
  /\bdocker\s+(exec|run)\s+.*-it\b/,
  /\bdocker\s+(exec|run)\s+.*-i\b/,
]

/**
 * 检测命令是否是交互式的（需要 PTY）
 */
export function isInteractiveCommand(cmd: string): boolean {
  const trimmed = cmd.trim()
  // 空命令不是交互式
  if (!trimmed) return false

  // 如果命令有管道或重定向到文件，通常不是交互式（输出被重定向）
  // 但 ssh | tee 这种仍是交互式，所以只排除 > file 的情况
  if (/>\s*\S+/.test(trimmed) && !/\|\s*tee\b/.test(trimmed)) {
    // 有重定向到文件 → 可能不是交互式
    // 但 vim file > out 这种极少见，仍按交互式处理
  }

  for (const pattern of INTERACTIVE_PATTERNS) {
    if (pattern.test(trimmed)) return true
  }
  return false
}

// ── PTY 事件总线 ──
// TUI 层订阅这些事件来实时渲染 PTY 输出
export interface PtyEventData {
  ptyId: string
  data: string
}
export interface PtyExitEventData {
  ptyId: string
  exitCode: number
  output: string // 完整输出
}

const ptyEvents = new EventEmitter()
ptyEvents.setMaxListeners(50)

/** 订阅 PTY 数据事件（TUI 实时渲染用） */
export function onPtyData(cb: (e: PtyEventData) => void): () => void {
  ptyEvents.on('pty:data', cb)
  return () => ptyEvents.off('pty:data', cb)
}

/** 订阅 PTY 退出事件 */
export function onPtyExit(cb: (e: PtyExitEventData) => void): () => void {
  ptyEvents.on('pty:exit', cb)
  return () => ptyEvents.off('pty:exit', cb)
}

// ── 交互式 PTY 执行 ──

export interface RunPtyOpts {
  timeout?: number
  cwd?: string
  cols?: number
  rows?: number
}

/**
 * 在 PTY 中执行交互式命令
 *
 * 流程:
 * 1. 确定要 spawn 的 shell + 命令
 * 2. spawn PTY 会话
 * 3. 设为活跃 PTY（TUI 会检测到并转发键盘输入）
 * 4. 签发票据
 * 5. 等待退出（或超时 kill）
 * 6. 清理活跃状态
 * 7. 返回输出（截断到 4000 字符，和 spawn 路径一致）
 */
export function runInteractivePty(cmd: string, opts: RunPtyOpts = {}): Promise<string> {
  const timeout = opts.timeout ?? 300_000
  const cwd = opts.cwd ?? process.cwd()
  const cols = opts.cols ?? 100
  const rows = opts.rows ?? 30

  const isWin = process.platform === 'win32'
  // Windows: 用 cmd.exe /c 执行命令（和 spawn 路径一致）
  // Unix: 用 /bin/bash -c
  const command = isWin ? 'cmd.exe' : '/bin/bash'
  const args = isWin ? ['/c', cmd] : ['-c', cmd]

  return new Promise<string>((resolve, reject) => {
    const session = ptyManager.spawn({
      command,
      args,
      cwd,
      cols,
      rows,
      env: {
        // 交互式命令启用颜色（和 spawn 路径相反）
        FORCE_COLOR: '1',
        COLORTERM: 'truecolor',
      },
    })

    // 设为活跃 PTY — TUI 的 PtyBridge 组件会检测到并开始转发键盘输入
    ptyManager.setActive(session.id)

    // 签发票据 — TUI 层 consume 后才能 write（权限控制）
    const ticketResult = issue({ ptyId: session.id, cwd })

    let timedOut = false
    let resolved = false

    const timer = setTimeout(() => {
      timedOut = true
      session.kill()
    }, timeout)

    // 订阅输出 → 通过事件总线通知 TUI
    const unsubData = session.onData((data) => {
      ptyEvents.emit('pty:data', { ptyId: session.id, data } satisfies PtyEventData)
    })

    // 订阅退出
    const unsubExit = session.onExit(({ exitCode }) => {
      if (resolved) return
      resolved = true
      clearTimeout(timer)
      unsubData()
      unsubExit()

      // 清理活跃状态
      ptyManager.setActive(null)

      const output = session.buffer
      ptyEvents.emit('pty:exit', {
        ptyId: session.id,
        exitCode,
        output,
      } satisfies PtyExitEventData)

      // 清理会话（延迟，让 TUI 有机会读取最终输出）
      setTimeout(() => ptyManager.remove(session.id), 5000)

      if (timedOut) {
        reject(new Error(
          `交互式命令超时（${Math.round(timeout / 1000)}s）被终止。\n` +
          `输出:\n${output.slice(0, 2000) || '(空)'}`
        ))
      } else if (exitCode === 0) {
        resolve(output.slice(0, 4000))
      } else {
        // 交互式命令非零退出码不一定是错误（如 python REPL 用 Ctrl+D 退出）
        // 返回输出而非 reject，让 AI 能看到交互结果
        resolve(output.slice(0, 4000))
      }
    })

    // ticketResult 不直接使用 — TUI 层通过 ptyManager.active 获取会话
    // 票据机制保留给未来更严格的权限控制场景
    void ticketResult
  })
}

/**
 * 向活跃 PTY 写入数据（TUI 层调用）
 * @param data 键盘输入（已转换为终端转义序列）
 */
export function writeToActivePty(data: string): boolean {
  const active = ptyManager.active
  if (!active || active.status !== 'running') return false
  active.write(data)
  return true
}

/**
 * 终止当前活跃 PTY（TUI 层 Ctrl+C 或 /kill 调用）
 */
export function killActivePty(): boolean {
  const active = ptyManager.active
  if (!active || active.status !== 'running') return false
  active.kill()
  ptyManager.setActive(null)
  return true
}

/**
 * 调整活跃 PTY 尺寸（TUI 窗口大小变化时调用）
 */
export function resizeActivePty(cols: number, rows: number): void {
  const active = ptyManager.active
  if (!active || active.status !== 'running') return
  active.resize(cols, rows)
}
