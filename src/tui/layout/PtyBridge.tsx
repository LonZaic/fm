// ============================================================
// tui/layout/PtyBridge.tsx — PTY ↔ TUI 桥接组件
// ============================================================
// 职责:
//   1. 轮询 ptyManager.active — 检测是否有活跃 PTY
//   2. 活跃 PTY 存在时:
//      a. 订阅 onPtyData → 实时更新输出显示
//      b. 注册 useInput → 转发键盘输入到 PTY
//      c. 显示 PTY 输出面板（带边框、标题栏）
//   3. PTY 退出后: 清理状态、隐藏面板
//   4. Ctrl+C 在 PTY 模式下 → 终止 PTY（不暂停 AI）
//
// 键盘输入转换（Ink key → 终端转义序列）:
//   Enter       → \r
//   Backspace   → \x7f
//   Tab         → \t
//   Escape      → \x1b
//   Up/Down/L/R → \x1b[A/B/D/C
//   Ctrl+C      → kill PTY
//   Ctrl+D      → \x04 (EOF)
//   其他字符    → 原样转发
// ============================================================
import React, { useEffect, useState, useRef, useCallback } from 'react'
import { Box, Text, useInput, useStdout } from 'ink'
import { ptyManager, onPtyData, onPtyExit, writeToActivePty, killActivePty } from '../../core/pty/index.js'

const MAX_DISPLAY_LINES = 200 // 显示面板最多保留行数（防 OOM）
const MAX_DISPLAY_CHARS = 20000 // 显示面板最多保留字符数
const POLL_INTERVAL = 200 // 轮询活跃 PTY 的间隔（毫秒）

export function PtyBridge() {
  const [activePtyId, setActivePtyId] = useState<string | null>(null)
  const [output, setOutput] = useState<string>('')
  const [exitCode, setExitCode] = useState<number | null>(null)
  const { stdout } = useStdout()
  const outputRef = useRef<string>('')

  // ── 轮询活跃 PTY ──
  // ptyManager.active 在 core 层设置，TUI 通过轮询检测
  useEffect(() => {
    let prevId: string | null = null
    const poll = setInterval(() => {
      const active = ptyManager.active
      const curId = active?.id ?? null

      if (curId !== prevId) {
        // 活跃 PTY 变化
        if (curId) {
          // 新 PTY 激活
          setActivePtyId(curId)
          setExitCode(null)
          // 加载已有 buffer（可能已有输出）
          const buf = active!.buffer
          outputRef.current = buf
          setOutput(buf)
        } else if (prevId) {
          // PTY 被清除（退出后 5s 清理）
          // 保持显示 3 秒后隐藏
          setTimeout(() => {
            setActivePtyId(null)
            setOutput('')
            outputRef.current = ''
          }, 3000)
        }
        prevId = curId
      }
    }, POLL_INTERVAL)

    return () => clearInterval(poll)
  }, [])

  // ── 订阅 PTY 数据事件（实时输出）──
  useEffect(() => {
    if (!activePtyId) return

    const unsub = onPtyData((e) => {
      if (e.ptyId !== activePtyId) return
      outputRef.current += e.data
      // 截断（保留尾部）
      if (outputRef.current.length > MAX_DISPLAY_CHARS) {
        outputRef.current = outputRef.current.slice(outputRef.current.length - MAX_DISPLAY_CHARS)
      }
      setOutput(outputRef.current)
    })

    return unsub
  }, [activePtyId])

  // ── 订阅 PTY 退出事件 ──
  useEffect(() => {
    if (!activePtyId) return

    const unsub = onPtyExit((e) => {
      if (e.ptyId !== activePtyId) return
      setExitCode(e.exitCode)
      outputRef.current = e.output
      setOutput(e.output)
    })

    return unsub
  }, [activePtyId])

  // ── 键盘输入转发 ──
  useInput(useCallback((input: string, key: any) => {
    if (!activePtyId || exitCode !== null) return

    // Ctrl+C → 终止 PTY
    if (key.ctrl && input === 'c') {
      killActivePty()
      return
    }

    // 构建要发送的转义序列
    let seq = ''

    if (key.return) {
      seq = '\r'
    } else if (key.backspace || key.delete) {
      seq = '\x7f'
    } else if (key.tab) {
      seq = '\t'
    } else if (key.escape) {
      seq = '\x1b'
    } else if (key.upArrow) {
      seq = '\x1b[A'
    } else if (key.downArrow) {
      seq = '\x1b[B'
    } else if (key.rightArrow) {
      seq = '\x1b[C'
    } else if (key.leftArrow) {
      seq = '\x1b[D'
    } else if (key.ctrl && input === 'd') {
      seq = '\x04' // EOF
    } else if (key.ctrl && input === 'z') {
      seq = '\x1a' // SIGTSTP
    } else if (key.ctrl && input === 'a') {
      seq = '\x01' // 行首
    } else if (key.ctrl && input === 'e') {
      seq = '\x05' // 行尾
    } else if (key.ctrl && input === 'k') {
      seq = '\x0b' // 删到行尾
    } else if (key.ctrl && input === 'u') {
      seq = '\x15' // 删到行首
    } else if (key.ctrl && input === 'l') {
      seq = '\x0c' // 清屏
    } else if (key.ctrl && input === 'w') {
      seq = '\x17' // 删一个词
    } else if (key.pageUp) {
      seq = '\x1b[5~'
    } else if (key.pageDown) {
      seq = '\x1b[6~'
    } else if (key.home) {
      seq = '\x1b[H'
    } else if (key.end) {
      seq = '\x1b[F'
    } else if (input && !key.ctrl && !key.meta) {
      // 普通字符直接转发
      seq = input
    } else if (key.ctrl && input && input !== 'c') {
      // 其他 Ctrl+X → Ctrl 代码
      const code = input.toUpperCase().charCodeAt(0) - 64
      if (code >= 0 && code < 32) seq = String.fromCharCode(code)
    }

    if (seq) {
      writeToActivePty(seq)
    }
  }, [activePtyId, exitCode]))

  // 没有活跃 PTY 且没有退出码 → 不渲染
  if (!activePtyId && exitCode === null) return null

  // 准备显示内容（取最后 N 行）
  const lines = output.split('\n')
  const displayLines = lines.slice(-MAX_DISPLAY_LINES)
  const displayText = displayLines.join('\n')

  // 标题栏
  const title = exitCode !== null
    ? ` PTY 已退出 (code: ${exitCode}) `
    : ` PTY 交互中 · Ctrl+C 终止 · 键盘输入已转发 `

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={exitCode !== null ? 'gray' : 'cyan'}
      marginX={1}
      marginY={0}
      paddingX={1}
    >
      <Box justifyContent="center">
        <Text color={exitCode !== null ? 'gray' : 'cyan'} bold>
          {title}
        </Text>
      </Box>
      <Box flexDirection="column">
        <Text color="white">{displayText || '(等待输出...)'}</Text>
      </Box>
      {exitCode === null && (
        <Box justifyContent="flex-end">
          <Text color="gray" dimColor>↑↓←→ / Enter / Backspace / Ctrl+C / Ctrl+D</Text>
        </Box>
      )}
    </Box>
  )
}
