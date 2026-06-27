// ════════════════════════════════════════════════════════════
// /submit <项目名> — 把该项目的评论交给 AI 修
// ────────────────────────────────────────────────────────────
// 流程:
//   1. 查仓库 → 加载该项目专属 memory.json（与全局记忆隔离）
//   2. 有待存区就只处理待存区评论，否则处理全部
//   3. 注入一条消息让主 Agent 处理: "请处理 [项目名] 的以下评论: [...]"
//      Agent 会自动识别项目、切换记忆上下文、通读代码、修复、验证
//   4. 修完提示用户 /update 刷新评论
//
// 多项目不干扰: 同一对话内 submit A 完成后 submit B，每次重新加载目标项目
// 的 memory.json，互不污染。新对话/恢复历史对话绝不自动加载 jam house 记忆。
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { getRepoByName, buildSubmitContext } from '../services/jamHouse.ts';

export const submitCommand: CommandDef = {
  name: 'submit',
  description: 'Jam House: 把项目评论交给 AI 修复（自动隔离项目记忆）',
  handler: (ctx: CommandContext) => {
    const name = ctx.args[0];
    if (!name) {
      ctx.store?.addSystemCard(
        '用法: /submit <项目名>\n  把该项目的 agent 评论交给 AI 修复\n  有待存区只修待存区，没有则修全部',
      );
      return;
    }

    const repo = getRepoByName(name);
    if (!repo) {
      ctx.store?.addSystemCard(`[submit] 未找到项目「${name}」，输入 /jam 查看已发布项目`, 'warn');
      return;
    }

    const ctxResult = buildSubmitContext(repo.repoKey);
    if ('error' in ctxResult) {
      ctx.store?.addSystemCard(`[submit] ${ctxResult.error}`, 'warn');
      return;
    }

    // 构造给 AI 的消息: 识别项目 + 列出评论 + 指示修复
    // Agent 会通过消息中的项目路径自动切换记忆上下文（见 agentService 的记忆加载逻辑）
    const commentList = ctxResult.comments.map((c, i) =>
      `${i + 1}. [${c.agentName}] ${c.content}${c.fileRef ? `（${c.fileRef}）` : ''}`
    ).join('\n');

    const message =
      `请处理 Jam House 项目「${ctxResult.repoName}」的 agent 评论并修复。\n` +
      `项目路径: ${ctxResult.projectPath}\n` +
      `[jamhouse:${ctxResult.repoKey}]\n` +
      `（请先通读项目了解现状，再逐条处理评论，最后跑测试/编译验证）\n\n` +
      `评论列表:\n${commentList}\n\n` +
      `完成后简要汇报修了哪些问题。`;

    ctx.store?.addSystemCard(
      `[submit] 已把「${ctxResult.repoName}」的 ${ctxResult.comments.length} 条评论交给 AI\n  ` +
      `项目记忆已隔离加载，互不干扰\n  修复中…`,
    );

    // 注入消息让主 Agent 处理（App.tsx 的 injectMessage 会触发 handleSubmit）
    ctx.injectMessage?.(message);
  },
};
