// ============================================================
// core/pty/pty.ts — PTY 管理器（基于 node-pty）
// ============================================================
// 职责:
//   1. spawn — 创建伪终端会话（交互式命令在此跑）
//   2. write — 向 PTY stdin 写入（用户键盘输入转发到此）
//   3. onData — 订阅 PTY stdout 输出（实时流）
//   4. onExit — 订阅 PTY 退出事件
//   5. resize — 调整 PTY 终端尺寸（跟随 TUI 窗口大小）
//   6. kill — 强制终止 PTY 进程
//   7. active — 全局"当前活跃 PTY"指针，TUI 据此判断是否转发键盘输入
//
// 设计借鉴 opencode pty.ts:
//   - 会话有 buffer（累积输出）+ subscribers（多订阅者）
//   - 退出后会话仍保留（可查退出码/回放输出），由 remove() 显式清理
//   - BUFFER_LIMIT 防止无限增长
// ============================================================
import * as nodePty from 'node-pty'
import { EventEmitter } from 'events'

const BUFFER_LIMIT = 2 * 1024 * 1024 // 2MB — 防止 OOM
const EXITED_RETENTION = 25 // 退出的会话最多保留 25 个（防泄漏）

export interface PtySpawnOpts {
  command: string
  args?: string[]
  cwd?: string
  cols?: number
  rows?: number
  env?: Record<string, string>
}

export interface PtyExitEvent {
  exitCode: number
  signal?: number
}

export interface PtySession {
  readonly id: string
  readonly pid: number
  readonly command: string
  readonly cwd: string
  cols: number
  rows: number
  status: 'running' | 'exited'
  exitCode?: number
  /** 累积输出缓冲（截断到 BUFFER_LIMIT） */
  buffer: string
  /** 订阅实时输出。返回取消订阅函数 */
  onData(cb: (data: string) => void): () => void
  /** 订阅退出事件。返回取消订阅函数 */
  onExit(cb: (event: PtyExitEvent) => void): () => void
  /** 向 PTY stdin 写入（用户键盘输入） */
  write(data: string): void
  /** 调整 PTY 尺寸 */
  resize(cols: number, rows: number): void
  /** 强制终止 */
  kill(signal?: string): void
}

class PtyManagerImpl {
  private sessions = new Map<string, PtySession>()
  private exitOrder: string[] = []
  private activeId: string | null = null
  private seq = 0

  /** 当前活跃 PTY（TUI 据此转发键盘输入）。null = 无活跃 PTY */
  get active(): PtySession | null {
    return this.activeId ? this.sessions.get(this.activeId) ?? null : null
  }

  /** 设置/清除活跃 PTY */
  setActive(id: string | null): void {
    this.activeId = id
  }

  /** 创建 PTY 会话 */
  spawn(opts: PtySpawnOpts): PtySession {
    const id = `pty-${++this.seq}-${Date.now().toString(36)}`
    const cols = opts.cols ?? 80
    const rows = opts.rows ?? 24
    const cwd = opts.cwd ?? process.cwd()
    const env = {
      ...process.env,
      ...opts.env,
      TERM: 'xterm-256color',
      LANG: 'en_US.UTF-8',
    } as Record<string, string>

    const proc = nodePty.spawn(opts.command, opts.args ?? [], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env,
    })

    const emitter = new EventEmitter()
    let buffer = ''

    const session: PtySession = {
      id,
      pid: proc.pid,
      command: opts.command,
      cwd,
      cols,
      rows,
      status: 'running',
      exitCode: undefined,
      get buffer() { return buffer },
      set buffer(v: string) { buffer = v },
      onData(cb) {
        emitter.on('data', cb)
        return () => emitter.off('data', cb)
      },
      onExit(cb) {
        emitter.on('exit', cb)
        return () => emitter.off('exit', cb)
      },
      write(data) {
        if (session.status === 'running') proc.write(data)
      },
      resize(c, r) {
        if (session.status === 'running') {
          proc.resize(c, r)
          session.cols = c
          session.rows = r
        }
      },
      kill(signal) {
        if (session.status === 'running') {
          try { proc.kill(signal as any) } catch { /* 已退出 */ }
        }
      },
    }

    proc.onData((data) => {
      buffer += data
      // 截断：保留尾部（最新输出更重要）
      if (buffer.length > BUFFER_LIMIT) {
        buffer = buffer.slice(buffer.length - BUFFER_LIMIT)
      }
      emitter.emit('data', data)
    })

    proc.onExit(({ exitCode, signal }) => {
      session.status = 'exited'
      session.exitCode = exitCode
      emitter.emit('exit', { exitCode, signal })
      this.exitOrder.push(id)
      // 清理超出保留上限的退出会话
      while (this.exitOrder.length > EXITED_RETENTION) {
        const oldest = this.exitOrder.shift()
        if (oldest) this.sessions.delete(oldest)
      }
      // 如果活跃 PTY 退出了，自动清除活跃指针
      if (this.activeId === id) this.activeId = null
    })

    this.sessions.set(id, session)
    return session
  }

  /** 获取会话 */
  get(id: string): PtySession | null {
    return this.sessions.get(id) ?? null
  }

  /** 列出所有会话 */
  list(): PtySession[] {
    return Array.from(this.sessions.values())
  }

  /** 显式移除会话（清理资源） */
  remove(id: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    if (session.status === 'running') session.kill()
    this.sessions.delete(id)
    const idx = this.exitOrder.indexOf(id)
    if (idx !== -1) this.exitOrder.splice(idx, 1)
    if (this.activeId === id) this.activeId = null
  }

  /** 清理所有会话（进程退出时调用） */
  cleanup(): void {
    for (const session of this.sessions.values()) {
      if (session.status === 'running') session.kill()
    }
    this.sessions.clear()
    this.exitOrder.length = 0
    this.activeId = null
  }
}

/** 全局 PTY 管理器单例 */
export const ptyManager = new PtyManagerImpl()

/** 进程退出时清理所有 PTY */
process.on('exit', () => ptyManager.cleanup())
