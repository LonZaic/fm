// ════════════════════════════════════════════════════════════
// /chunk — Chunks 库管理
// ════════════════════════════════════════════════════════════
// 用法：
//   /chunk                    列出所有 chunks（按分类分组）
//   /chunk list               同上
//   /chunk <1-1>              把第 1 轮第 1 项总结入库（AI 生成代码）
//   /chunk category <分类>    按分类浏览（style/logic/perf/arch/tool）
//   /chunk view <id>          查看某个 chunk 的完整代码
//   /chunk delete <id>        删除 chunk
//   /chunk search <关键词>    搜索相关 chunks
//   /chunk inject <id>        手动把某个 chunk 注入到下一轮对话
//
// 文件拆分：
//   - commands/chunk.ts（本文件）：命令入口，参数路由
//   - services/chunkStore.ts：数据层 CRUD
//   - services/chunkSummary.ts：AI 生成总结/代码
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  listChunks, findChunk, deleteChunk,
  CATEGORY_LABELS, type ChunkCategory,
} from '../services/chunkStore.ts';
import { saveChunkFromSummary, extractRoundContext } from '../services/chunkSummary.ts';

const VALID_CATEGORIES: ChunkCategory[] = ['style', 'logic', 'perf', 'arch', 'tool', 'other'];

/** /chunk list — 按分类分组列出 */
function handleList(ctx: CommandContext): void {
  const chunks = listChunks();
  if (chunks.length === 0) {
    ctx.store?.addSystemCard(
      'Chunks 库为空\n\n' +
      '每轮 AI 完成后会自动总结可复用片段（编号 1-1, 1-2...）\n' +
      '输入 /chunk 1-1 把总结项入库',
    );
    return;
  }
  // 按分类分组
  const byCategory: Record<string, typeof chunks> = {};
  for (const c of chunks) {
    (byCategory[c.category] ??= []).push(c);
  }
  const lines: string[] = [`Chunks 库 (${chunks.length} 项)`];
  for (const cat of VALID_CATEGORIES) {
    const items = byCategory[cat];
    if (!items || items.length === 0) continue;
    lines.push(`\n[${CATEGORY_LABELS[cat]}] ${items.length} 项`);
    for (const c of items) {
      lines.push(`  ${c.id.padEnd(6)} ${c.name}  ${c.description.slice(0, 30)}`);
    }
  }
  ctx.store?.addSystemCard(lines.join('\n'));
}

/** /chunk category <分类> — 按分类浏览 */
function handleCategory(ctx: CommandContext, cat: string): void {
  if (!VALID_CATEGORIES.includes(cat as ChunkCategory)) {
    ctx.store?.addErrorCard(
      `无效分类: ${cat}\n可选: ${VALID_CATEGORIES.map(c => `${c}(${CATEGORY_LABELS[c as ChunkCategory]})`).join(', ')}`,
    );
    return;
  }
  const chunks = listChunks(cat as ChunkCategory);
  if (chunks.length === 0) {
    ctx.store?.addSystemCard(`[${CATEGORY_LABELS[cat as ChunkCategory]}] 分类下暂无 chunks`);
    return;
  }
  const lines = chunks.map(c => `  ${c.id.padEnd(6)} ${c.name}\n         ${c.description}`);
  ctx.store?.addSystemCard(
    `[${CATEGORY_LABELS[cat as ChunkCategory]}] ${chunks.length} 项\n${lines.join('\n')}`,
  );
}

/** /chunk view <id> — 查看完整代码 */
function handleView(ctx: CommandContext, id: string): void {
  const chunk = findChunk(id);
  if (!chunk) {
    ctx.store?.addErrorCard(`未找到 chunk: ${id}`);
    return;
  }
  ctx.store?.addSystemCard(
    `Chunk: ${chunk.name}\n` +
    `分类: ${CATEGORY_LABELS[chunk.category]} · 轮次: ${chunk.fromRound}\n` +
    `描述: ${chunk.description}\n` +
    `关键词: ${chunk.keywords.join(', ')}\n\n` +
    `──── 代码 ────\n${chunk.code}`,
  );
}

/** /chunk delete <id> */
function handleDelete(ctx: CommandContext, id: string): void {
  const ok = deleteChunk(id);
  ctx.store?.addSystemCard(ok ? `已删除: ${id}` : `未找到: ${id}`);
}

/** /chunk search <关键词> */
function handleSearch(ctx: CommandContext, keyword: string): void {
  const chunks = listChunks();
  const lower = keyword.toLowerCase();
  const matched = chunks.filter(c =>
    c.name.toLowerCase().includes(lower) ||
    c.description.toLowerCase().includes(lower) ||
    c.keywords.some(k => k.toLowerCase().includes(lower)),
  );
  if (matched.length === 0) {
    ctx.store?.addSystemCard(`未找到匹配 "${keyword}" 的 chunks`);
    return;
  }
  const lines = matched.map(c => `  ${c.id.padEnd(6)} ${c.name} [${CATEGORY_LABELS[c.category]}]`);
  ctx.store?.addSystemCard(`搜索 "${keyword}" → ${matched.length} 项\n${lines.join('\n')}`);
}

/** /chunk inject <id> — 手动注入到下一轮对话 */
function handleInject(ctx: CommandContext, id: string): void {
  const chunk = findChunk(id);
  if (!chunk) {
    ctx.store?.addErrorCard(`未找到 chunk: ${id}`);
    return;
  }
  const prompt = `[可复用片段] ${chunk.name}\n描述: ${chunk.description}\n代码:\n${chunk.code}`;
  ctx.injectSystemPrompt?.(prompt);
  ctx.store?.addSystemCard(`✓ 已注入 "${chunk.name}" 到下一轮对话`);
}

/** /chunk <1-1> — 把轮次总结项入库 */
async function handleSaveFromSummary(ctx: CommandContext, id: string): Promise<void> {
  // 解析 1-1 格式
  const match = id.match(/^(\d+)-(\d+)$/);
  if (!match) {
    ctx.store?.addErrorCard(`格式错误: ${id}（应为 轮次-序号，如 1-1）`);
    return;
  }
  const round = parseInt(match[1], 10);
  const roundCtx = extractRoundContext(ctx.state.messages);
  ctx.store?.addSystemCard(`正在整理 ${id} 入库...`);
  const result = await saveChunkFromSummary(round, id, roundCtx);
  if (result.ok) {
    ctx.store?.addSystemCard(result.message);
  } else {
    ctx.store?.addErrorCard(result.message);
  }
}

export const chunkCommand: CommandDef = {
  name: 'chunk',
  description: 'Chunks 库: list / <1-1>入库 / category / view / delete / search / inject',
  aliases: ['chunks'],
  handler: async (ctx) => {
    const sub = ctx.args[0] ?? 'list';

    // /chunk list
    if (sub === 'list' || sub === 'ls') {
      handleList(ctx);
      return;
    }

    // /chunk category <分类>
    if (sub === 'category' || sub === 'cat') {
      handleCategory(ctx, ctx.args[1] ?? '');
      return;
    }

    // /chunk view <id>
    if (sub === 'view' || sub === 'show') {
      handleView(ctx, ctx.args[1] ?? '');
      return;
    }

    // /chunk delete <id>
    if (sub === 'delete' || sub === 'rm') {
      handleDelete(ctx, ctx.args[1] ?? '');
      return;
    }

    // /chunk search <关键词>
    if (sub === 'search' || sub === 'find') {
      handleSearch(ctx, ctx.args.slice(1).join(' ') || '');
      return;
    }

    // /chunk inject <id>
    if (sub === 'inject') {
      handleInject(ctx, ctx.args[1] ?? '');
      return;
    }

    // /chunk <1-1> — 数字-数字格式 → 入库
    if (/^\d+-\d+$/.test(sub)) {
      await handleSaveFromSummary(ctx, sub);
      return;
    }

    // 未知子命令
    ctx.store?.addSystemCard(
      'Chunks 库用法:\n' +
      '  /chunk                  列出所有（按分类分组）\n' +
      '  /chunk <1-1>            把第 1 轮第 1 项总结入库\n' +
      '  /chunk category <分类>  按分类浏览（style/logic/perf/arch/tool）\n' +
      '  /chunk view <id>        查看完整代码\n' +
      '  /chunk search <关键词>  搜索\n' +
      '  /chunk inject <id>      注入到下一轮对话\n' +
      '  /chunk delete <id>      删除',
    );
  },
};
