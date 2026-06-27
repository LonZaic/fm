// ════════════════════════════════════════════════════════════
// commands/lang.ts — /cn /cnhm /cntw /eng /lang 语言切换命令
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import {
  i18nStore,
  t,
  LANGS,
  LANG_LABELS,
  LANG_COMMANDS,
  listLangs,
  type Lang,
} from '../i18n/index.ts';

/** 创建切换到指定语言的命令 */
function makeLangCommand(lang: Lang): CommandDef {
  return {
    name: LANG_COMMANDS[lang],
    description: `切换为 ${LANG_LABELS[lang]}`,
    handler: async (ctx) => {
      i18nStore.set(lang);
      // 用目标语言给出反馈
      const switchedKey = `lang.switched.${lang}` as const;
      ctx.store?.addSystemCard(t(switchedKey), 'info');
    },
  };
}

export const cnCommand: CommandDef = makeLangCommand('cn');
export const cnhmCommand: CommandDef = makeLangCommand('cnhm');
export const cntwCommand: CommandDef = makeLangCommand('cntw');
export const engCommand: CommandDef = makeLangCommand('eng');

/** /lang 命令：显示当前语言 + 所有可用语言 */
export const langCommand: CommandDef = {
  name: 'lang',
  description: '查看或切换界面语言',
  aliases: ['language'],
  handler: async (ctx) => {
    const arg = (ctx.args[0] ?? '').trim().toLowerCase();
    // /lang <lang>：直接切换
    if (arg) {
      for (const lang of LANGS) {
        if (LANG_COMMANDS[lang] === arg || lang === arg) {
          i18nStore.set(lang);
          const switchedKey = `lang.switched.${lang}` as const;
          ctx.store?.addSystemCard(t(switchedKey), 'info');
          return;
        }
      }
      ctx.store?.addSystemCard(`未知语言：${arg}`, 'error');
      return;
    }
    // /lang：列出所有语言
    const current = i18nStore.get();
    const lines: string[] = [];
    lines.push(t('lang.current', { label: LANG_LABELS[current] }));
    lines.push(t('lang.available'));
    for (const { lang, label, active } of listLangs()) {
      const marker = active ? '✓' : ' ';
      lines.push(`  ${marker} /${LANG_COMMANDS[lang]}  ${label}`);
    }
    lines.push('');
    lines.push(t('lang.usage'));
    ctx.store?.addSystemCard(lines.join('\n'), 'info');
  },
};
