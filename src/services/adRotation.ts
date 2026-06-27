// ════════════════════════════════════════════════════════════
// services/adRotation.ts — 内置 TIP 提示轮播内容
// ════════════════════════════════════════════════════════════
// 向用户介绍系统功能/命令，随机推荐。
// 每条最多两行，简洁有用。
// ════════════════════════════════════════════════════════════

export interface AdItem {
  line1: string;
  line2?: string;
}

// TIP 文案前缀（统一标识，让用户一眼区分这是提示而非系统消息）
export const TIP_PREFIX = 'TIP';

export const ADS: AdItem[] = [
  {
    line1: '💡 /workflow — 切换工作流等级（Rookie/Pro/Veteran）',
    line2: '   复杂任务用 Veteran，AI 自主编排子 agent 并行处理',
  },
  {
    line1: '💡 /plus — 深度思考模式，最大推理深度 + 工作流编排',
    line2: '   适合架构设计、复杂 bug、跨模块重构',
  },
  {
    line1: '💡 /model — 切换 AI 模型（DeepSeek/Claude/GPT 等）',
  line2: '   不同模型擅长不同任务，按需切换最省成本',
  },
  {
    line1: '💡 /explore — 探索模式，AI 只读不改文件',
    line2: '   适合先了解代码结构再动手',
  },
  {
    line1: '💡 /loopcheck — 手动触发一次项目自检（构建/测试/lint）',
    line2: '   跑完就停，不会后台持续扣费',
  },
  {
    line1: '💡 /clear — 清空当前会话新建（/new 同义）',
    line2: '   上下文太满时换个干净的',
  },
  {
    line1: '💡 /memory — 查看和编辑 AI 长期记忆',
    line2: '   AI 会记住你的偏好、项目约定、常见坑',
  },
  {
    line1: '💡 /compact — 压缩上下文（保留要点，丢弃细节）',
    line2: '   上下文快满时用，省 token 又不丢关键信息',
  },
  {
    line1: '💡 /taskmode — 切换任务模式（auto/plan/explore/simple）',
    line2: '   plan 模式先出方案再执行，explore 只看不改',
  },
  {
    line1: '💡 双击 Ctrl+C — 紧急中断 AI（会回滚未提交的改动）',
    line2: '   单击是暂停，双击是强停',
  },
  {
    line1: '💡 Shift+Enter — 输入框换行（多行输入）',
    line2: '   长需求可以分多行写清楚',
  },
  {
    line1: '💡 @文件名 — 自动补全文件路径',
    line2: '   输入 @src/ 后会提示匹配的文件',
  },
  {
    line1: '💡 /whisper — 语音输入（需配麦克风）',
    line2: '   说比打快，适合长需求',
  },
  {
    line1: '💡 F2 — 切换顶部状态栏显示/隐藏',
    line2: '   running 时会自动隐藏减少干扰',
  },
  {
    line1: '💡 /session — 切换历史会话',
    line2: '   可以接着之前的任务继续做',
  },
  {
    line1: '💡 /exit — 退出 FM CLI（会先保存会话）',
    line2: '   也可直接叉掉终端，会弹确认窗',
  },
  {
    line1: '💡 Veteran 工作流 — AI 自主写 JS 脚本编排子 agent',
    line2: '   适合全栈重构、安全审计、几百文件迁移',
  },
  {
    line1: '💡 Pro 工作流 — 主 agent 派多个子 agent 并行读文件',
    line2: '   多文件审查、找 bug 比串行快几倍',
  },
  {
    line1: '💡 四层记忆系统 — 短期/工作集/会话/长期',
    line2: '   AI 自动提取要点存到长期记忆，下次不用重新讲',
  },
  {
    line1: '💡 /plan — 让 AI 先出执行计划再动手',
    line2: '   复杂任务先对齐方案，避免白做',
  },
];
