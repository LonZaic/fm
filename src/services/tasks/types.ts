// ════════════════════════════════════════════════════════════
// services/tasks/types.ts — 任务系统类型定义
// ════════════════════════════════════════════════════════════
// 借鉴 Claude Code Task：每个子 agent 任务有独立上下文、成本、状态
// ════════════════════════════════════════════════════════════

export type TaskStatus =
  | 'pending'      // 待启动
  | 'running'      // 运行中
  | 'completed'    // 已完成
  | 'failed'       // 失败
  | 'cancelled';   // 已取消

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';

export interface Task {
  /** 唯一 ID（t-{时间戳base36}） */
  id: string;
  /** 任务标题（一句话） */
  title: string;
  /** 任务描述（详细 prompt） */
  description: string;
  /** 状态 */
  status: TaskStatus;
  /** 优先级 */
  priority: TaskPriority;
  /** 父任务 ID（顶层任务为 null） */
  parentId: string | null;
  /** 子任务 ID 列表 */
  childIds: string[];
  /** 创建时间 */
  createdAt: number;
  /** 更新时间 */
  updatedAt: number;
  /** 开始时间 */
  startedAt: number | null;
  /** 完成时间 */
  completedAt: number | null;
  /** 工作目录（子 agent 在此目录执行） */
  workdir: string;
  /** 独立上下文：子 agent 的消息历史（不污染主 agent） */
  context: TaskMessage[];
  /** 子 agent 独立成本（元） */
  cost: number;
  /** 子 agent 用过的工具次数 */
  toolCalls: number;
  /** 输出（完成时填） */
  output: string | null;
  /** 错误信息（失败时填） */
  error: string | null;
  /** 标签（用于过滤/分组） */
  tags: string[];
}

export interface TaskMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}

/** 任务进度信息（用于 UI 展示） */
export interface TaskProgress {
  taskId: string;
  title: string;
  status: TaskStatus;
  cost: number;
  toolCalls: number;
  messageCount: number;
  duration: number;  // ms
}
