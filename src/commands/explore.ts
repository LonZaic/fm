// ════════════════════════════════════════════════════════════
// commands/explore.ts — /explore 只读探索模式
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "我只是叫他给我看看某个项目是干嘛的，可以加什么新功能，
//    这种应该只给意见，而不是开始动手改"
//
// 实现：
//   - /explore [路径]  → 进入只读探索模式
//   - 注入 explore 系统提示：只读、给意见不动手
//   - 后续用户消息都会带上 explore 标记，AI 不会调写工具
//   - /explore off 退出探索模式
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { t } from '../i18n/index.ts';

export const exploreCommand: CommandDef = {
  name: 'explore',
  description: '只读探索模式：扫描代码库给意见，不动手改代码',
  aliases: ['ex'],
  handler: async (ctx) => {
    const arg = ctx.args[0] || '';

    // /explore off → 退出探索模式
    if (arg === 'off' || arg === 'exit' || arg === 'stop') {
      ctx.setMode('auto');
      ctx.injectSystemPrompt?.('');
      ctx.store?.addSystemCard(t('explore.off'));
      return;
    }

    // /explore [路径]  → 进入探索模式
    ctx.setMode('explore');

    const explorePrompt = `## 探索模式已激活（只读）

你现在处于**只读探索模式**。用户让你看看项目、分析代码、给意见，**不要动手改代码**。

### 绝对禁止（探索模式下）
- ❌ 调用 file_write / replace_in_file / edit_file
- ❌ 调用 bash 执行写操作（npm install / git commit / mkdir 等）
- ❌ 修改任何文件
- ❌ 创建新文件

### 允许的操作（只读）
- ✅ file_read / glob / search 读取代码
- ✅ 自己用 file_read × N 并行读多个文件（一条消息里同时发，不派子 agent）
- ✅ bash 执行只读命令（git log / git status / ls / cat 等）
- ✅ btw_lookup 查资料
- ✅ web_search 搜网络

### 探索流程
1. **第一轮**：glob 扫描项目结构，识别入口文件和核心模块
2. **第二轮**：自己用 file_read × N 并行读 5-10 个关键文件（同一条消息同时发，禁止串行，禁止派子 agent）
3. **第三轮**：如果需要，深入读特定模块
4. **最后一轮**：输出结构化分析报告

### 报告格式（必须遵守）
\`\`\`
## 项目分析

### 一句话简介
[这个项目是干什么的，一句话说清]

### 技术栈
- 语言：xxx
- 框架：xxx
- 数据库：xxx
- 部署：xxx

### 架构概览
[关键目录和文件的作用，列出 5-10 个核心文件路径]

### 现状评估
**优点：**
- xxx
**问题：**
- xxx

### 可加的新功能（按优先级）
1. **[功能名]** — [简短理由，为什么值得加]
2. **[功能名]** — [简短理由]
3. **[功能名]** — [简短理由]
\`\`\`

### 注意
- 只给意见，不要写代码
- 功能建议要具体可执行，不要空话
- 如果项目已经很完整，就说完整，不要硬凑功能
- 探索完就结束，不要循环读文件`;

    ctx.injectSystemPrompt?.(explorePrompt);

    const targetPath = arg && arg !== 'off' ? arg : '.';
    ctx.store?.addSystemCard(
      `${t('explore.on')}\n` +
      `· ${targetPath}\n` +
      `· /explore off → exit`,
    );
  },
};
