// ════════════════════════════════════════════════════════════
// i18n/zh.ts — 简体中文（默认语言，主词典）
// ════════════════════════════════════════════════════════════
// 此文件定义所有 i18n key 的权威版（其他语言必须覆盖同一组 key）。
// 修改 key 时记得同步：zh-HK.ts / zh-TW.ts / en.ts
// ════════════════════════════════════════════════════════════

export const dict = {
  // ═══ 状态栏（StatusRow）═══
  'status.running': '工作中',
  'status.relaying': '接力中',
  'status.ready': '就绪',
  'status.paused': '已暂停',
  'status.context': '上下文',
  'status.cache': '缓存',
  'status.round': '轮次',
  'status.balance': '余额',
  'status.this_turn': '本轮',
  'status.session': '会话',

  // ═══ 输入框（Composer）═══
  'composer.placeholder': '问我任何事… (/ 命令, Shift+Enter 换行)',
  'composer.placeholder.default': '输入消息，/ 查看命令',
  'composer.sending': '发送中…',
  'composer.paused_hint': '已暂停 · 输入继续或 /resume 恢复',
  'composer.slash_hint': '↑↓ 选择 · Tab 补全 · Esc 关闭',
  'composer.folded_lines': '… {{count}} 行已折叠 …',

  // ═══ 权限卡片（PermissionCard）═══
  'perm.title': '需要你的确认',
  'perm.allow': '允许（这次）',
  'perm.allow_desc': '只同意这一次，下次还会问',
  'perm.always': '永久允许',
  'perm.always_desc': '以后这类操作都自动同意，不再问',
  'perm.deny': '拒绝',
  'perm.deny_desc': '不同意，AI 会换方法',
  'perm.hint': '↑↓ 选择 · Enter 确认 · 或按 y/a/n 快捷键',
  'perm.allowed': '已允许',
  'perm.denied': '已拒绝',
  'perm.always_done': '已永久允许',
  'perm.waiting': '等待确认',

  // 工具说明（大白话）
  'perm.tool.bash': '要在终端里执行命令',
  'perm.tool.file_write': '要写入或创建文件',
  'perm.tool.file_read': '要读取文件内容',
  'perm.tool.replace_in_file': '要修改文件的部分内容',
  'perm.tool.edit_file': '要修改文件的部分内容',
  'perm.tool.glob': '要查找文件',
  'perm.tool.search': '要搜索代码内容',
  'perm.tool.web': '要访问网络（抓网页或调 API）',
  'perm.tool.web_search': '要在网上搜索',
  'perm.tool.ppt_create': '要生成 PPT 文件',
  'perm.tool.word_create': '要生成 Word 文档',
  'perm.tool.spawn_agent': '要派子任务并行处理',
  'perm.tool.github': '要操作 GitHub（看 Issue/PR 等）',
  'perm.tool.pdf_convert': '要转换文件为 PDF',
  'perm.tool.git': '要执行 Git 操作',
  'perm.tool.default': '要执行 {{name}} 操作',
  'perm.tool.summary_suffix': '：{{summary}}',

  // ═══ 计划卡片（PlanCard）═══
  'plan.step': '步骤',
  'plan.done': '完成',
  'plan.doing': '进行中',
  'plan.all_done': '✓ 计划全部完成',
  'plan.progress': '{{done}}/{{total}}',

  // ═══ 滚动提示（CardStream）═══
  'scroll.above': '{{count}} 行 · 滚轮/PageUp 上滑 · Esc 回到底部',
  'scroll.to_bottom': '↓ 到底（滚轮/PageDown/Esc）',
  'scroll.hidden_below': '↓ 还有 {{count}} 张卡片在下方 · PageDown↓ · Esc 回到底部',
  'scroll.above_indicator': '↑ 上方还有 {{above}} 张更早的卡片（共 {{total}} 张）· Ctrl+Home 跳顶',
  'scroll.hidden_below_full': '↓ 下方还有 {{below}} 张新卡片 · 正在查看 {{position}}/{{total}}',
  'scroll.hint_keys': 'Ctrl+↑↓ 微调 · PgUp/Down 翻页 · Shift+PgUp/Down 大跳 · End 回底',
  'scroll.at_top': '✓ 已到顶部 · End/Esc 回到底部',

  // ═══ 退出确认（ExitConfirm）═══
  'exit.title': '退出 FM CLI',
  'exit.confirm': '按 Enter 退出（会保存会话并切断 AI 连接）',
  'exit.cancel': '按 Esc 取消，继续使用',
  'exit.in_progress': '正在保存会话并切断连接…',

  // ═══ 语言切换命令（lang.ts）═══
  'lang.switched.cn': '已切换为简体中文',
  'lang.switched.cnhm': '已切換為繁體中文（港澳）',
  'lang.switched.cntw': '已切換為繁體中文（台灣）',
  'lang.switched.eng': 'Switched to English',
  'lang.current': '当前语言：{{label}}',
  'lang.available': '可用语言（输入 /命令 切换）：',
  'lang.usage': '/cn 简体中文  /cnhm 港澳粤语  /cntw 台湾繁体  /eng English',

  // ═══ 探索模式（explore.ts）═══
  'explore.on': '已进入探索模式 · 只读分析，不会改代码',
  'explore.off': '已退出探索模式 · 恢复正常执行',

  // ═══ 其他系统消息 ═══
  'common.unknown': '未知',
  'common.loading': '加载中…',
  'common.error': '出错了：{{message}}',
  'common.cancelled': '已取消',
  'common.empty': '（空）',
};

export type Dictionary = typeof dict;
