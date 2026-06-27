// ════════════════════════════════════════════════════════════
// agent/behaviorLearner.ts — 学习型 Skill 生成
// ════════════════════════════════════════════════════════════
// 用户需求：
//   "用户手动操作 3 次相同模式 → 自动提示'要不要存成 skill？'
//    把 saveChunkFromCode 扩展成行为学习"
//
// 思路：
//   - 监听 file_write / replace_in_file 工具调用
//   - 提取"行为指纹"（文件类型 + 操作类型 + 代码结构特征）
//   - 同一指纹出现 3 次 → 触发提示
//   - 持久化到 ~/.fm/behavior.json
//   - 用户接受 → 调 saveChunkFromCode 存为新 chunk/skill
//
// 文件结构（单文件、纯函数、无副作用）：
//   - recordOperation(): 每次写操作后调用，记录指纹
//   - checkRecurringPattern(): 检查是否到 3 次阈值
//   - promptToSaveSkill(): 生成给 UI 的提示文案
//   - persistToSkill(): 用户接受后落盘成 skill
// ════════════════════════════════════════════════════════════
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { saveChunkFromCode } from './matcher.js';

// ─── 常量 ────────────────────────────────────────────────────
const FM_DIR = join(homedir(), '.fm');
const BEHAVIOR_FILE = join(FM_DIR, 'behavior.json');
const TRIGGER_THRESHOLD = 3;        // 同一指纹出现 3 次触发提示
const MAX_RECORDS_PER_FINGERPRINT = 10; // 每个指纹最多保留 10 条记录，避免文件膨胀

// ─── 类型 ────────────────────────────────────────────────────

/** 一次写操作的行为指纹 */
export interface BehaviorFingerprint {
  /** 指纹哈希（同指纹=同模式） */
  hash: string;
  /** 文件扩展名 */
  ext: string;
  /** 操作类型: file_write / replace_in_file */
  operation: string;
  /** 代码结构特征（取前 3 个匹配） */
  patterns: string[];
  /** 推断的简短描述（给用户看） */
  description: string;
}

/** 一条操作记录 */
export interface OperationRecord {
  fingerprint: BehaviorFingerprint;
  /** 最近一次的文件路径 */
  lastFilePath: string;
  /** 最近一次的时间戳 */
  lastTimestamp: number;
  /** 累计出现次数 */
  count: number;
  /** 最近 N 次的文件路径（最多 5 个） */
  recentFiles: string[];
  /** 是否已经提示过用户存 skill（避免反复打扰） */
  prompted: boolean;
}

/** 持久化的行为日志 */
interface BehaviorLog {
  version: 1;
  records: OperationRecord[];
}

// ─── 内部状态 ────────────────────────────────────────────────
let cache: BehaviorLog | null = null;

// ─── 持久化 ─────────────────────────────────────────────────

function loadLog(): BehaviorLog {
  if (cache) return cache;
  try {
    if (existsSync(BEHAVIOR_FILE)) {
      const raw = readFileSync(BEHAVIOR_FILE, 'utf-8');
      cache = JSON.parse(raw) as BehaviorLog;
      return cache;
    }
  } catch {
    // 损坏文件忽略，重建
  }
  cache = { version: 1, records: [] };
  return cache;
}

function saveLog(log: BehaviorLog): void {
  try {
    if (!existsSync(FM_DIR)) mkdirSync(FM_DIR, { recursive: true });
    writeFileSync(BEHAVIOR_FILE, JSON.stringify(log, null, 2), 'utf-8');
  } catch {
    // 持久化失败不影响主流程
  }
}

// ─── 指纹提取 ───────────────────────────────────────────────

/** 已知的代码结构模式（按出现顺序匹配，取前 3 个） */
const STRUCTURE_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /export\s+(default\s+)?(function|class|const)\s+\w+/i, label: 'export 定义' },
  { regex: /class\s+\w+/i, label: 'class 定义' },
  { regex: /interface\s+\w+/i, label: 'interface 定义' },
  { regex: /router\.(get|post|put|delete|patch)\s*\(/i, label: '路由定义' },
  { regex: /app\.(get|post|put|delete)\s*\(/i, label: 'express 路由' },
  { regex: /@(Component|Injectable|Module|Controller)\b/i, label: '装饰器' },
  { regex: /function\s+\w+\s*\(/i, label: '函数定义' },
  { regex: /def\s+\w+\s*\(/i, label: 'python 函数' },
  { regex: /fn\s+\w+/i, label: 'rust 函数' },
  { regex: /test\s*\(/i, label: '测试用例' },
  { regex: /describe\s*\(/i, label: '测试套件' },
  { regex: /import\s+.*from\s+['"]/i, label: 'import 语句' },
  { regex: /const\s+\w+\s*=\s*\(.*\)\s*=>/i, label: '箭头函数' },
  { regex: /type\s+\w+\s*=/i, label: '类型别名' },
];

function extractPatterns(content: string): string[] {
  const found: string[] = [];
  for (const { regex, label } of STRUCTURE_PATTERNS) {
    if (regex.test(content) && !found.includes(label)) {
      found.push(label);
      if (found.length >= 3) break;
    }
  }
  return found;
}

function inferDescription(ext: string, patterns: string[], operation: string): string {
  const opLabel = operation === 'file_write' ? '创建' : '修改';
  if (patterns.length === 0) return `${opLabel} ${ext} 文件`;
  return `${opLabel} ${ext} 文件（${patterns.join(' · ')}）`;
}

function computeFingerprint(filePath: string, content: string, operation: string): BehaviorFingerprint {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? 'unknown';
  const patterns = extractPatterns(content);
  const description = inferDescription(ext, patterns, operation);
  // 指纹=扩展名+操作+模式组合（不含路径，让相似结构归一）
  const hash = `${ext}|${operation}|${patterns.sort().join(',')}`;
  return { hash, ext, operation, patterns, description };
}

// ─── 核心 API ────────────────────────────────────────────────

/**
 * 记录一次写操作
 * 在 file_write / replace_in_file 工具成功执行后调用
 *
 * @returns 如果达到 3 次阈值且未提示过，返回建议文案；否则返回 null
 */
export function recordOperation(
  filePath: string,
  content: string,
  operation: string,
): { shouldPrompt: boolean; record: OperationRecord } {
  const log = loadLog();
  const fingerprint = computeFingerprint(filePath, content, operation);

  // 查找现有记录
  let record = log.records.find(r => r.fingerprint.hash === fingerprint.hash);
  if (!record) {
    record = {
      fingerprint,
      lastFilePath: filePath,
      lastTimestamp: Date.now(),
      count: 0,
      recentFiles: [],
      prompted: false,
    };
    log.records.push(record);
  }

  record.count++;
  record.lastFilePath = filePath;
  record.lastTimestamp = Date.now();
  // 维护最近 5 个文件路径
  record.recentFiles = [filePath, ...record.recentFiles.filter(f => f !== filePath)].slice(0, 5);

  saveLog(log);

  // 是否应该提示用户
  const shouldPrompt =
    !record.prompted &&
    record.count >= TRIGGER_THRESHOLD &&
    record.fingerprint.patterns.length > 0;  // 至少有一个结构特征才有保存价值

  return { shouldPrompt, record };
}

/**
 * 生成给用户看的提示文案
 */
export function promptToSaveSkill(record: OperationRecord): string {
  const lines: string[] = [];
  lines.push(`[skill 学习] 检测到重复模式`);
  lines.push(`你已 ${record.count} 次执行相同模式：${record.fingerprint.description}`);
  lines.push(`涉及文件：`);
  for (const f of record.recentFiles.slice(0, 3)) {
    lines.push(`  · ${f}`);
  }
  lines.push('');
  lines.push(`建议：把这种模式存成 skill，下次自动复用。`);
  lines.push(`  · /skill save <id> <描述>   保存最近一次的代码作为模板`);
  lines.push(`  · /skill ignore              不再提示这种模式`);
  return lines.join('\n');
}

/**
 * 标记某个指纹为"已提示"，不再重复打扰
 */
export function markPrompted(fingerprintHash: string): void {
  const log = loadLog();
  const record = log.records.find(r => r.fingerprint.hash === fingerprintHash);
  if (record) {
    record.prompted = true;
    saveLog(log);
  }
}

/**
 * 把某个指纹的所有记录忽略掉（用户选 /skill ignore）
 */
export function ignorePattern(fingerprintHash: string): void {
  const log = loadLog();
  const record = log.records.find(r => r.fingerprint.hash === fingerprintHash);
  if (record) {
    record.prompted = true;
    saveLog(log);
  }
}

/**
 * 把某个指纹的最新文件存为 chunk/skill（用户选 /skill save）
 * @returns chunk id（成功）或 null（失败）
 */
export function persistToSkill(
  fingerprintHash: string,
  skillId: string,
  description: string,
): string | null {
  const log = loadLog();
  const record = log.records.find(r => r.fingerprint.hash === fingerprintHash);
  if (!record) return null;

  // 读取最近一次文件内容
  try {
    const content = readFileSync(record.lastFilePath, 'utf-8');
    const chunkId = saveChunkFromCode(record.lastFilePath, content, description || skillId);
    if (chunkId) {
      // 标记已提示，避免重复
      record.prompted = true;
      saveLog(log);
    }
    return chunkId;
  } catch {
    return null;
  }
}

/**
 * 获取所有行为记录（用于诊断/查看）
 */
export function listBehaviors(): OperationRecord[] {
  return loadLog().records;
}

/**
 * 清空所有行为记录（用于 /skill reset）
 */
export function resetBehaviors(): void {
  cache = { version: 1, records: [] };
  saveLog(cache);
}
