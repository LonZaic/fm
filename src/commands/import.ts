// ════════════════════════════════════════════════════════════
// /import — 从 JSON 文件导入会话（与 /share json 配对）
// ════════════════════════════════════════════════════════════
// 命令：
//   /import <file-path>     从指定 JSON 文件导入会话
//   /import <序号>          从 /share list 列出的第 N 个导出导入
//   /import                 显示用法 + 最近导出列表
//
// 流程：
//   1. 读取 JSON 文件
//   2. 校验 format === 'fm-cli-session'
//   3. 生成新 session ID，保存到 DB
//   4. 切换当前会话到新导入的会话
//   5. 更新 ctx.state（messages / plan / memoryDoc）
//
// 兼容性：
//   - 缺失字段用默认值填充（memoryDoc 缺失 → 空 doc）
//   - messages 字段缺失或非数组 → 报错
//   - format 不匹配 → 报错（防止导入任意 JSON）
// ════════════════════════════════════════════════════════════
import { join, isAbsolute } from 'path';
import { homedir } from 'os';
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import type { CommandDef, CommandContext } from './index.ts';
import type { SessionExportJson } from './share.ts';
import type { Message, Plan, MemoryDocument } from '../core/types.ts';
import { createEmptyMemoryDoc } from '../core/types.ts';
import { saveCurrentSession } from '../services/sessionService.ts';

const SHARES_DIR = join(homedir(), '.fm', 'shares');

/** 生成新 session ID（与 useSession.ts 的 uid() 一致风格） */
function newSessionId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 列出最近导出（与 share.ts listShares 一致） */
function listShares(): { name: string; fullPath: string; size: number; mtime: number }[] {
  if (!existsSync(SHARES_DIR)) return [];
  const files = readdirSync(SHARES_DIR).filter(f => f.endsWith('.json'));
  return files
    .map(name => {
      const fullPath = join(SHARES_DIR, name);
      const st = statSync(fullPath);
      return { name, fullPath, size: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 10);
}

/** 校验并提取 JSON 数据 */
function validateAndExtract(raw: unknown): SessionExportJson {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('JSON 根必须是对象');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'fm-cli-session') {
    throw new Error(
      `format 不匹配: 期望 "fm-cli-session"，实际 "${String(obj.format)}"。` +
      `请确认这是 fm-cli /share json 导出的文件。`
    );
  }
  if (!Array.isArray(obj.messages)) {
    throw new Error('messages 字段必须是数组');
  }

  // 校验每条 message 至少有 id/role/content/timestamp
  for (let i = 0; i < obj.messages.length; i++) {
    const m = obj.messages[i] as Record<string, unknown>;
    if (!m || typeof m !== 'object') {
      throw new Error(`messages[${i}] 不是对象`);
    }
    if (typeof m.id !== 'string' || typeof m.role !== 'string' || typeof m.content !== 'string') {
      throw new Error(`messages[${i}] 缺少必要字段 (id/role/content)`);
    }
    if (typeof m.timestamp !== 'number') {
      // 兼容：缺失时间戳用 0
      m.timestamp = 0;
    }
  }

  // 用默认值填充缺失字段
  const memoryDoc: MemoryDocument = (obj.memoryDoc as MemoryDocument) ?? createEmptyMemoryDoc();
  if (!memoryDoc.updatedAt) memoryDoc.updatedAt = Date.now();

  return {
    format: 'fm-cli-session',
    version: (obj.version as string) ?? 'unknown',
    exportedAt: (obj.exportedAt as number) ?? 0,
    sourceSessionId: (obj.sourceSessionId as string) ?? 'unknown',
    sessionName: (obj.sessionName as string) ?? '导入的会话',
    messages: obj.messages as Message[],
    plan: (obj.plan as Plan | null) ?? null,
    memoryDoc,
    createdAt: (obj.createdAt as number) ?? Date.now(),
    updatedAt: (obj.updatedAt as number) ?? Date.now(),
    projectPaths: Array.isArray(obj.projectPaths) ? (obj.projectPaths as string[]) : [],
    cwd: typeof obj.cwd === 'string' ? obj.cwd : undefined,
  };
}

export const importCommand: CommandDef = {
  name: 'import',
  description: '从 JSON 文件导入会话（与 /share json 配对）',
  handler: async (ctx: CommandContext) => {
    const arg = ctx.args[0];

    // 无参数 → 显示用法 + 最近导出列表
    if (!arg) {
      const shares = listShares();
      const shareLines = shares.length === 0
        ? '  （暂无 JSON 导出）'
        : shares.map((s, i) => {
            const kb = (s.size / 1024).toFixed(1);
            const time = new Date(s.mtime).toLocaleString('zh-CN');
            return `  [${i + 1}] ${s.name} · ${kb}KB · ${time}`;
          }).join('\n');
      ctx.store?.addSystemCard(
        '用法:\n' +
        '  /import <file-path>     从指定 JSON 文件导入\n' +
        '  /import <序号>          从最近导出列表中按序号导入\n\n' +
        `最近 JSON 导出:\n${shareLines}\n\n` +
        `目录: ${SHARES_DIR}`
      );
      return;
    }

    // 解析文件路径
    let filePath: string;
    // 数字 → 从 share list 索引
    if (/^\d+$/.test(arg)) {
      const idx = parseInt(arg, 10);
      const shares = listShares();
      if (isNaN(idx) || idx < 1 || idx > shares.length) {
        ctx.store?.addErrorCard(`序号无效: ${arg}（共 ${shares.length} 个 JSON 导出）`);
        return;
      }
      filePath = shares[idx - 1]!.fullPath;
    } else if (isAbsolute(arg) || existsSync(arg)) {
      filePath = arg;
    } else {
      // 相对路径 → 尝试在 shares 目录下找
      const candidate = join(SHARES_DIR, arg);
      if (existsSync(candidate)) {
        filePath = candidate;
      } else {
        ctx.store?.addErrorCard(
          `文件不存在: ${arg}\n` +
          `提示: 可以用绝对路径，或文件名（自动在 ${SHARES_DIR} 下查找）`
        );
        return;
      }
    }

    if (!existsSync(filePath)) {
      ctx.store?.addErrorCard(`文件不存在: ${filePath}`);
      return;
    }

    try {
      const raw = readFileSync(filePath, 'utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (e: any) {
        throw new Error(`JSON 解析失败: ${e?.message || e}`);
      }

      const data = validateAndExtract(parsed);

      // 生成新 session ID 并保存到 DB
      const newId = newSessionId();
      await saveCurrentSession(
        newId,
        data.messages,
        data.plan,
        data.memoryDoc,
        `${data.sessionName}（导入）`,
        data.cwd ?? process.cwd(),
      );

      // 切换当前会话到导入的会话
      const ok = await ctx.session.load(newId);
      if (!ok) {
        ctx.store?.addErrorCard('导入后加载失败：会话已保存但未能切换');
        return;
      }

      // 同步 state（与 /sessions load 一致）
      ctx.state.messages = ctx.session.getMessages();
      ctx.state.plan = ctx.session.getPlan();
      ctx.state.memoryDoc = ctx.session.getMemoryDoc();

      ctx.store?.addSystemCard(
        `✓ 已导入会话\n` +
        `来源: ${filePath}\n` +
        `新会话 ID: ${newId}\n` +
        `消息数: ${data.messages.length} · 计划: ${data.plan ? data.plan.steps.length + '步' : '无'}\n` +
        `导出版本: ${data.version} · 导出时间: ${data.exportedAt ? new Date(data.exportedAt).toLocaleString('zh-CN') : '未知'}\n\n` +
        `已切换到该会话，可以继续对话。`
      );
    } catch (e: any) {
      ctx.store?.addErrorCard(`导入失败: ${e?.message || e}`);
    }
  },
};
