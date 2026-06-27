// ════════════════════════════════════════════════════════════
// services/restReminder.ts — 休息提醒触发逻辑
// ────────────────────────────────────────────────────────────
// 触发条件（满足任一，且距上次提醒 >= 30 分钟）:
//   1. 凌晨时段（0-6 点）
//   2. 连续工作 >= 2 小时（基于 lastActiveAt）
// 触发时调用 AI 生成一句简短安慰话（带时间戳），失败回退到模板池。
// 提醒显示在输入框下方，用户按 i 关闭。
// ════════════════════════════════════════════════════════════
import { loadUserPrefs, saveUserPrefs } from './userPrefs.ts';
import { createClient } from '../core/api-client.ts';
import { API_CONFIG, MULTI_MODEL_CONFIG } from '../core/config.ts';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;  // 两次提醒最少间隔 30 分钟

/** 判断当前是否凌晨（0-6 点） */
export function isLateNight(now = new Date()): boolean {
  return now.getHours() >= 0 && now.getHours() < 6;
}

/** 判断是否连续工作 >= 2 小时（基于最近活动时间戳） */
export function isOverworked(): boolean {
  const { lastActiveAt } = loadUserPrefs();
  if (!lastActiveAt) return false;
  return Date.now() - lastActiveAt >= TWO_HOURS_MS;
}

/** 距上次提醒是否已过冷却 */
export function pastCooldown(): boolean {
  const { lastRestHintAt } = loadUserPrefs();
  return Date.now() - lastRestHintAt >= COOLDOWN_MS;
}

/** 记录已提醒（更新冷却时间戳） */
export function markReminded(): void {
  saveUserPrefs({ lastRestHintAt: Date.now() });
}

/** 模板池: 按场景分类，时间感知 */
const LATE_NIGHT_TEMPLATES = [
  '都凌晨了还在肝，身体是革命的本钱，去睡吧，代码明天还在。',
  '夜深了，bug 不会跑，但你的黑眼圈会留下来。休息吧。',
  '这个点还在写代码，辛苦了。先去睡，清醒了再战效率更高。',
];
const OVERWORK_TEMPLATES = [
  '已经连续工作两小时了，站起来活动一下，喝口水再继续。',
  '眼睛该歇歇了，连续两小时盯屏幕，离开一会儿回来效率更高。',
  '两小时了，建议离开座位走动几分钟，让大脑喘口气。',
];

/** 调用 AI 生成一句安慰话（带时间戳上下文），失败回退模板 */
export async function generateRestMessage(): Promise<string> {
  const late = isLateNight();
  const now = new Date();
  const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
  const scene = late ? '凌晨深夜' : '连续工作超过两小时';

  try {
    const api = await createClient();
    const resp = await api.chat({
      model: API_CONFIG.model || MULTI_MODEL_CONFIG.chat,
      system: '',
      max_tokens: 60,
      messages: [{
        role: 'user' as const,
        content: `现在是${timeStr}，${scene}。请用一句话（不超过25字，温柔简短，像朋友关心）提醒用户休息。直接输出那句话，不要引号不要解释。`,
      }],
    });
    const text = resp.text?.trim() || '';
    if (text && text.length <= 40) return text;
    // AI 返回过长或空 → 回退模板
    return pickTemplate(late);
  } catch {
    return pickTemplate(late);
  }
}

function pickTemplate(late: boolean): string {
  const pool = late ? LATE_NIGHT_TEMPLATES : OVERWORK_TEMPLATES;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** 综合判断: 是否应触发提醒 */
export function shouldRemind(): { trigger: boolean; reason: 'lateNight' | 'overwork' | null } {
  if (!pastCooldown()) return { trigger: false, reason: null };
  if (isLateNight()) return { trigger: true, reason: 'lateNight' };
  if (isOverworked()) return { trigger: true, reason: 'overwork' };
  return { trigger: false, reason: null };
}
