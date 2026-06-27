// ════════════════════════════════════════════════════════════
// services/adMode.ts — TIP 提示模式：用户久未操作时推荐命令
// ════════════════════════════════════════════════════════════
// 触发条件：用户超过 IDLE_THRESHOLD 没有输入
// 推荐内容：从 AD_POOL 随机选一条，用大白话告诉用户某个命令能干嘛
// 显示样式：高级淡淡淡蓝色 SystemCard
//
// 文件拆分：
//   - services/adMode.ts（本文件）：TIP 池 + idle 检测 + 触发逻辑
//   - commands/index.ts：注册 /ad 命令用于开关
//   - App.tsx：接入 idle 计时器
// ════════════════════════════════════════════════════════════

// ─── 配置 ────────────────────────────────────────────────────

/** 触发 TIP 的空闲阈值（毫秒）。默认 3 分钟。*/
const IDLE_THRESHOLD = 3 * 60 * 1000;

/** 两次 TIP 之间的最小间隔（毫秒）。默认 10 分钟。*/
const AD_COOLDOWN = 10 * 60 * 1000;

// ─── TIP 池 ──────────────────────────────────────────────────
// 每条 TIP：命令名 + 大白话描述 + 举例
// 用户看到后能立刻明白"哦原来还能这样"

export interface AdItem {
  command: string;       // 命令名（不含 /）
  title: string;         // 一句话卖点
  description: string;   // 大白话解释能干嘛
  example?: string;      // 举例
}

const AD_POOL: AdItem[] = [
  {
    command: 'chunk',
    title: '把好用的代码存起来下次直接用',
    description: '你刚做了一个很赞的功能？输入 /chunk 把它的代码逻辑存进库里，下次做新项目直接复用，不用重写。',
    example: '/chunk list  看看你存了哪些',
  },
  {
    command: 'collab',
    title: '手机当遥控器，离开电脑也能看 AI 进度',
    description: '输入 /collab start 会开一个网页，手机扫码就能看 AI 在干嘛，还能发消息给它。',
    example: '/collab start  然后手机打开提示的网址',
  },
  {
    command: 'memory',
    title: '让 AI 记住你的习惯和项目背景',
    description: '输入 /memory 告诉 AI 你的偏好（比如"我喜欢用 TypeScript"），它以后每次回答都会记住。',
    example: '/memory  打开记忆面板',
  },
  {
    command: 'plan',
    title: '先想清楚再动手，避免写一堆废代码',
    description: '输入 /plan 进入计划模式，AI 会先列步骤给你看，你确认了它才开始写代码。',
    example: '/plan  然后正常提问',
  },
  {
    command: 'feedback',
    title: '任务完成时"叮"一声提醒你',
    description: '输入 /feedback on 开启声音和震动，AI 干完活会响，你可以安心去干别的。',
    example: '/feedback on  开启提示音',
  },
  {
    command: 'sub',
    title: '让多个 AI 分工合作，更快完成大任务',
    description: '输入 /sub 你的任务，会派出研究员、实现者、审核员三个 AI 并行干活，适合复杂需求。',
    example: '/sub 帮我写一个登录页面',
  },
  {
    command: 'dude',
    title: '边聊边改，AI 实时听你指挥',
    description: '输入 /dude 进入对话模式，你可以随时发消息调整方向，AI 会实时接收并改。',
    example: '/dude  然后直接说你要啥',
  },
  {
    command: 'skill',
    title: '给 AI 装技能包，让它更懂某个领域',
    description: '输入 /skill 浏览技能商店，比如装上"React 专家"技能，AI 回答 React 问题会更专业。',
    example: '/skill  打开技能商店',
  },
  {
    command: 'sessions',
    title: '找回之前的对话，不用重新说一遍',
    description: '输入 /sessions 看所有历史对话，随时恢复之前聊到一半的进度。',
    example: '/sessions  查看历史会话',
  },
  {
    command: 'btw',
    title: '顺便查个资料，不用切浏览器',
    description: '输入 /btw 你的问题，AI 会联网搜索最新信息告诉你，不用打断当前对话。',
    example: '/btw React 19 有什么新特性',
  },
  {
    command: 'sleep',
    title: '定时执行任务，到点自动跑',
    description: '输入 /sleep 10m 你的任务，AI 会在 10 分钟后自动执行，适合等构建、等部署的场景。',
    example: '/sleep 5m 跑一下测试',
  },
  {
    command: 'compact',
    title: '对话太长卡了？压缩一下继续聊',
    description: '输入 /compact 把之前的对话压缩成摘要，释放上下文空间，AI 还能记住重点。',
    example: '/compact  压缩当前对话',
  },
];

// ─── 状态管理 ────────────────────────────────────────────────

let enabled = true;
let lastActivityTime = Date.now();
let lastAdTime = 0;
let timerHandle: ReturnType<typeof setInterval> | null = null;

/** 标记用户有操作（输入、点击等）*/
export function markActivity(): void {
  lastActivityTime = Date.now();
}

/** 开关 TIP 提示模式 */
export function setAdMode(on: boolean): void {
  enabled = on;
}

export function isAdModeOn(): boolean {
  return enabled;
}

/** 随机选一条 TIP（不重复上一次的）*/
let lastAdCommand = '';
function pickAd(): AdItem {
  let pool = AD_POOL.filter(a => a.command !== lastAdCommand);
  if (pool.length === 0) pool = AD_POOL;
  const ad = pool[Math.floor(Math.random() * pool.length)];
  lastAdCommand = ad.command;
  return ad;
}

/** 获取当前应该展示的 TIP（如果满足条件）*/
export function checkAndPopAd(): AdItem | null {
  if (!enabled) return null;
  const now = Date.now();
  const idleMs = now - lastActivityTime;
  // 空闲超过阈值 + 距离上次 TIP 超过冷却时间
  if (idleMs >= IDLE_THRESHOLD && (now - lastAdTime) >= AD_COOLDOWN) {
    lastAdTime = now;
    return pickAd();
  }
  return null;
}

/** 启动 idle 检测定时器，触发时调用回调 */
export function startAdWatcher(onAd: (ad: AdItem) => void): void {
  stopAdWatcher();
  // 每 30 秒检查一次
  timerHandle = setInterval(() => {
    const ad = checkAndPopAd();
    if (ad) onAd(ad);
  }, 30 * 1000);
}

/** 停止 idle 检测 */
export function stopAdWatcher(): void {
  if (timerHandle !== null) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

/** 获取 TIP 阈值（用于 /ad 命令显示配置）*/
export function getAdConfig() {
  return {
    enabled,
    idleThresholdMs: IDLE_THRESHOLD,
    cooldownMs: AD_COOLDOWN,
    poolSize: AD_POOL.length,
  };
}
