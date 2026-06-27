import { execSync } from 'node:child_process'
// ════════════════════════════════════════════════════════════
// services/feedback.ts — 声音/触觉反馈
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "手机平板任务完成播放提示音（可配置开关），
//    长任务失败震动"
//
// 平台支持：
//   - macOS: afplay / say
//   - Linux: paplay / aplay
//   - Windows: PowerShell [console]::beep 或 rundll32
//   - 触觉: ANSI 振动序列 \x1b[?9h（部分终端支持）
//           或通过 controller 推送到手机（手机端震动马达）
//
// 设计：单文件纯函数 + 持久化配置
//   - playSound(kind): 任务完成 / 失败 / 通知
//   - vibrate(pattern): 短/长震动
//   - 配置在 ~/.fm/feedback.json
//   - 默认全开，用户可通过 /feedback off 关闭
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// ─── 配置 ────────────────────────────────────────────────────
const FM_DIR = join(homedir(), '.fm')
const CONFIG_FILE = join(FM_DIR, 'feedback.json')

export interface FeedbackConfig {
  /** 任务完成时播放声音 */
  soundOnComplete: boolean
  /** 任务失败时播放声音 */
  soundOnError: boolean
  /** 长任务失败时震动（手机/平板）*/
  vibrateOnError: boolean
  /** 长任务定义阈值（毫秒），超过此值才算"长任务" */
  longTaskThresholdMs: number
  /** 音量（0-1，仅影响部分平台）*/
  volume: number
  /** 每次 AI 回复完成都播放轻柔提示音（/toneon /toneoff 控制）*/
  soundOnReply: boolean
}

const DEFAULT_CONFIG: FeedbackConfig = {
  soundOnComplete: true,
  soundOnError: true,
  vibrateOnError: true,
  longTaskThresholdMs: 30_000, // 30s 以上算长任务
  volume: 0.5,
  soundOnReply: true, // 默认开启：每次 AI 回复都响一声轻柔提示
}

let cache: FeedbackConfig | null = null

function loadConfig(): FeedbackConfig {
  if (cache) return cache
  try {
    if (existsSync(CONFIG_FILE)) {
      const raw = readFileSync(CONFIG_FILE, 'utf-8')
      const parsed = JSON.parse(raw)
      const merged: FeedbackConfig = { ...DEFAULT_CONFIG, ...parsed }
      cache = merged
      return merged
    }
  } catch {
    /* 损坏文件忽略 */
  }
  const fresh: FeedbackConfig = { ...DEFAULT_CONFIG }
  cache = fresh
  return fresh
}

function saveConfig(cfg: FeedbackConfig): void {
  try {
    if (!existsSync(FM_DIR)) mkdirSync(FM_DIR, { recursive: true })
    writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8')
    cache = cfg
  } catch {
    /* 持久化失败不影响主流程 */
  }
}

/** 获取当前配置（供 UI 显示） */
export function getFeedbackConfig(): FeedbackConfig {
  return { ...loadConfig() }
}

/** 更新配置（合并） */
export function updateFeedbackConfig(patch: Partial<FeedbackConfig>): FeedbackConfig {
  const next = { ...loadConfig(), ...patch }
  saveConfig(next)
  return next
}

/** 一键开关（用户 /feedback on|off） */
export function setFeedbackEnabled(enabled: boolean): FeedbackConfig {
  return updateFeedbackConfig({
    soundOnComplete: enabled,
    soundOnError: enabled,
    vibrateOnError: enabled,
  })
}

// ─── 平台检测 ────────────────────────────────────────────────
function detectPlatform(): 'darwin' | 'linux' | 'windows' | 'unknown' {
  const p = process.platform
  if (p === 'darwin') return 'darwin'
  if (p === 'linux') return 'linux'
  if (p === 'win32') return 'windows'
  return 'unknown'
}

const PLATFORM = detectPlatform()

// ─── 声音播放 ────────────────────────────────────────────────

export type SoundKind = 'complete' | 'error' | 'notify'

// ─── Controller 注册（解耦：feedback 不直接依赖 controllerService）──
// App 启动 controller 时调用 registerController(broadcast) 注入推送函数。
// 之后 playSound / vibrate 自动同步推送到手机/平板，无需每次传参。
type BroadcastFn = (event: string, data: any) => void
let controllerBroadcast: BroadcastFn | null = null

/**
 * 注册 controller 广播函数（App 启动 controller 时调用）
 * 之后所有 playSound / vibrate 都会自动同步到手机端
 */
export function registerControllerBroadcast(fn: BroadcastFn | null): void {
  controllerBroadcast = fn
}

/**
 * 播放提示音
 * 不同平台用不同方式，失败静默（不影响主流程）
 * 同时推送到手机/平板（如果连接了 controller）
 */
export function playSound(kind: SoundKind): void {
  const cfg = loadConfig()
  if (kind === 'complete' && !cfg.soundOnComplete) return
  if (kind === 'error' && !cfg.soundOnError) return

  // 1. 桌面端播放
  try {
    switch (PLATFORM) {
      case 'darwin':
        playMacos(kind)
        break
      case 'linux':
        playLinux(kind)
        break
      case 'windows':
        playWindows(kind)
        break
      default:
        // 未知平台 → 用终端 BEL 字符（最通用的提示音）
        process.stdout.write('\x07')
    }
  } catch {
    /* 静默失败 */
  }

  // 2. 推送到手机/平板（手机端用 Web Audio 播放 ding~）
  if (controllerBroadcast) {
    try {
      controllerBroadcast('sound', { kind, timestamp: Date.now() })
    } catch {
      /* 推送失败不影响主流程 */
    }
  }
}

function playMacos(kind: SoundKind): void {
  // macOS 系统自带音效
  const sounds: Record<SoundKind, string> = {
    complete: '/System/Library/Sounds/Glass.aiff',
    error: '/System/Library/Sounds/Basso.aiff',
    notify: '/System/Library/Sounds/Tink.aiff',
  }
  const file = sounds[kind]
  // 后台播放，不阻塞
  execSync(`afplay "${file}" &`, { stdio: 'ignore' })
}

function playLinux(kind: SoundKind): void {
  // Linux 用 paplay 或 aplay 播放 wav
  // 简化：用 beep 命令或直接 freq
  const freqs: Record<SoundKind, number> = {
    complete: 880, // A5
    error: 220, // A3
    notify: 660, // E5
  }
  const f = freqs[kind]
  try {
    execSync('paplay /usr/share/sounds/freedesktop/stereo/bell.oga 2>/dev/null', {
      stdio: 'ignore',
    })
  } catch {
    // 没有 paplay → 直接用 beep（如果安装了）
    try {
      execSync(`beep -f ${f} -l 200`, { stdio: 'ignore' })
    } catch {
      /* 无 */
    }
  }
}

function playWindows(kind: SoundKind): void {
  // Windows: PowerShell [console]::beep(freq, duration)
  const freqs: Record<SoundKind, [number, number]> = {
    complete: [880, 300],
    error: [220, 500],
    notify: [660, 200],
  }
  const [f, d] = freqs[kind]
  // 通过 PowerShell 调用 beep
  execSync(`powershell -NoProfile -Command "[console]::beep(${f}, ${d})"`, {
    stdio: 'ignore',
    shell: 'cmd.exe',
  })
}

// ─── 触觉反馈（震动）─────────────────────────────────────────

export type VibratePattern = 'short' | 'long' | 'double'

/**
 * 触觉反馈：震动
 * - 桌面端：发送 ANSI 振动序列（部分终端支持）
 * - 移动端：通过 controller SSE 推送到手机，手机端震动马达
 *
 * @param controllerEmit 可选的回调，用于把震动指令推送到手机
 */
export function vibrate(
  pattern: VibratePattern = 'short',
  controllerEmit?: (event: string, data: any) => void,
): void {
  const cfg = loadConfig()
  if (!cfg.vibrateOnError) return

  // 1. 桌面端：ANSI 振动序列（部分终端支持）
  // \x1b[?9h = 开启光标闪烁（部分终端映射为振动）
  // \x1b[?9l = 关闭
  try {
    const patterns: Record<VibratePattern, number> = {
      short: 1,
      long: 3,
      double: 5,
    }
    const count = patterns[pattern]
    for (let i = 0; i < count; i++) {
      process.stdout.write('\x1b[?9h')
      setTimeout(() => process.stdout.write('\x1b[?9l'), 100 * (i + 1))
    }
  } catch {
    /* 静默 */
  }

  // 2. 推送到手机/平板：优先用显式传入的 emit，否则用全局注册的 broadcast
  const emit = controllerEmit || controllerBroadcast
  if (emit) {
    try {
      emit('vibrate', { pattern, timestamp: Date.now() })
    } catch {
      /* 推送失败不影响主流程 */
    }
  }
}

// ─── 任务结束综合反馈 ─────────────────────────────────────────

export interface TaskOutcome {
  ok: boolean
  durationMs: number
  hadTools: boolean
}

/**
 * 任务结束的综合反馈（声音 + 震动）
 * 在 agent 主循环结束后调用
 *
 * - 成功：完成音（如果用了工具，否则不打扰）
 * - 失败 + 长任务：失败音 + 震动
 * - 失败 + 短任务：仅失败音
 *
 * 注意：此函数处理"任务级"反馈（长任务、失败震动）。
 * "每次 AI 回复都响"的轻柔提示由 toneOnReply() 单独处理，
 * 在 App.tsx 的流式结束回调里调用，与 hadTools 解耦。
 */
export function notifyTaskEnd(
  outcome: TaskOutcome,
  controllerEmit?: (event: string, data: any) => void,
): void {
  const cfg = loadConfig()
  const isLongTask = outcome.durationMs >= cfg.longTaskThresholdMs

  if (outcome.ok) {
    // 完成音只在用过工具时响（避免每句闲聊都响 —— 闲聊由 toneOnReply 负责）
    if (outcome.hadTools) playSound('complete')
  } else {
    // 失败
    playSound('error')
    // 长任务失败才震动
    if (isLongTask) vibrate('long', controllerEmit)
  }
}

/**
 * 每次 AI 回复完成时播放轻柔提示音。
 *
 * 与 notifyTaskEnd 的关系：
 *   - notifyTaskEnd：任务级反馈（长任务完成音、失败震动），hadTools 才响
 *   - toneOnReply：  回复级反馈（每次 AI 说完都响），无论是否用工具
 *   - 两者独立配置，不冲突：闲聊只响 toneOnReply，工具任务两个都响
 *
 * 音效设计（温柔不吓人）：
 *   - 短促（80ms）高频（1318Hz = E6，清脆悦耳）
 *   - 低音量，不刺耳
 *   - Windows 用 [console]::beep 的短参数
 *   - Mac 用 Tink.aiff（系统最轻柔的提示音）
 *   - Linux 用 paplay bell
 *   - 未知平台用 BEL 字符 \x07
 */
export function toneOnReply(): void {
  const cfg = loadConfig()
  if (!cfg.soundOnReply) return

  try {
    switch (PLATFORM) {
      case 'darwin':
        // Tink.aiff 是 macOS 最轻柔的提示音
        execSync('afplay "/System/Library/Sounds/Tink.aiff" &', { stdio: 'ignore' })
        break
      case 'windows':
        // 1318Hz (E6), 80ms —— 短促清脆，不吓人
        execSync(
          'powershell -NoProfile -Command "[console]::beep(1318, 80)"',
          { stdio: 'ignore', shell: 'cmd.exe' },
        )
        break
      case 'linux':
        execSync('paplay /usr/share/sounds/freedesktop/stereo/bell.oga 2>/dev/null', {
          stdio: 'ignore',
        })
        break
      default:
        process.stdout.write('\x07')
    }
  } catch {
    /* 静默失败 */
  }

  // 同步推送到手机/平板
  if (controllerBroadcast) {
    try {
      controllerBroadcast('sound', { kind: 'reply', timestamp: Date.now() })
    } catch {
      /* 推送失败不影响主流程 */
    }
  }
}

/** 开启每次回复提示音（/toneon）*/
export function enableReplyTone(): void {
  updateFeedbackConfig({ soundOnReply: true })
}

/** 关闭每次回复提示音（/toneoff）*/
export function disableReplyTone(): void {
  updateFeedbackConfig({ soundOnReply: false })
}

// ─── 重置（测试用）────────────────────────────────────────────
export function _resetFeedbackCache(): void {
  cache = null
}
