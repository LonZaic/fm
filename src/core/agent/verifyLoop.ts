// ════════════════════════════════════════════════════════════
// agent/verifyLoop.ts — 上下文感知自动验证回路（C）
// 检测到写操作后，自动跑 build/test，失败则进修复循环
// 终止策略（用户明确要求"不限次数"）：
//   1. 用户中断（signal.aborted）→ 立即停
//   2. 验证通过 → 立即停（成功）
//   3. 同一错误指纹连续重复 2 次 → 停（AI 卡住了，换方法也没用）
//   4. 软上限 30 轮 → 停（防意外死循环，正常情况到不了）
// 修复 prompt 包含上一轮错误指纹，让 AI 知道"上一招没用，换思路"
// ════════════════════════════════════════════════════════════
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolCall, ToolResult } from '../types.js'
import { makeSnapshot, rewindToSnapshot } from './file-history.js'

// 软上限：30 轮。99% 项目 5 轮内能修好，留足余量。
// 真正的终止条件是"同一错误重复"——而不是"修了几次"。
const SOFT_MAX_ROUNDS = 30
// 同一错误指纹连续重复 N 次 → AI 在死循环，停。
const REPEAT_LIMIT = 2
// 修复失败回退阈值：连续 REPEAT_LIMIT 次同一错误 → 回退到修复前快照
// 这是自修复闭环的安全网：AI 越改越坏时，撤销所有修改回到已知好状态

/** 计算错误指纹：取首行 + 末尾关键行，归一化空白和路径，让相似错误归到一起 */
export function errorFingerprint(output: string): string {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return ''
  // 错误关键词所在行最有代表性
  const keyLine = lines.find((l) => /^(error|错误|panic|traceback|exception|fail|cannot|undefined|ts\d+:|error ts)/i.test(l))
    ?? lines[lines.length - 1]!
  // 归一化：去掉具体行号/列号/绝对路径，只保留错误类型
  return keyLine
    .replace(/[A-Za-z]:[\\/][^\s:]+/g, '<path>')   // Windows 绝对路径
    .replace(/\/[^\s:]+/g, '<path>')                 // Unix 绝对路径
    .replace(/:\d+:\d+/g, ':L:C')                    // 行:列
    .replace(/line \d+/gi, 'line N')                 // line 123 → line N
    .replace(/\s+/g, ' ')
    .slice(0, 200)
    .toLowerCase()
}

interface VerifyLoopParams {
  api: any
  chatMessages: { role: string; content: string }[]
  allToolCalls: ToolCall[]
  allToolResults: ToolResult[]
  onStream?: (text: string, kind?: string) => void
  onToolStart?: (tc: ToolCall) => void
  onToolEnd?: (tr: ToolResult) => void
  onTrace?: (event: string, data: any) => void
  signal?: AbortSignal
}

/**
 * 检测项目类型并返回验证命令
 */
export function detectVerifyCommand(cwd: string): { cmd: string; label: string } | null {
  // package.json → npm/TypeScript 项目
  if (existsSync(join(cwd, 'package.json'))) {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
    if (pkg.scripts?.test && pkg.scripts.test !== 'echo "Error: no test specified" && exit 1') {
      return { cmd: 'npm test', label: '测试' }
    }
    if (pkg.scripts?.build) {
      return { cmd: 'npm run build', label: '构建' }
    }
    // TypeScript 项目无脚本 → 直接 tsc --noEmit
    if (existsSync(join(cwd, 'tsconfig.json'))) {
      return { cmd: 'npx tsc --noEmit', label: '类型检查' }
    }
    // 没有 test 也没有 build 脚本，也没 tsconfig → 不验证
    // （原版 fallback npm test 会在缺 test 脚本时报 "Missing script: test"，
    //  AI 修不好就死循环；用户报告的"AI 卡住"就是这导致的）
    return null
  }
  // Cargo.toml → Rust
  if (existsSync(join(cwd, 'Cargo.toml'))) {
    return { cmd: 'cargo check', label: '编译检查' }
  }
  // go.mod → Go
  if (existsSync(join(cwd, 'go.mod'))) {
    return { cmd: 'go build ./...', label: '编译' }
  }
  // pyproject.toml / requirements.txt → Python
  if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'requirements.txt'))) {
    return { cmd: 'python -m py_compile .', label: '语法检查' }
  }
  return null
}

/**
 * 执行验证命令，返回是否通过 + 输出
 */
function runVerify(cmd: string, cwd: string): { ok: boolean; output: string } {
  try {
    const output = execSync(cmd, {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 1024 * 1024,
    })
    return { ok: true, output: output.slice(-2000) }
  } catch (e: any) {
    const stderr = e.stderr || e.stdout || ''
    return { ok: false, output: stderr.toString().slice(-2000) }
  }
}

/**
 * 自动验证回路主函数
 * 1. 检测项目类型 → 跑验证命令
 * 2. 失败 → 把错误塞回对话，让 AI 修
 * 3. 修完再跑，直到通过 / 用户中断 / 同一错误重复 / 软上限
 *
 * 不再硬性 3 轮——AI 没修好就继续修，
 * 但同一错误指纹连续 2 次说明 AI 卡住了，停。
 */
export async function runVerifyLoop(params: VerifyLoopParams): Promise<void> {
  const { api, chatMessages, onStream, onTrace, signal } = params
  const cwd = process.cwd()

  const verifyCmd = detectVerifyCommand(cwd)
  if (!verifyCmd) {
    onTrace?.('verify_skip_no_cmd', { cwd })
    return
  }

  // 验证回路是 AI 内部协作行为，不打到主输出流（onStream 'system'），
  // 避免污染用户视图。所有事件走 onTrace，需要时由前端 trace 视图展示。
  onTrace?.('verify_start', { cmd: verifyCmd.cmd, label: verifyCmd.label })

  // ─── 自修复安全网：记录修复开始前的快照，失败时回退 ───
  // 在 AI 开始改代码前留一个 checkpoint，万一越改越坏能撤回到原状
  const preFixSnapshotId = `verify-prefix-${Date.now()}`
  await makeSnapshot(preFixSnapshotId)

  // 错误指纹追踪：连续重复计数
  let lastFingerprint = ''
  let repeatCount = 0
  // 历史指纹集合（防 AI 把同一错修出花来又绕回来）
  const seenFingerprints = new Map<string, number>()

  for (let round = 1; round <= SOFT_MAX_ROUNDS; round++) {
    if (signal?.aborted) {
      onTrace?.('verify_aborted', { round })
      return
    }

    onTrace?.('verify_round', { round, cmd: verifyCmd.cmd })
    const result = runVerify(verifyCmd.cmd, cwd)

    if (result.ok) {
      onStream?.(`✓ ${verifyCmd.label}通过（第 ${round} 轮）\n`, 'assistant')
      onTrace?.('verify_pass', { round })
      return
    }

    // 计算错误指纹，检测重复
    const fp = errorFingerprint(result.output)
    if (fp === lastFingerprint) {
      repeatCount++
    } else {
      repeatCount = 1
      lastFingerprint = fp
    }
    seenFingerprints.set(fp, (seenFingerprints.get(fp) ?? 0) + 1)

    // 同一错误连续重复 → AI 卡住了，回退到修复前快照再停
    // 这种异常状态用户必须知道（红色错误提示）
    if (repeatCount >= REPEAT_LIMIT) {
      onStream?.(
        `✗ ${verifyCmd.label}连续 ${repeatCount} 次未通过，已停止自动修复。\n`,
        'error',
      )
      // 自修复回退：撤销所有修复尝试，回到修复前状态
      try {
        const restored = await rewindToSnapshot(preFixSnapshotId)
        if (restored.length > 0) {
          onStream?.(
            `↩ 已回退 ${restored.length} 个文件到修复前状态（安全网生效）。\n`,
            'error',
          )
          onTrace?.('verify_rewind', { round, restoredFiles: restored.length })
        }
      } catch (e: any) {
        onTrace?.('verify_rewind_failed', { error: e?.message })
      }
      onStream?.(`最后错误：\n${result.output.slice(0, 500)}\n`, 'error')
      onTrace?.('verify_repeat_dead', { round, fingerprint: fp, repeatCount })
      return
    }

    // 软上限提醒（不是硬停，是提示）
    if (round >= SOFT_MAX_ROUNDS) {
      onStream?.(
        `✗ ${verifyCmd.label}已达 ${SOFT_MAX_ROUNDS} 轮软上限，停止自动修复。\n` +
        `最后错误：\n${result.output.slice(0, 500)}\n`,
        'error',
      )
      onTrace?.('verify_soft_cap', { rounds: SOFT_MAX_ROUNDS })
      return
    }

    // 普通失败重试是内部行为，走 trace，不污染用户视图
    onTrace?.('verify_fail', { round, outputLen: result.output.length, fingerprint: fp, seenCount: seenFingerprints.get(fp) })

    // 修复 prompt：告诉 AI 上一招没奏效，换思路
    const seenHint = seenFingerprints.get(fp)! >= 2
      ? `\n\n⚠️ 这个错误已经出现 ${seenFingerprints.get(fp)} 次了，你之前的修法没奏效。**换思路**：\n- 如果是类型错误：检查 import 的类型定义源头，不要只改报错行\n- 如果是 import 错误：确认模块路径、export 名字、大小写\n- 如果是测试失败：先 read_file 看测试期望，再看实际输出，对比差异\n- 如果是编译错误：read_file 报错文件附近上下文，理解结构再改\n- 别再用同样的 patch 重试——同样输入只会同样输出`
      : ''

    chatMessages.push({
      role: 'user',
      content: `[自动验证回路] ${verifyCmd.label}失败（第 ${round} 轮）

错误输出：
\`\`\`
${result.output}
\`\`\`

请立即修复上述错误。直接调 file_write/replace_in_file 修改代码，不要解释。修完不用再调验证命令，系统会自动重跑。${seenHint}`,
    })

    // 让 AI 修复（单轮，不带工具循环——避免无限递归）
    try {
      const resp = await api.chat({
        messages: chatMessages.map(m => ({ role: m.role as any, content: m.content })),
        tools: [],
      })
      if (resp.text) {
        chatMessages.push({ role: 'assistant', content: resp.text })
        onStream?.(resp.text, 'assistant')
      }
      // 执行 AI 调的工具（如果有）
      if (resp.toolCalls?.length > 0) {
        for (const tc of resp.toolCalls) {
          if (signal?.aborted) break
          const tool = await import('../tools/index.js').then(m => m.getTool(tc.name))
          if (!tool) continue
          params.onToolStart?.({ id: tc.id, name: tc.name, args: tc.input })
          let out: string, isErr = false
          try {
            out = await tool.handler(tc.input)
          } catch (e: any) {
            out = e.message || String(e)
            isErr = true
          }
          const tr: ToolResult = {
            toolCallId: tc.id,
            output: isErr ? `错误: ${out}` : out,
            isError: isErr,
          }
          params.allToolResults.push(tr)
          params.allToolCalls.push({ id: tc.id, name: tc.name, args: tc.input })
          chatMessages.push({ role: 'user', content: out })
          params.onToolEnd?.(tr)
        }
      }
    } catch (e: any) {
      onTrace?.('verify_fix_error', { round, error: e?.message })
      // 修复调用出错是内部行为，走 trace，不污染用户视图
      // 不 break——网络/限流错误不应终止验证回路，下一轮继续
    }
  }
}
