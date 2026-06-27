import {
  disableReplyTone,
  enableReplyTone,
  getFeedbackConfig,
  playSound,
  setFeedbackEnabled,
  updateFeedbackConfig,
  vibrate,
} from '../services/feedback.ts'
// ════════════════════════════════════════════════════════════
// commands/feedback.ts — /feedback 声音/震动开关
// ════════════════════════════════════════════════════════════
// 用法：
//   /feedback              显示当前配置
//   /feedback on           全部开启
//   /feedback off          全部关闭
//   /feedback sound on     声音开
//   /feedback vibrate off  震动关
//   /feedback test         测试播放
//   /feedback threshold 60 设置长任务阈值（秒）
// ════════════════════════════════════════════════════════════
import type { CommandContext, CommandDef } from './index.ts'

export const feedbackCommand: CommandDef = {
  name: 'feedback',
  description: '声音/震动反馈开关: on / off / sound / vibrate / test / threshold',
  aliases: ['fb'],
  handler: (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'show'

    // /feedback → 显示配置
    if (sub === 'show' || sub === 'status') {
      const cfg = getFeedbackConfig()
      const fmt = (b: boolean) => (b ? '✓ 开' : '✗ 关')
      ctx.store?.addSystemCard(
        `[feedback] 当前配置\n` +
          `  完成音      ${fmt(cfg.soundOnComplete)}\n` +
          `  失败音      ${fmt(cfg.soundOnError)}\n` +
          `  失败震动    ${fmt(cfg.vibrateOnError)}\n` +
          `  回复提示音  ${fmt(cfg.soundOnReply)}  （/toneon /toneoff）\n` +
          `  长任务阈值  ${cfg.longTaskThresholdMs / 1000}s\n` +
          `  音量        ${Math.round(cfg.volume * 100)}%\n\n` +
          `用法: /feedback on|off|sound on|vibrate off|test|threshold <秒>`,
      )
      return
    }

    // /feedback on / off → 一键开关
    if (sub === 'on' || sub === 'off') {
      const enabled = sub === 'on'
      setFeedbackEnabled(enabled)
      ctx.store?.addSystemCard(`已${enabled ? '开启' : '关闭'}全部反馈`)
      return
    }

    // /feedback sound on|off
    if (sub === 'sound') {
      const val = ctx.args[1] === 'on'
      updateFeedbackConfig({ soundOnComplete: val, soundOnError: val })
      ctx.store?.addSystemCard(`声音已${val ? '开启' : '关闭'}`)
      return
    }

    // /feedback vibrate on|off
    if (sub === 'vibrate') {
      const val = ctx.args[1] === 'on'
      updateFeedbackConfig({ vibrateOnError: val })
      ctx.store?.addSystemCard(`震动已${val ? '开启' : '关闭'}`)
      return
    }

    // /feedback test → 播放测试音
    if (sub === 'test') {
      const kind = (ctx.args[1] as 'complete' | 'error' | 'notify') || 'complete'
      playSound(kind)
      if (kind === 'error') vibrate('long')
      ctx.store?.addSystemCard(`[测试] 播放 ${kind} 反馈`)
      return
    }

    // /feedback threshold <秒> → 设置长任务阈值
    if (sub === 'threshold') {
      const sec = Number.parseInt(ctx.args[1] ?? '', 10)
      if (!Number.isFinite(sec) || sec < 1) {
        ctx.store?.addErrorCard('用法: /feedback threshold <秒数>')
        return
      }
      updateFeedbackConfig({ longTaskThresholdMs: sec * 1000 })
      ctx.store?.addSystemCard(`长任务阈值已设置为 ${sec}s`)
      return
    }

    ctx.store?.addSystemCard(
      `用法:\n` +
        `  /feedback              查看配置\n` +
        `  /feedback on          全部开启\n` +
        `  /feedback off         全部关闭\n` +
        `  /feedback sound on     开/关声音\n` +
        `  /feedback vibrate on    开/关震动\n` +
        `  /feedback test [kind]  测试播放（complete/error/notify）\n` +
        `  /feedback threshold <秒>  设置长任务阈值\n\n` +
        `提示音快捷开关（每次 AI 回复都响）:\n` +
        `  /toneon               开启回复提示音\n` +
        `  /toneoff              关闭回复提示音`,
    )
  },
}

// ════════════════════════════════════════════════════════════
// /toneon /toneoff — 每次 AI 回复完成的提示音开关
// ════════════════════════════════════════════════════════════
// 与 /feedback 的关系：
//   - /feedback 控制任务级反馈（长任务完成音、失败震动）
//   - /toneon /toneoff 只控制"每次 AI 回复都响"的轻柔提示音
//   - 两者独立，互不影响：关了 /toneoff，长任务完成音照响
// ════════════════════════════════════════════════════════════

export const toneOnCommand: CommandDef = {
  name: 'toneon',
  description: '开启每次 AI 回复完成的提示音',
  handler: (ctx: CommandContext) => {
    enableReplyTone();
    ctx.store?.addSystemCard('✓ 已开启回复提示音（每次 AI 说完都会响一声轻柔提示）');
  },
}

export const toneOffCommand: CommandDef = {
  name: 'toneoff',
  description: '关闭每次 AI 回复完成的提示音',
  handler: (ctx: CommandContext) => {
    disableReplyTone();
    ctx.store?.addSystemCard('✗ 已关闭回复提示音（长任务完成音/失败震动不受影响，用 /feedback 控制）');
  },
}
