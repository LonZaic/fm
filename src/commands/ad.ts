// ════════════════════════════════════════════════════════════
// /ad — TIP 提示模式开关
// ════════════════════════════════════════════════════════════
// 用法：
//   /ad          查看当前状态
//   /ad on       开启（默认）
//   /ad off      关闭
//   /ad test     立即看一条 TIP 效果
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  setAdMode, isAdModeOn, getAdConfig,
  type AdItem,
} from '../services/adMode.ts';

/** 淡蓝色主题色 */
const AD_BLUE = '#7eb6d9';

function formatAd(ad: AdItem): string {
  const lines = [
    `💡 ${ad.title}`,
    ``,
    ad.description,
  ];
  if (ad.example) {
    lines.push(``, `  ${ad.example}`);
  }
  lines.push(``, `(输入 /ad off 可以关掉这个提示)`);
  return lines.join('\n');
}

/** 随机取一条 TIP 用于测试 */
function pickRandomAd(): AdItem {
  const { checkAndPopAd } = require('../services/adMode.ts');
  // 临时关闭冷却，强制取一条
  const ad = checkAndPopAd();
  if (ad) return ad;
  // fallback：返回一个默认的
  return {
    command: 'chunk',
    title: '把好用的代码存起来下次直接用',
    description: '你刚做了一个很赞的功能？输入 /chunk 把它的代码逻辑存进库里，下次做新项目直接复用。',
    example: '/chunk list  看看你存了哪些',
  };
}

export const adCommand: CommandDef = {
  name: 'ad',
  description: 'TIP 提示模式: 闲着没事时推荐命令（on/off/test）',
  aliases: ['ads', 'tip', 'tips'],
  handler: (ctx) => {
    const sub = ctx.args[0] ?? '';

    if (sub === 'on') {
      setAdMode(true);
      ctx.store?.addSystemCard('✓ TIP 提示已开启\n闲着 3 分钟后会自动推荐一条命令');
      return;
    }

    if (sub === 'off') {
      setAdMode(false);
      ctx.store?.addSystemCard('✓ TIP 提示已关闭');
      return;
    }

    if (sub === 'test') {
      const ad = pickRandomAd();
      ctx.store?.addSystemCard(formatAd(ad));
      return;
    }

    // 默认：显示当前状态
    const config = getAdConfig();
    const status = config.enabled ? '开启' : '关闭';
    const idleMin = Math.floor(config.idleThresholdMs / 60000);
    const cooldownMin = Math.floor(config.cooldownMs / 60000);
    ctx.store?.addSystemCard(
      `TIP 提示模式: ${status}\n` +
      `触发条件: 空闲 ${idleMin} 分钟\n` +
      `冷却时间: ${cooldownMin} 分钟\n` +
      `TIP 池: ${config.poolSize} 条\n\n` +
      `用法:\n` +
      `  /ad on    开启\n` +
      `  /ad off   关闭\n` +
      `  /ad test  预览一条 TIP`,
    );
  },
};
