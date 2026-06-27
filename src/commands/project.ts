// ════════════════════════════════════════════════════════════
// commands/project.ts — /project 多项目管理
// ────────────────────────────────────────────────────────────
// /project                  查看当前项目 + 已知项目列表
// /project list             列出所有项目
// /project current          显示当前项目详情
// /project switch <path|name|id>   切换当前项目(chdir + 更新 current)
// /project add <path> [name]       添加项目到工作区
// /project remove <path|name|id>   从工作区移除项目
// /project rename <path|name|id> <new-name>   重命名项目
// /project sync             从历史会话的 cwd 回收项目(自动归集)
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  listProjects,
  getCurrentProject,
  switchProject,
  addProject,
  removeProject,
  findProject,
  renameProject,
  syncProjectsFromPaths,
} from '../services/workspace.ts';
import { listSessions } from '../core/session.ts';

export const projectCommand: CommandDef = {
  name: 'project',
  description: '多项目管理: list/switch/add/remove/sync',
  aliases: ['proj', 'pj'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? '';

    // /project 或 /project current — 查看当前
    if (!sub || sub === 'current') {
      const cur = await getCurrentProject();
      if (!cur) {
        ctx.store?.addSystemCard('当前未选择项目');
        return;
      }
      const projects = await listProjects();
      const lines: string[] = [];
      lines.push(`📦 当前项目: ${cur.name}`);
      lines.push(`   路径: ${cur.path}`);
      lines.push(`   ID:   ${cur.id}`);
      lines.push(`   工作目录: ${process.cwd()}`);
      lines.push('');
      lines.push(`已知项目 (${projects.length}):`);
      for (const p of projects) {
        const mark = p.id === cur.id ? ' ← 当前' : '';
        lines.push(`  • ${p.name}  (${p.path})${mark}`);
      }
      lines.push('');
      lines.push('用法:');
      lines.push('  /project switch <path|name|id>  切换项目');
      lines.push('  /project add <path> [name]      添加项目');
      lines.push('  /project remove <path|name|id>  移除项目');
      lines.push('  /project sync                   从历史会话归集项目');
      ctx.store?.addSystemCard(lines.join('\n'));
      return;
    }

    // /project list
    if (sub === 'list' || sub === 'ls') {
      const projects = await listProjects();
      const cur = await getCurrentProject();
      if (projects.length === 0) {
        ctx.store?.addSystemCard('暂无项目,用 /project add <path> 添加');
        return;
      }
      const lines: string[] = ['项目列表:'];
      for (const p of projects) {
        const mark = cur && p.id === cur.id ? ' ← 当前' : '';
        const time = new Date(p.lastUsed).toLocaleString('zh-CN');
        lines.push(`  • ${p.name}`);
        lines.push(`      路径: ${p.path}${mark}`);
        lines.push(`      最后使用: ${time}`);
      }
      ctx.store?.addSystemCard(lines.join('\n'));
      return;
    }

    // /project switch <query>
    if (sub === 'switch' || sub === 's' || sub === 'sw') {
      const query = ctx.args[1];
      if (!query) {
        ctx.store?.addSystemCard('用法: /project switch <path|name|id>');
        return;
      }
      // 先查已知项目
      let target = await findProject(query);
      // 没找到 → 当作路径直接 switch(会自动注册)
      if (!target) {
        try {
          target = await switchProject(query);
        } catch (e: any) {
          ctx.store?.addErrorCard(`切换失败: ${e?.message || String(e)}`);
          return;
        }
      } else {
        try {
          target = await switchProject(target.path);
        } catch (e: any) {
          ctx.store?.addErrorCard(`切换失败: ${e?.message || String(e)}`);
          return;
        }
      }
      ctx.store?.addSystemCard(
        `✓ 已切换到项目: ${target.name}\n` +
        `  路径: ${target.path}\n` +
        `  工作目录已更新,后续操作都在此项目下进行`
      );
      return;
    }

    // /project add <path> [name]
    if (sub === 'add' || sub === 'a') {
      const path = ctx.args[1];
      if (!path) {
        ctx.store?.addSystemCard('用法: /project add <path> [name]');
        return;
      }
      const name = ctx.args[2];
      try {
        const entry = await addProject(path, name);
        ctx.store?.addSystemCard(
          `✓ 已添加项目: ${entry.name}\n  路径: ${entry.path}\n  ID: ${entry.id}`
        );
      } catch (e: any) {
        ctx.store?.addErrorCard(`添加失败: ${e?.message || String(e)}`);
      }
      return;
    }

    // /project remove <query>
    if (sub === 'remove' || sub === 'rm') {
      const query = ctx.args[1];
      if (!query) {
        ctx.store?.addSystemCard('用法: /project remove <path|name|id>');
        return;
      }
      const target = await findProject(query);
      if (!target) {
        ctx.store?.addErrorCard(`未找到项目: ${query}`);
        return;
      }
      const ok = await removeProject(target.path);
      ctx.store?.addSystemCard(
        ok ? `✓ 已移除项目: ${target.name} (${target.path})` : `移除失败: ${target.name}`
      );
      return;
    }

    // /project rename <query> <new-name>
    if (sub === 'rename' || sub === 'rn') {
      const query = ctx.args[1];
      const newName = ctx.args[2];
      if (!query || !newName) {
        ctx.store?.addSystemCard('用法: /project rename <path|name|id> <new-name>');
        return;
      }
      const target = await findProject(query);
      if (!target) {
        ctx.store?.addErrorCard(`未找到项目: ${query}`);
        return;
      }
      const updated = await renameProject(target.path, newName);
      ctx.store?.addSystemCard(
        updated ? `✓ 已重命名: ${target.name} → ${newName}` : `重命名失败`
      );
      return;
    }

    // /project sync — 从历史会话的 cwd 归集项目
    if (sub === 'sync') {
      const sessions = await listSessions();
      const paths = sessions
        .map(s => s.cwd)
        .filter((p): p is string => !!p);
      // 加上当前 cwd
      paths.push(process.cwd());
      const added = await syncProjectsFromPaths(paths);
      ctx.store?.addSystemCard(
        `✓ 同步完成: 新增 ${added} 个项目,共 ${(await listProjects()).length} 个\n` +
        `  (从 ${sessions.length} 个历史会话的 cwd 归集)`
      );
      return;
    }

    ctx.store?.addSystemCard(
      `未知子命令: ${sub}\n` +
      `用法:\n` +
      `  /project                      查看当前\n` +
      `  /project list                 列出所有\n` +
      `  /project switch <query>       切换\n` +
      `  /project add <path> [name]    添加\n` +
      `  /project remove <query>       移除\n` +
      `  /project rename <query> <name> 重命名\n` +
      `  /project sync                 从历史会话归集`
    );
  },
};
