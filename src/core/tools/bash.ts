// ============================================================
// Bash 工具 — 执行终端命令（异步版，不阻塞 UI）
// ============================================================
// 借鉴 ccm2 (E:\cc\src\utils\Shell.ts) 的经验：
//   1. 用 spawn 而不是 exec，能拿到真实退出码 + 实时输出
//   2. Windows 上用 cmd.exe /c（兼容性最好，npm.cmd 等需要 .cmd 后缀的批处理）
//      PowerShell 对 npm.cmd 的 shebang 处理有 bug，会偶发"被异常终止"
//   3. windowsHide:true 避免弹窗
//   4. 长 stdout 流式截断到 maxBuffer，避免 OOM
//   5. 包管理器命令自动加 --no-audit --no-fund（npm）减少网络请求、加速
//
// 阶段5新增: PTY 交互式命令支持
//   - 短命令（< 5s 完成）仍走 spawn（快、无 ANSI 污染）
//   - 交互式命令（npm init / python repl / vim / ssh 等）走 PTY
//   - PTY 模式下 TUI 转发键盘输入，用户能交互完成
// ============================================================
import { spawn } from 'child_process'
import type { ToolDef } from '../types.js'
import { scanCommandRisk, isReadonlyMode, checkCommandInjection } from './safety.js'
import { runInteractivePty, isInteractiveCommand } from '../pty/bridge.js'

/** 检测命令是否是包管理器安装类（这类命令默认 timeout 太短会失败） */
function isPackageInstall(cmd: string): boolean {
  return /\b(npm|pnpm|yarn|bun)\s+(i|install|ci|add)\b|\b(pip3?|pipenv|poetry|conda)\s+install\b/.test(cmd)
}

/** 给 npm/pnpm install 自动加加速参数（减少网络请求、避免 audit 卡住） */
function optimizePackageCmd(cmd: string): string {
  // npm install / npm i / npm ci → 加 --no-audit --no-fund
  if (/\bnpm\s+(i|install|ci)\b/.test(cmd) && !/--no-audit/.test(cmd)) {
    return `${cmd} --no-audit --no-fund`
  }
  return cmd
}

export const bashTool: ToolDef = {
  name: 'bash',
  description: `执行终端 Shell 命令。

IMPORTANT: 避免用 bash 运行以下命令，请使用专用工具（更安全、输出更结构化）：
- 读文件 → 用 read_file，禁止用 cat/head/tail
- 写文件 → 用 file_write，禁止用 echo > / cat heredoc
- 搜索内容 → 用 search（ripgrep），禁止用 grep/rg/findstr
- 发现文件 → 用 glob，禁止用 find/ls/dir
- 通信输出 → 直接输出文字，禁止用 echo/printf

bash 只用于：安装依赖、运行脚本、git 操作、编译构建、启动服务。

注意：
- 无依赖的多个 bash 命令应在一条消息中作为独立工具调用同时发出
- 有依赖的命令链：cmd1; if ($?) { cmd2 }（PowerShell 不支持 && 和 ||）
- 禁止 2>nul 和 2>&1（stderr 自动捕获，重定向会导致 NativeCommandError）
- npm install 类命令默认 10 分钟超时，无需手动指定
- 交互式命令（npm init / python / vim / ssh 等）会自动切换到 PTY 模式，可在 TUI 中直接交互

## 更多用法示例与常见陷阱

### 典型用法
\`\`\`
npm install                          # 装 Node 依赖
npm run dev                          # 启动开发服务器（加 & 后台）
pip install -r requirements.txt      # 装 Python 依赖
pip show 包名                        # 确认包已安装
python path/to/main.py               # 运行 Python 脚本
uvicorn main:app --port 8000         # 启动 FastAPI
git status                           # 看工作区状态
git diff --stat                      # 看改动统计
git add -A                           # 暂存所有改动
git commit -m "修复登录超时"         # 提交
git checkout -b feature/new-login    # 开新分支
npm test                             # 跑测试
tsc --noEmit                         # TypeScript 类型检查
\`\`\`

### 常见陷阱
- pip install 后不确认 → 用 pip show 验证
- uvicorn 启动后不等 → 等 2 秒再用 curl 验证
- PowerShell 不支持 && → 用 \`cmd1; if ($?) { cmd2 }\` 链式调用
- 危险命令会被自动拦截（rm -rf /, mkfs, dd, fork bomb 等）
- 只读模式下所有 bash 调用都会被拒绝
- npm install 超时 → 系统会自动加 --no-audit --no-fund 加速；仍超时请检查网络/镜像源`,
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: '要执行的 Shell 命令',
      },
      timeout: {
        type: 'number',
        description: '超时时间（毫秒），默认 300000（5分钟）。npm install 类命令会自动放宽到 600000（10分钟）',
      },
    },
    required: ['command'],
  },
  requiresPermission: true,
  handler: async (args) => {
    if (isReadonlyMode()) {
      throw new Error('只读模式：禁止执行 shell 命令')
    }

    let cmd = args.command as string
    const userTimeout = (args.timeout as number) || 0
    // 包管理器安装命令自动放宽超时（npm install 经常超 5 分钟）
    const isPkgInstall = isPackageInstall(cmd)
    const defaultTimeout = isPkgInstall ? 600_000 : 300_000
    const timeout = Math.min(userTimeout || defaultTimeout, 600_000)
    // 自动优化 npm 命令（加 --no-audit --no-fund 加速）
    if (isPkgInstall) cmd = optimizePackageCmd(cmd)

    // 命令注入检测（check $(...), 反引号, curl|sh 等）
    const injection = checkCommandInjection(cmd)
    if (!injection.safe) {
      throw new Error(`命令注入被拦截: ${injection.reason}`)
    }

    const risk = scanCommandRisk(cmd)
    if (risk.level === 'dangerous') {
      throw new Error(`危险命令被拦截: ${risk.reason}。请换用安全工具或更温和的操作。`)
    }

    // ── 阶段5: 交互式命令走 PTY ──
    // 检测交互式命令（npm init / python repl / vim / ssh 等）
    // 这类命令需要用户键盘输入，spawn 模式无法交互
    if (isInteractiveCommand(cmd)) {
      return runInteractivePty(cmd, { timeout, cwd: process.cwd() })
    }

    // ── 选 shell（学 ccm2：Windows 用 cmd.exe，兼容 npm.cmd 批处理）──
    // PowerShell 对 npm.cmd 这类批处理有偶发的"被异常终止"bug
    // cmd.exe /c 是 Windows 上最稳的执行方式
    const isWin = process.platform === 'win32'
    const shellBin = isWin ? 'cmd.exe' : '/bin/bash'
    const shellArgs = isWin ? ['/d', '/s', '/c', cmd] : ['-c', cmd]

    return new Promise<string>((resolve, reject) => {
      const child = spawn(shellBin, shellArgs, {
        cwd: process.cwd(),
        env: { ...process.env, CI: '1', FORCE_COLOR: '0' },  // 关闭 npm 的颜色/进度条，避免 ANSI 污染
        windowsHide: true,
      })

      let stdout = ''
      let stderr = ''
      let timedOut = false
      const MAX = 10 * 1024 * 1024
      const killTimer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGKILL') } catch {}
      }, timeout)

      child.stdout?.on('data', (data: Buffer) => {
        const s = data.toString('utf8')
        if (stdout.length < MAX) stdout += s
      })
      child.stderr?.on('data', (data: Buffer) => {
        const s = data.toString('utf8')
        if (stderr.length < MAX) stderr += s
      })

      child.on('close', (code: number | null) => {
        clearTimeout(killTimer)
        if (code === 0) {
          resolve(stdout.slice(0, 4000))
        } else if (timedOut) {
          reject(new Error(
            `命令超时（${Math.round(timeout / 1000)}s）被杀死。\n` +
            `stdout: ${stdout.slice(0, 1000) || '(空)'}\n` +
            `stderr: ${stderr.slice(0, 1000) || '(空)'}\n` +
            `建议：检查网络/镜像源，或拆分为更小的步骤（如先 npm install 一个包测试）。`
          ))
        } else if (code === null) {
          reject(new Error(
            `命令被异常终止（可能被信号杀死）。\n` +
            `stdout: ${stdout.slice(0, 1000) || '(空)'}\n` +
            `stderr: ${stderr.slice(0, 1000) || '(空)'}\n` +
            `建议：检查命令是否正确、是否需要更长超时、或拆分为更小的步骤。`
          ))
        } else {
          reject(new Error(stderr || stdout || `命令以退出码 ${code} 结束`))
        }
      })

      child.on('error', (err) => {
        clearTimeout(killTimer)
        reject(new Error(err.message))
      })
    })
  },
}
