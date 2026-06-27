// ════════════════════════════════════════════════════════════
// state/cards.ts — Card 数据模型（所有卡片类型的联合类型）
// ════════════════════════════════════════════════════════════

export type CardKind =
  | 'user'
  | 'controller'
  | 'streaming'
  | 'reasoning'
  | 'tool'
  | 'diff'
  | 'usage'
  | 'error'
  | 'system'
  | 'ad'
  | 'memory'
  | 'plan'
  | 'sessions'
  | 'help'
  | 'btw'
  | 'permission'
  | 'back'
  | 'dude'
  | 'chunk-summary';

export interface BaseCard {
  id: string;
  kind: CardKind;
  done?: boolean;
  aborted?: boolean;
}

export interface UserCard extends BaseCard {
  kind: 'user';
  text: string;
}

export interface ControllerCard extends BaseCard {
  kind: 'controller';
  text: string;
}

export interface StreamingCard extends BaseCard {
  kind: 'streaming';
  text: string;
  done: boolean;
  aborted?: boolean;
  model?: string;
  tokenRate?: number; // tokens/s
}

export interface ReasoningCard extends BaseCard {
  kind: 'reasoning';
  text: string;
  streaming: boolean;
  collapsed: boolean;
  aborted?: boolean;
}

export interface ToolCard extends BaseCard {
  kind: 'tool';
  toolName: string;
  args: Record<string, unknown>;
  result?: string;
  isError?: boolean;
  done: boolean;
  aborted?: boolean;
}

export interface DiffCard extends BaseCard {
  kind: 'diff';
  filePath: string;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  done: boolean;
}

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface DiffLine {
  type: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface UsageCard extends BaseCard {
  kind: 'usage';
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  costUsd?: number;
}

export interface ErrorCard extends BaseCard {
  kind: 'error';
  message: string;
}

export interface SystemCard extends BaseCard {
  kind: 'system';
  text: string;
  /**
   * 系统消息级别，决定配色：
   *   - 'info'（默认）: 中性灰 FG.sub
   *   - 'warn': 黄色 TONE.warn（用于余额不足、警告）
   *   - 'error': 红色 TONE.err（用于错误、卡住）
   */
  level?: 'info' | 'warn' | 'error';
}

// ─── TIP 提示卡片（用户空闲时推荐命令）───
// 不显示成 SYSTEM，专门显示成 TIP（淡蓝色块），与系统消息区分
export interface AdCard extends BaseCard {
  kind: 'ad';
  text: string;
  command?: string;  // 推荐的命令名（如 /chunk）
}

// ─── 记忆文档卡片 ───
export interface MemoryCard extends BaseCard {
  kind: 'memory';
  projectGoal?: string;
  techStack?: string;
  preferences?: string;
  importantContext?: string;
  conventions: string[];
  userWarnings: string[];
  pastMistakes: string[];
  updatedAt?: number;
}

// ─── 计划卡片 ───
export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
  detail?: string;
}
export interface PlanCard extends BaseCard {
  kind: 'plan';
  title: string;
  steps: PlanStep[];
}

// ─── 会话列表卡片 ───
export interface SessionInfo {
  id: string;
  name: string;
  updatedAt: number;
  createdAt?: number;        // 创建时间（用于列表底部小字显示 年/月/日 时分）
  projectPaths?: string[];   // 涉及的项目路径（最多3个，显示在名称前）
  isCurrent?: boolean;
}
export interface SessionsCard extends BaseCard {
  kind: 'sessions';
  sessions: SessionInfo[];
}

// ─── 帮助卡片 ───
export interface HelpEntry {
  name: string;
  desc: string;
  aliases?: string[];
}
export interface HelpCard extends BaseCard {
  kind: 'help';
  entries: HelpEntry[];
}

// ─── BTW 卡片（子 agent 查资料结果）───
export interface BtwCard extends BaseCard {
  kind: 'btw';
  query: string;
  answer: string;
  streaming: boolean;
  collapsed: boolean;
}

export interface PermissionCard extends BaseCard {
  kind: 'permission';
  toolName: string;
  summary: string;       // 简短描述（如 "写入 src/app.tsx"）
  status: 'pending' | 'allowed' | 'denied' | 'always';
}

// ─── /back 回退选择卡片 ───
export interface BackSnapshot {
  messageId: string;     // 快照 ID（用于 rewindToSnapshot）
  summary: string;       // AI/工具摘要：这一版改了什么
  timestamp: number;     // 拍快照时间
  fileCount: number;     // 涉及文件数
}
export interface BackCard extends BaseCard {
  kind: 'back';
  snapshots: BackSnapshot[];   // 最近3版快照（1=最新, 3=最旧）
  selected: number;            // 当前选中索引
  status: 'pending' | 'restoring' | 'done' | 'cancelled';
  resultMessage?: string;      // 回退结果（done 时显示）
}

// ─── /dude 并行子 agent 卡片 ───
export interface DudeBuddy {
  name: string;
  task: string;
  status: 'working' | 'done' | 'error' | 'idle';
  result?: string;
}
export interface DudeCard extends BaseCard {
  kind: 'dude';
  buddies: DudeBuddy[];
  status: 'active' | 'ended';
  createdAt: number;
}

// ─── 每轮总结卡片（Chunks 模式，墨绿色主题）───
// 每轮 AI 完成后自动生成，列出本轮可复用的功能/逻辑/样式
// 编号 1-1, 1-2... 提示用户 /chunk 1-1 入库
export interface ChunkSummaryCard extends BaseCard {
  kind: 'chunk-summary';
  round: number;
  items: Array<{
    id: string;        // 1-1
    name: string;
    description: string;
    category: string;  // style/logic/perf/arch/tool/other
    saved: boolean;
  }>;
}

export type Card =
  | UserCard
  | ControllerCard
  | StreamingCard
  | ReasoningCard
  | ToolCard
  | DiffCard
  | UsageCard
  | ErrorCard
  | SystemCard
  | AdCard
  | MemoryCard
  | PlanCard
  | SessionsCard
  | HelpCard
  | BtwCard
  | PermissionCard
  | BackCard
  | DudeCard
  | ChunkSummaryCard;

let _seq = 0;
export function nextCardId(): string {
  _seq += 1;
  return `c-${Date.now().toString(36)}-${_seq}`;
}
