// ════════════════════════════════════════════════════════════
// useAbort — Ctrl+C 中断处理（TUI 版本，无 ANSI）
// ════════════════════════════════════════════════════════════
// ink 的 exitOnCtrlC 会处理退出，这里只处理 Agent 运行时的中断
import { setAborted } from '../services/agentActivity.js'

export class AbortController_ {
  private controller: AbortController | null = null
  private firstPressTime = 0
  private onAbortCb: (() => void) | null = null

  constructor() {
    // SIGINT 由 ink 处理，这里不注册
  }

  /** 创建新的 AbortSignal（每次 Agent 运行前调用）*/
  createSignal(onAbort?: () => void): AbortSignal {
    this.controller = new AbortController()
    this.onAbortCb = onAbort || null
    this.firstPressTime = 0
    return this.controller.signal
  }

  /** 中断当前操作 — 同时标记全局 abort（停止所有后台 AI 调用）*/
  abort(): void {
    if (this.controller) {
      this.controller.abort()
      this.onAbortCb?.()
      this.controller = null
    }
    // ⚠️ 关键: 标记全局 abort，让归档/whisper 等后台 AI 立即跳过
    setAborted()
  }

  /** 是否有正在运行的 Agent */
  isRunning(): boolean {
    return this.controller !== null
  }

  /** 处理 Ctrl+C：第一次提示，第二次强制中断 */
  handleCtrlC(): boolean {
    if (!this.controller) return false

    const now = Date.now()
    if (now - this.firstPressTime < 1000) {
      // 1 秒内按两次 Ctrl+C → 强制中断
      this.abort()
      return true
    } else {
      // 第一次按 Ctrl+C → 等待第二次
      this.firstPressTime = now
      return false
    }
  }
}

export const abortController = new AbortController_()
