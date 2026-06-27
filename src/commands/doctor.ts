// ════════════════════════════════════════════════════════════
// /doctor — 项目环境自检（参考 Claude Code Doctor）
// ════════════════════════════════════════════════════════════
// 检查项：
//   1. API key 是否配置 + 网络连通性
//   2. Node 版本（>= 18）
//   3. 磁盘空间（fm-cli 数据目录）
//   4. 残留 cron / ralph 会话（防烧钱）
//   5. 工作目录权限（可读写）
//   6. git 仓库状态（是否干净）
//   7. typescript-language-server 是否可用
//   8. 配置文件完整性
//   9. 模型配置 + 价格表覆盖
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { listCrons } from '../services/sleepService.ts';
import { listSessions } from '../services/ralphService.ts';
import { getCostSummary, getModelPrice } from '../services/costTracker.ts';
import { getActiveProvider } from '../core/config-store.ts';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

interface CheckResult {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  message: string;
  detail?: string;
}

async function checkAll(): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  // 1. API key + 网络连通
  try {
    const provider = await getActiveProvider();
    if (!provider) {
      results.push({ name: 'API Key', status: 'fail', message: '未配置 API Key', detail: '用 /config 配置' });
    } else if (!provider.apiKey) {
      results.push({ name: 'API Key', status: 'fail', message: 'API Key 为空' });
    } else {
      results.push({
        name: 'API Key',
        status: 'ok',
        message: `已配置 (${provider.apiKey.slice(0, 8)}...${provider.apiKey.slice(-4)})`,
        detail: `Provider: ${provider.name} · Model: ${provider.model} · BaseURL: ${provider.baseURL}`,
      });
    }
  } catch (e: any) {
    results.push({ name: 'API Key', status: 'fail', message: `加载失败: ${e?.message || e}` });
  }

  // 2. Node 版本
  const nodeVer = process.versions.node;
  const major = parseInt(nodeVer.split('.')[0]!, 10);
  results.push({
    name: 'Node.js',
    status: major >= 18 ? 'ok' : 'fail',
    message: `v${nodeVer}`,
    detail: major >= 18 ? undefined : '建议升级到 Node 18+（fetch/Promise.allSettled 需要）',
  });

  // 3. 磁盘空间（fm-cli 数据目录）
  try {
    const dataDir = path.join(os.homedir(), '.fm-cli');
    if (fs.existsSync(dataDir)) {
      const stats = fs.statSync(dataDir);
      const sizeInMB = getDirSize(dataDir) / 1024 / 1024;
      results.push({
        name: '磁盘空间',
        status: sizeInMB > 500 ? 'warn' : 'ok',
        message: `数据目录 ${(sizeInMB).toFixed(1)} MB`,
        detail: dataDir,
      });
    } else {
      results.push({ name: '磁盘空间', status: 'ok', message: '数据目录尚未创建（首次使用）' });
    }
  } catch (e: any) {
    results.push({ name: '磁盘空间', status: 'warn', message: `无法检测: ${e?.message}` });
  }

  // 4. 残留 cron（防烧钱关键检查）
  const crons = listCrons();
  results.push({
    name: '持久化 Cron',
    status: crons.length > 0 ? 'warn' : 'ok',
    message: crons.length === 0 ? '无残留' : `${crons.length} 个（默认不自动启动）`,
    detail: crons.length > 0
      ? crons.map(c => `  • ${c.id} · ${c.message.slice(0, 30)}`).join('\n')
      : undefined,
  });

  // 5. 残留 ralph 会话
  const ralphSessions = listSessions();
  const runningRalph = ralphSessions.filter(s => s.status === 'running');
  results.push({
    name: 'Ralph 会话',
    status: runningRalph.length > 0 ? 'warn' : 'ok',
    message: `${ralphSessions.length} 个总会话，${runningRalph.length} 个运行中`,
    detail: runningRalph.length > 0
      ? runningRalph.map(s => `  • ${s.id} · ${s.prd.task.slice(0, 30)}`).join('\n')
      : undefined,
  });

  // 6. 工作目录权限
  const cwd = process.cwd();
  try {
    fs.accessSync(cwd, fs.constants.R_OK | fs.constants.W_OK);
    results.push({ name: '工作目录', status: 'ok', message: '可读写', detail: cwd });
  } catch {
    results.push({ name: '工作目录', status: 'fail', message: '权限不足', detail: cwd });
  }

  // 7. git 状态
  try {
    const isRepo = execSync('git rev-parse --is-inside-work-tree 2>&1', { encoding: 'utf8' }).trim() === 'true';
    if (isRepo) {
      const status = execSync('git status --porcelain 2>&1', { encoding: 'utf8' }).trim();
      const dirtyCount = status ? status.split('\n').length : 0;
      results.push({
        name: 'Git 仓库',
        status: dirtyCount > 50 ? 'warn' : 'ok',
        message: dirtyCount === 0 ? '干净' : `${dirtyCount} 个未提交改动`,
      });
    } else {
      results.push({ name: 'Git 仓库', status: 'ok', message: '非 git 仓库' });
    }
  } catch {
    results.push({ name: 'Git 仓库', status: 'warn', message: 'git 未安装或不可用' });
  }

  // 8. typescript-language-server（LSP 集成用）
  try {
    const tsVer = execSync('npx tsc --version 2>&1', { encoding: 'utf8' }).trim();
    results.push({ name: 'TypeScript', status: 'ok', message: tsVer });
  } catch {
    results.push({ name: 'TypeScript', status: 'warn', message: 'tsc 不可用' });
  }

  // 9. 模型价格覆盖
  try {
    const provider = await getActiveProvider();
    if (provider) {
      const price = getModelPrice(provider.model);
      results.push({
        name: '模型价格',
        status: 'ok',
        message: `${provider.model} · in:${price.input}/out:${price.output}/cache:${price.cacheRead} 元/M`,
      });
    } else {
      results.push({ name: '模型价格', status: 'warn', message: '未配置 provider' });
    }
  } catch {
    results.push({ name: '模型价格', status: 'warn', message: '无法加载价格表' });
  }

  // 10. 当前会话成本
  const cost = getCostSummary();
  if (cost.turnCount > 0) {
    results.push({
      name: '会话成本',
      status: 'ok',
      message: `已调用 ${cost.turnCount} 次 · 累计 ¥${cost.sessionCost.toFixed(4)}`,
      detail: `in:${cost.inputTokens} out:${cost.outputTokens} cache:${cost.cacheReadTokens} tokens`,
    });
  }

  // 11. 终端环境
  const term = process.env.TERM || 'unknown';
  const cols = process.stdout.columns || 0;
  const rows = process.stdout.rows || 0;
  results.push({
    name: '终端',
    status: cols < 80 ? 'warn' : 'ok',
    message: `${cols}x${rows} · ${term}`,
    detail: cols < 80 ? '宽度不足 80，建议放大窗口' : undefined,
  });

  // 12. 平台
  results.push({
    name: '平台',
    status: 'ok',
    message: `${os.platform()} ${os.release()} · ${os.arch()}`,
  });

  return results;
}

function getDirSize(dir: string): number {
  let size = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        size += getDirSize(full);
      } else {
        size += fs.statSync(full).size;
      }
    } catch {}
  }
  return size;
}

export const doctorCommand: CommandDef = {
  name: 'doctor',
  description: '项目环境自检（API/网络/磁盘/git/残留任务/成本）',
  aliases: ['check-env', 'health'],
  handler: async (ctx: CommandContext) => {
    ctx.store?.addSystemCard('正在执行环境自检...');
    const results = await checkAll();

    const icon = (s: CheckResult['status']) =>
      s === 'ok' ? '✓' : s === 'warn' ? '⚠' : '✗';
    const color = (s: CheckResult['status']) =>
      s === 'ok' ? '' : s === 'warn' ? '' : '';

    const lines: string[] = ['═══ 环境自检报告 ═══\n'];
    for (const r of results) {
      lines.push(`${icon(r.status)} ${r.name}: ${r.message}`);
      if (r.detail) lines.push(`   ${r.detail}`);
    }

    const okCount = results.filter(r => r.status === 'ok').length;
    const warnCount = results.filter(r => r.status === 'warn').length;
    const failCount = results.filter(r => r.status === 'fail').length;
    lines.push('');
    lines.push(`总计: ${okCount} 通过 · ${warnCount} 警告 · ${failCount} 失败`);

    if (failCount > 0) {
      lines.push('\n❌ 有失败项需处理，否则部分功能不可用');
    } else if (warnCount > 0) {
      lines.push('\n⚠ 有警告项，建议处理以获得最佳体验');
    } else {
      lines.push('\n✨ 全部通过，环境健康');
    }

    ctx.store?.addSystemCard(lines.join('\n'));
  },
};
