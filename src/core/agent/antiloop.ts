// ============================================================
// 反循环检测器 — CC-style Loop Prevention
// ============================================================
// AI 有时候会陷入"死循环":
//   1. 同一个工具+参数反复调用（比如反复读同一个不存在的文件）
//   2. 连续出错但不换方法
//   3. 很久没有实质性进展
//
// 这个模块实时监控 Agent 的行为，检测到循环时:
//   - checkLoop() → 注入提醒消息让 AI 换方法
//   - isStuck()   → 强制退出 while 循环
// ============================================================

// ─── 类型 ──────────────────────────────────────────────────

/** 单次操作的记录 */
interface ActionRecord {
  toolName: string  // 工具名称
  argsKey: string   // 参数的"指纹"（key=value 字符串）
  count: number     // 相同操作执行了多少次
}

export interface LoopDetector {
  /** 记录一次工具调用 */
  recordAction(toolName: string, args: Record<string, unknown>, result: string): void
  /** 记录一次错误 */
  recordError(msg: string): void
  /** 检查是否出现循环（应该提醒 AI 换方法） */
  checkLoop(): { isLoop: boolean; message: string }
  /** 检查是否彻底卡住（应该退出循环或自动重规划） */
  isStuck(): boolean
  /** 是否需要自动重规划（卡住但还没到退出程度） */
  shouldReplan(): boolean
  /** 获取最近的工具序列（给 re-plan 提供上下文） */
  getRecentActions(): string[]
  /** 重置所有计数器 */
  reset(): void
}

/**
 * 创建一个循环检测器实例
 *
 * 每个 Agent 实例有一个自己的检测器。
 * 上下文压缩后需要 reset() 重置计数器。
 */
export function createLoopDetector(): LoopDetector {
  // ── 内部状态 ────────────────────────────────────────
  const actionLog: ActionRecord[] = []  // 工具调用日志
  let consecutiveErrors = 0             // 连续错误计数
  let roundsWithoutProgress = 0         // 无进展轮数
  let lastOutputLen = 0                 // 上次输出长度（比较用）
  const sequenceLog: string[] = []      // 工具调用序列（用于检测 ABAB/ABCABC 模式）

  /**
   * 这些工具的执行 = 进展（AI 在做事）:
   *   read_file / glob / search — 读取信息
   *   spawn_agent — 派子Agent探索
   *   bash — 执行命令（可能报错但至少尝试了）
   *
   * 调用了这些工具且返回有内容 → 重置无进展计数器
   */
  const READ_TOOLS = [
    'read_file', 'glob', 'search', 'grep',
    'spawn_agent', 'list_files', 'bash', 'run_command', 'execute_command',
  ]

  /** 生成参数的"指纹"字符串 */
  function makeArgsKey(args: Record<string, unknown>): string {
    return Object.entries(args)
      .sort(([a], [b]) => a.localeCompare(b))  // 按参数名排序（保证相同参数生成相同key）
      .map(([k, v]) => `${k}=${JSON.stringify(v).slice(0, 80)}`)  // 截断长值
      .join('|')  // 用 | 连接
  }

  // ── recordAction — 每次工具执行后调用 ────────────────
  function recordAction(toolName: string, args: Record<string, unknown>, result: string) {
    const key = `${toolName}:${makeArgsKey(args)}`

    // 查找是否已有相同 toolName + 相同参数指纹的记录
    // 注意 argsKey 存的是完整 key（含 toolName 前缀），比较也要用 key
    const existing = actionLog.find(a => a.argsKey === key)
    if (existing) {
      existing.count++  // 同样操作又做了一次
    } else {
      actionLog.push({ toolName, argsKey: key, count: 1 })
    }

    // ── 判断是否有进展 ──
    // 读文件/搜索 → 一定有进展
    if (READ_TOOLS.includes(toolName) && result && result.length > 20) {
      roundsWithoutProgress = 0
      consecutiveErrors = 0
    }
    // 文件截断也算进展（模型会继续请求后续内容）
    else if (toolName === 'read_file' && result && result.length > 0) {
      roundsWithoutProgress = 0
    }
    // 有较长输出 → 大概率有进展
    else if (result && result.length > 50) {
      roundsWithoutProgress = 0
      consecutiveErrors = 0
    }
    // 出错 → 但读文件错误不算（可能是路径问题、截断等）
    else if (result.includes('Error') || result.includes('error') || result.includes('错误')) {
      if (!READ_TOOLS.includes(toolName)) {
        consecutiveErrors++       // 非读文件的错误才算
      }
      roundsWithoutProgress++
    }
    // 其他情况 → 无进展
    else {
      roundsWithoutProgress++
    }

    lastOutputLen = result.length

    // 记录工具序列
    sequenceLog.push(toolName)
    if (sequenceLog.length > 16) sequenceLog.shift()

    // 清理旧记录（保留最近20条，避免内存无限增长）
    if (actionLog.length > 20) actionLog.shift()
  }

  // ── recordError — 记录一次错误 ──────────────────────
  function recordError(_msg: string) {
    consecutiveErrors++
    roundsWithoutProgress++
  }

  // ── checkLoop — 检测到循环？────────────────────────
  function checkLoop(): { isLoop: boolean; message: string } {
    // 规则1: 同一个工具+参数连续调用 >= 3次
    for (const a of actionLog) {
      if (a.count >= 3) {
        const msg = `检测到循环: ${a.toolName} 被连续调用 ${a.count} 次（相同参数）。

建议：
1. 检查参数是否正确 — 也许只是路径/参数拼写错了
2. 换一个工具 — 用 glob 确认路径、用 search 替代 read_file
3. 如果确实需要重试 → 修改参数（换路径、换 pattern）后再试
4. 如果还是不行 → 停止这个方向，报告当前发现，让用户决策`
        return { isLoop: true, message: msg }
      }
    }

    // 规则2: 连续 >= 5 次工具执行错误
    if (consecutiveErrors >= 5) {
      return {
        isLoop: true,
        message: `连续 ${consecutiveErrors} 次工具执行错误。

请立即停止当前方向，分析根因：
1. 看最近的错误信息 → 提取共同模式（权限？路径？语法？）
2. 换个完全不同的方案，不要修修补补同一个方法
3. 如果怀疑是环境问题 → 用 file_read 检查配置文件
4. 如果无法解决 → 诚实报告，让用户介入`,
      }
    }

    // 规则3: 工具序列模式循环（ABAB / ABCABC / ABA）
    const seq = sequenceLog
    if (seq.length >= 6) {
      // 检测 ABAB / ABCABC: 取最后 minPattern*2 步，比较前后两段
      for (const patternLen of [2, 3, 4]) {
        if (seq.length < patternLen * 2) continue
        const recent = seq.slice(-patternLen * 2)
        const first = recent.slice(0, patternLen).join(' → ')
        const second = recent.slice(patternLen).join(' → ')
        if (first === second) {
          return {
            isLoop: true,
            message: `检测到 ${patternLen}-步序列循环: ${first} 重复出现。

你在来回折腾同样的工具序列，没有实质进展。
1. 先停下来，用文字总结：目前到底卡在哪里？目标是什么？
2. 换一条完全不同的思路 — 不要优化当前的方案，而是换方案本身
3. 如果不知道换什么 → 用 spawn_agent 从不同角度重新审视问题
4. 如果确实无路可走 → 诚实报告当前进展，让用户给方向`,
          }
        }
      }
    }

    return { isLoop: false, message: '' }
  }

  // ── isStuck — 彻底卡住？────────────────────────────
  // 比 checkLoop 更宽松: 12轮无进展 或 12次连续错误 才算卡住
  // Windows PowerShell 语法差异会导致多次试错，不应过快判定
  function isStuck(): boolean {
    return roundsWithoutProgress >= 12 || consecutiveErrors >= 12
  }

  // ── shouldReplan — 是否应该自动重规划？──────────
  // 卡住了但还没到退出程度（8-11 轮无进展）→ 触发自动重规划
  // 让 AI 重新分析当前情况，生成新计划继续推进
  function shouldReplan(): boolean {
    return (roundsWithoutProgress >= 8 && roundsWithoutProgress < 12)
        || (consecutiveErrors >= 6 && consecutiveErrors < 12)
  }

  // ── getRecentActions — 获取最近的操作 ─────────────
  function getRecentActions(): string[] {
    return sequenceLog.slice(-8)
  }

  // ── reset — 重置所有计数器 ──────────────────────────
  function reset() {
    actionLog.length = 0
    consecutiveErrors = 0
    roundsWithoutProgress = 0
    lastOutputLen = 0
    sequenceLog.length = 0
  }

  return { recordAction, recordError, checkLoop, isStuck, shouldReplan, getRecentActions, reset }
}
