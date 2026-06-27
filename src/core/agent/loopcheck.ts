// ============================================================
// LoopCheck 守护模式 — 后台自动监听 + 修复
// ============================================================
// 当用户开启 /loopcheck 后，这个模块启动一个后台定时器，
// 每隔一段时间派一个独立的"守护 Agent"去检查项目:
//   1. 跑构建 (build)
//   2. 跑测试 (test)
//   3. 跑 lint
//   4. 检查运行日志 / 错误
//   5. 发现任何问题 → 立即修复
//   6. 没问题 → 简短报告 OK
//
// 检查结果通过事件总线实时推送给前端（SSE 长连接）。
// /closeloopcheck 停止守护。
//
// 事件类型:
//   loopcheck_start    — 一次检查开始
//   loopcheck_tick     — 检查过程中的文本输出
//   loopcheck_done     — 一次检查完成 (带 summary)
//   loopcheck_error    — 检查出错
//   loopcheck_stopped  — 守护已停止
// ============================================================

import { runMainAgent } from './main.js'
import { getSessionContext } from '../session-context.js'
import { isAgentActive, onActiveChange } from '../../services/agentActivity.js'
import type { MemoryDocument, Plan, Message } from '../types.js'

/** 检查间隔（毫秒）— 默认 90 秒 */
const CHECK_INTERVAL = 90_000

/** 单次检查最大轮数 */
const MAX_ROUNDS = 30

// ─── 事件总线 ──────────────────────────────────────────────
// 每个 sessionId 对应一组订阅者回调。
// SSE 端点 /api/loopcheck/stream 会订阅这个总线，
// 把事件实时转发给前端。

type EventFn = (event: string, data: any) => void
const subscribers = new Map<string, Set<EventFn>>()

/** 订阅某个 session 的 loopcheck 事件 */
export function subscribeLoopCheck(sessionId: string, fn: EventFn): void {
  if (!subscribers.has(sessionId)) subscribers.set(sessionId, new Set())
  subscribers.get(sessionId)!.add(fn)
}

/** 取消订阅 */
export function unsubscribeLoopCheck(sessionId: string, fn: EventFn): void {
  subscribers.get(sessionId)?.delete(fn)
}

/** 向某个 session 的所有订阅者广播事件 */
function emit(sessionId: string, event: string, data: any): void {
  const subs = subscribers.get(sessionId)
  if (!subs) return
  for (const fn of subs) {
    try { fn(event, data) } catch { /* 单个订阅者出错不影响其他 */ }
  }
}

// ─── 守护提示词 ────────────────────────────────────────────
// 这是给守护 Agent 的系统级指令。
// 关键: 让它聚焦"检查 + 修复"，不要重新开发功能。

const GUARDIAN_PROMPT = `你是 LoopCheck 守护 Agent。你的职责是持续监控当前项目，发现并修复问题。

工作流程（严格按顺序）:
0. 【先读服务器】用 bash 或 file_read 先看看服务器里有什么：
   - 读 .forgemeteor/ 目录下的日志、运行记录、错误堆栈
   - 读项目根目录的 README.md / CHANGELOG.md 了解项目背景
   - 读最近的 git log（git log --oneline -10）看最近改了什么
   - 如果有 server/ 目录或类似的服务端代码，扫一眼路由和配置
   - 这一步很重要：服务器里藏着运行时错误和真实状态，不读就瞎修等于盲人摸象
1. 用 glob 找到项目的构建配置（package.json / tsconfig.json / Cargo.toml / pyproject.toml 等），判断项目类型
2. 跑构建命令（如 npm run build / tsc / cargo build），捕获错误
3. 跑测试命令（如 npm test / pytest），捕获失败
4. 跑 lint（如 npm run lint / eslint），捕获警告
5. 检查最近的日志文件或 .forgemeteor 目录下的运行记录
6. 如果项目是个运行中的服务（有 server/ 目录或 package.json 里有 start 脚本），
   尝试 curl localhost:端口/健康检查端点，看服务是否正常响应

修复规则:
- 发现编译错误 / 测试失败 / lint 错误 → 立即用 edit_file / write_file 修复
- 修复后重新跑一次验证，确认问题解决
- 同一个问题最多尝试修复 2 次，失败就报告给用户，不要死循环
- 如果服务器日志显示某个端点报错 → 优先修那个端点

输出要求（极简）:
- 没发现问题: 只输出一行 "✓ 检查通过：构建/测试/lint 均正常"
- 发现并修复了问题: 输出 "✗ 发现问题：<简述> → 已修复：<简述>"
- 发现但无法修复: 输出 "⚠ 发现问题：<简述> → 修复失败，需要人工介入"

重要:
- 不要重新开发已有功能，不要做"改进"，只修 bug
- 不要修改未出问题的文件
- 每次检查最多 30 轮工具调用
- 如果上一次检查刚修复过同样的问题，这次跳过
- 服务器里的信息是金矿，先读再说`

// ─── 启动 / 停止 ───────────────────────────────────────────

/**
 * 启动 LoopCheck 守护
 *
 * @param sessionId  会话 ID
 * @param api        LLM 客户端（从 server.ts 传入）
 * @returns 是否成功启动
 */
export function startLoopCheck(sessionId: string, api: any): boolean {
  const ctx = getSessionContext(sessionId)

  // 已在运行 → 不重复启动
  if (ctx.loopCheckActive && ctx.loopCheckTimer) {
    return false
  }

  ctx.loopCheckActive = true
  emit(sessionId, 'loopcheck_status', { active: true })

  // 💰 防烧钱：用户暂停/退出 → 立即停止 loopcheck，绝不继续调 API
  const stopOnPause = (active: boolean) => {
    if (!active) {
      stopLoopCheck(sessionId)
      emit(sessionId, 'loopcheck_stopped', { reason: '用户暂停/退出，停止守护以防烧钱' })
    }
  }
  ctx._stopOnPause = onActiveChange(stopOnPause)

  // 立即先跑一次（让用户马上看到效果），然后定时循环
  // 用 setTimeout(0) 避免阻塞命令响应
  setTimeout(() => runOneCheck(sessionId, api), 500)

  ctx.loopCheckTimer = setInterval(() => {
    runOneCheck(sessionId, api)
  }, CHECK_INTERVAL)

  return true
}

/**
 * 停止 LoopCheck 守护
 */
export function stopLoopCheck(sessionId: string): void {
  const ctx = getSessionContext(sessionId)
  ctx.loopCheckActive = false
  if (ctx.loopCheckTimer) {
    clearInterval(ctx.loopCheckTimer)
    ctx.loopCheckTimer = null
  }
  // 清理暂停监听器
  if (ctx._stopOnPause) {
    ctx._stopOnPause()
    ctx._stopOnPause = null
  }
  emit(sessionId, 'loopcheck_status', { active: false })
  emit(sessionId, 'loopcheck_stopped', {})
}

/** 查询当前状态 */
export function getLoopCheckStatus(sessionId: string): { active: boolean; running: boolean } {
  const ctx = getSessionContext(sessionId)
  return { active: ctx.loopCheckActive, running: ctx.loopCheckRunning }
}

// ─── 单次检查 ──────────────────────────────────────────────

/**
 * 执行一次完整的检查-修复循环
 *
 * 这个函数会调用 runMainAgent，跑守护提示词。
 * Agent 的输出通过事件总线实时推送给前端。
 */
async function runOneCheck(sessionId: string, api: any): Promise<void> {
  const ctx = getSessionContext(sessionId)

  // 防重入：上一次检查还没跑完就跳过
  if (ctx.loopCheckRunning) return
  // 已停止 → 不再执行
  if (!ctx.loopCheckActive) return
  // 💰 防烧钱：用户暂停/退出 → 绝不调用 API
  if (!isAgentActive()) return

  ctx.loopCheckRunning = true
  const checkId = `lc-${Date.now()}`
  const startTime = Date.now()

  emit(sessionId, 'loopcheck_start', {
    id: checkId,
    time: startTime,
  })

  // 累积本次检查的文本输出
  let accumulated = ''

  try {
    // 调用主 Agent，但用一个独立的"守护"上下文
    // 关键: 不传入 ctx.messages，避免污染主对话历史
    // 用一个空的 messages 数组，让守护 Agent 独立工作
    const guardianMessages: Message[] = []

    const result = await runMainAgent(
      api,
      GUARDIAN_PROMPT,
      {
        messages: guardianMessages,
        plan: null,
        memoryDoc: ctx.memoryDoc,  // 共享记忆，让守护 Agent 知道项目背景
      },
      {
        // 守护 Agent 的输出 → 实时推送
        onStream: (text: string, kind?: string) => {
          if (kind === 'text' || !kind) {
            accumulated += text
            emit(sessionId, 'loopcheck_tick', { id: checkId, delta: text })
          }
        },
        // 工具调用 → 推送（前端可显示守护 Agent 在干嘛）
        onToolStart: (tc: any) => {
          emit(sessionId, 'loopcheck_tool', {
            id: checkId,
            toolCallId: tc.id,
            name: tc.name,
            args: tc.args,
            status: 'running',
          })
        },
        onToolEnd: (tr: any) => {
          emit(sessionId, 'loopcheck_tool', {
            id: checkId,
            toolCallId: tr.toolCallId,
            status: 'done',
            isError: tr.isError,
            output: (tr.output || '').slice(0, 200),
          })
        },
        // 守护模式下自动批准所有操作（用户已通过 /loopcheck 授权）
        onPermission: async () => true,
        onContext: (usage: number, round: number) => {
          emit(sessionId, 'loopcheck_context', { id: checkId, usage, round })
        },
      },
    )

    // 更新记忆文档（守护 Agent 可能记录了新发现）
    if (result.memoryDoc) {
      ctx.memoryDoc = result.memoryDoc
    }

    const summary = accumulated.trim() || '（无输出）'
    emit(sessionId, 'loopcheck_done', {
      id: checkId,
      summary,
      duration: Date.now() - startTime,
      rounds: result.messages.length,
      time: Date.now(),
    })
  } catch (e: any) {
    const errMsg = e?.message || String(e)
    emit(sessionId, 'loopcheck_error', {
      id: checkId,
      error: errMsg,
      time: Date.now(),
    })
  } finally {
    ctx.loopCheckRunning = false
  }
}
