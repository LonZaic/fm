// ════════════════════════════════════════════════════════════
// routes/message.ts — 发消息 + 流式响应（SSE）
// ════════════════════════════════════════════════════════════
// POST /api/sessions/:id/message
//   body: { message: string, model?: string, allowAll?: boolean }
//   响应: text/event-stream (SSE)
//
// SSE 事件类型（与 TUI CardStream 视觉保持一致）:
//   event: start         data: { sessionId, messageId }
//   event: text          data: { delta }              AI 流式文本片段
//   event: tool_start    data: { id, name, args }     工具开始
//   event: tool_end      data: { id, name, output }   工具结束
//   event: permission    data: { id, name, args }     请求权限（自动批准 / 阻塞）
//   event: plan          data: { plan }               计划更新
//   event: trace         data: { event, data }        调试追踪
//   event: context       data: { usage, round }       上下文使用情况
//   event: done          data: { message }            完成
//   event: error         data: { error }              错误
//
// 借鉴 opencode 的 message SSE：start → 流式 → tool → done。
// 客户端用 fetch + ReadableStream 解析（不用 EventSource，因为 EventSource 不支持 POST）。
// ════════════════════════════════════════════════════════════
import type { IncomingMessage, ServerResponse } from 'node:http';
import { error, readJsonBody, type RouteMatch, CORS_HEADERS } from '../server.ts';
import { getOrLoadContext } from './session.ts';
import { runAgent } from '../../services/agentService.ts';
import { saveCurrentSession } from '../../services/sessionService.ts';
import type { Message, Plan } from '../../core/types.ts';

/** 构建一条 SSE 事件 */
function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 把内部 Message 序列化（去掉 abortController 等内部字段） */
function messageToJson(m: Message): Record<string, unknown> {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    timestamp: m.timestamp,
    reasoning: (m as any).reasoning,
    toolCalls: (m as any).toolCalls,
    toolResults: (m as any).toolResults,
    usage: (m as any).usage,
  };
}

export async function messageRoute(
  req: IncomingMessage,
  res: ServerResponse,
  match: RouteMatch,
): Promise<void> {
  const { id: sessionId } = match.params;

  // 解析 body
  let body: { message?: string; model?: string; allowAll?: boolean };
  try {
    const raw = await readJsonBody(req);
    body = (raw ?? {}) as { message?: string; model?: string; allowAll?: boolean };
  } catch (e: any) {
    error(res, 400, `请求体解析失败: ${e?.message || e}`);
    return;
  }

  const userMessage = body.message;
  if (!userMessage || typeof userMessage !== 'string' || !userMessage.trim()) {
    error(res, 400, '缺少 message 字段或为空');
    return;
  }

  // 加载会话上下文
  const ctx = await getOrLoadContext(sessionId);

  // 设置 allowAll（如果客户端要求）
  if (body.allowAll === true) {
    ctx.allowAll = true;
  }

  // 准备 SSE 响应
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',  // 禁用 nginx 缓冲
    ...CORS_HEADERS,
  });

  // 心跳定时器 — 防止代理超时关闭连接
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      // 连接已断
    }
  }, 30_000);

  // 发送事件助手
  const send = (event: string, data: unknown) => {
    try {
      res.write(sseEvent(event, data));
    } catch {
      // 连接已断
    }
  };

  // 客户端断开时取消 Agent
  const abortController = new AbortController();
  ctx.abortController = abortController;
  req.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  send('start', { sessionId, messageId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });

  try {
    // 构造 AgentState（与 TUI 共用 agentService.runAgent）
    const state = {
      messages: ctx.messages,
      plan: ctx.plan,
      memoryDoc: ctx.memoryDoc,
    };

    // 权限处理：如果 allowAll → 自动批准；否则自动批准（HTTP 模式默认 allowAll 行为）
    // 注：真正的权限交互需要客户端通过 /api/permission 接口回复，这里简化为自动批准
    //   - allowAll=true 或 ctx.allowAll → 自动批准
    //   - 否则也自动批准（HTTP 模式下不阻塞），但会发出 permission 事件让客户端知情
    const onPermission = async (tc: any): Promise<boolean> => {
      send('permission', { id: tc.id, name: tc.name, args: tc.args, autoApproved: ctx.allowAll });
      // HTTP API 模式默认不阻塞（避免 Agent 永久卡住）
      // 如需权限交互，客户端应先用 POST /api/sessions/:id/config 设 allowAll=false
      // 并监听 permission 事件后调用 /api/permission 回复
      return ctx.allowAll;
    };

    const result = await runAgent(userMessage, state, {
      onStream: (delta, kind) => send('text', { delta, kind }),
      onToolStart: (tc) => send('tool_start', { id: tc.id, name: tc.name, args: tc.args }),
      onToolEnd: (tr) => send('tool_end', {
        id: tr.toolCallId,
        output: tr.output,
        isError: tr.isError === true,
      }),
      onPermission,
      onPlanStep: (plan: Plan) => send('plan', { plan }),
      onTrace: (event, data) => send('trace', { event, data }),
      onContext: (usage, round) => send('context', { usage, round }),
      signal: abortController.signal,
    });

    // 更新会话上下文
    ctx.messages = result.messages;
    ctx.plan = result.plan;
    ctx.memoryDoc = result.memoryDoc;

    // 持久化到 SQLite
    try {
      await saveCurrentSession(sessionId, result.messages, result.plan, result.memoryDoc, undefined, process.cwd());
    } catch (e: any) {
      send('trace', { event: 'save_failed', data: { error: e?.message || String(e) } });
    }

    // 发送最终 assistant 消息
    const lastAssistant = result.messages[result.messages.length - 1];
    send('done', {
      message: lastAssistant ? messageToJson(lastAssistant) : null,
      contextUsage: result.contextUsage,
      messageCount: result.messages.length,
    });
  } catch (e: any) {
    // 区分 abort 和真实错误
    if (abortController.signal.aborted) {
      send('done', { aborted: true, reason: '客户端断开或被中断' });
    } else {
      send('error', { error: e?.message || String(e), stack: e?.stack });
    }
  } finally {
    clearInterval(heartbeat);
    ctx.abortController = null;
    try {
      res.end();
    } catch {
      // 已关闭
    }
  }
}
