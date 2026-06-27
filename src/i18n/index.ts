// ════════════════════════════════════════════════════════════
// i18n/index.ts — 轻量多语言框架（自实现，零依赖）
// ════════════════════════════════════════════════════════════
// 设计目标（借鉴 opencode i18n 但保持简单）：
//   - 4 语言：cn（简中）/ cnhm（港澳粤语繁体）/ cntw（台湾繁体）/ eng（英语）
//   - 默认 cn
//   - 模板参数：t('greeting', { name: '世界' }) → "你好，世界"
//   - 运行时切换：i18nStore.set('eng')
//   - React 订阅：useLang() 触发重渲染
//   - 持久化：写入 ~/.forgemeteor/prefs.json
//   - 缺 key 回退：当前语言无 → en → key 原文
//   - 类型安全：key 必须在 Dictionary 中存在
// ════════════════════════════════════════════════════════════
import React from 'react';
import { dict as zhDict, type Dictionary } from './zh.js';
import { dict as zhHkDict } from './zh-HK.js';
import { dict as zhTwDict } from './zh-TW.js';
import { dict as enDict } from './en.js';

// ════════════════════════════════════════════════════════════
// 语言枚举
// ════════════════════════════════════════════════════════════
export type Lang = 'cn' | 'cnhm' | 'cntw' | 'eng';

export const LANGS: readonly Lang[] = ['cn', 'cnhm', 'cntw', 'eng'] as const;

/** 用户友好的语言名（用各自语言书写，借鉴 opencode language.xx 模式） */
export const LANG_LABELS: Record<Lang, string> = {
  cn: '简体中文',
  cnhm: '繁體中文（港澳）',
  cntw: '繁體中文（台灣）',
  eng: 'English',
};

/** 切换命令名（用户在 TUI 输入 /cn /cnhm /cntw /eng） */
export const LANG_COMMANDS: Record<Lang, string> = {
  cn: 'cn',
  cnhm: 'cnhm',
  cntw: 'cntw',
  eng: 'eng',
};

/** BCP 47 locale tag（用于 Intl API） */
export const LANG_INTL: Record<Lang, string> = {
  cn: 'zh-Hans-CN',
  cnhm: 'zh-Hant-HK',
  cntw: 'zh-Hant-TW',
  eng: 'en-US',
};

// ════════════════════════════════════════════════════════════
// 词典注册表：所有语言必须覆盖同一组 key（Dictionary 类型来自 zh.ts）
// ════════════════════════════════════════════════════════════
const DICTS: Record<Lang, Dictionary> = {
  cn: zhDict,
  cnhm: zhHkDict,
  cntw: zhTwDict,
  eng: enDict,
};

// ════════════════════════════════════════════════════════════
// 持久化：从 ~/.forgemeteor/prefs.json 读/写当前语言
// ════════════════════════════════════════════════════════════
import { homedir } from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PREFS_DIR = join(homedir(), '.forgemeteor');
const PREFS_FILE = join(PREFS_DIR, 'prefs.json');

function readStoredLang(): Lang | null {
  try {
    if (!existsSync(PREFS_FILE)) return null;
    const raw = readFileSync(PREFS_FILE, 'utf8');
    const data = JSON.parse(raw) as { lang?: string };
    if (typeof data.lang !== 'string') return null;
    return normalizeLang(data.lang);
  } catch {
    return null;
  }
}

function writeStoredLang(lang: Lang): void {
  try {
    if (!existsSync(PREFS_DIR)) mkdirSync(PREFS_DIR, { recursive: true });
    const existing = existsSync(PREFS_FILE)
      ? JSON.parse(readFileSync(PREFS_FILE, 'utf8') || '{}') as Record<string, unknown>
      : {};
    existing.lang = lang;
    writeFileSync(PREFS_FILE, JSON.stringify(existing, null, 2), 'utf8');
  } catch {
    // 持久化失败不影响运行（只读盘失败时不抛）
  }
}

/** 把任意字符串规范化为 Lang，无法识别时回退到 cn */
export function normalizeLang(value: string | undefined | null): Lang {
  if (!value) return 'cn';
  const v = value.toLowerCase().trim();
  if (v === 'cn' || v === 'zh' || v === 'zh-cn' || v === 'zh-hans' || v === 'zh-cn-cn') return 'cn';
  if (v === 'cnhm' || v === 'hk' || v === 'zh-hk' || v === 'zh-hant-hk') return 'cnhm';
  if (v === 'cntw' || v === 'tw' || v === 'zh-tw' || v === 'zh-hant-tw' || v === 'zht') return 'cntw';
  if (v === 'eng' || v === 'en' || v === 'en-us' || v === 'en-gb') return 'eng';
  return 'cn';
}

// ════════════════════════════════════════════════════════════
// 全局语言状态（订阅模式，借鉴 opencode 的 createStore）
// ════════════════════════════════════════════════════════════
let currentLang: Lang = readStoredLang() ?? detectLangFromEnv();
const langListeners = new Set<() => void>();

function detectLangFromEnv(): Lang {
  // 1. 环境变量 FM_LANG / LANG
  const env = process.env.FM_LANG ?? process.env.LANG ?? process.env.LC_ALL ?? '';
  const normalized = normalizeLang(env);
  if (normalized !== 'cn' || env) return normalized;
  // 2. 默认简中
  return 'cn';
}

export const i18nStore = {
  get: (): Lang => currentLang,
  set(lang: Lang): void {
    if (lang === currentLang) return;
    if (!LANGS.includes(lang)) return;
    currentLang = lang;
    writeStoredLang(lang);
    for (const l of langListeners) {
      try { l(); } catch { /* 监听器异常不影响切换 */ }
    }
  },
  subscribe(listener: () => void): () => void {
    langListeners.add(listener);
    return () => { langListeners.delete(listener); };
  },
};

// ════════════════════════════════════════════════════════════
// React hook：订阅语言变化（在组件中调用 useLang() 触发重渲染）
// ════════════════════════════════════════════════════════════
export function useLang(): Lang {
  const [lang, setLang] = React.useState<Lang>(currentLang);
  React.useEffect(() => {
    return i18nStore.subscribe(() => setLang(currentLang));
  }, []);
  return lang;
}

// ════════════════════════════════════════════════════════════
// 翻译函数
//   t('status_running')                    → "工作中"
//   t('greeting', { name: '世界' })        → "你好，世界"
//   t('plan_progress', { done: 2, total: 5 }) → "步骤 2/5"
// ════════════════════════════════════════════════════════════
export type TranslateParams = Record<string, string | number | boolean>;

export function t<K extends keyof Dictionary>(key: K, params?: TranslateParams): string {
  return translateRaw(key as string, params);
}

/** 非类型安全的版本（用于动态 key，比如从配置读的 key） */
export function tr(key: string, params?: TranslateParams): string {
  return translateRaw(key, params);
}

function translateRaw(key: string, params?: TranslateParams): string {
  // 用 Record<string,string> 视角访问，避免 TS 索引签名报错
  const dict: Record<string, string> = DICTS[currentLang];
  let template: string | undefined = dict[key];

  // 回退链：当前语言 → 英文 → key 原文
  if (template === undefined) {
    template = (enDict as Record<string, string>)[key];
  }
  if (template === undefined) {
    return key;
  }

  if (!params) return template;

  // 模板替换：{{name}} → params.name
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined || v === null) return '';
    return String(v);
  });
}

// ════════════════════════════════════════════════════════════
// 工具函数
// ════════════════════════════════════════════════════════════

/** 列出所有语言及当前是否选中（供 /lang 命令展示） */
export function listLangs(): Array<{ lang: Lang; label: string; active: boolean }> {
  return LANGS.map((lang) => ({
    lang,
    label: LANG_LABELS[lang],
    active: lang === currentLang,
  }));
}

/** 切换语言的反馈消息（已切换为 xxx） */
export function langSwitchedMessage(lang: Lang): string {
  // 用目标语言说"已切换为 xxx"
  const labels: Record<Lang, string> = {
    cn: '已切换为简体中文',
    cnhm: '已切換為繁體中文（港澳）',
    cntw: '已切換為繁體中文（台灣）',
    eng: 'Switched to English',
  };
  return labels[lang];
}
