#!/usr/bin/env bun
// ════════════════════════════════════════════════════════════
// fm.ts — ForgeMeteor CLI 入口（ink + react TUI）
//
// ⚠️ alternateScreen: false（关键！）
//   不用备用屏幕缓冲区，改用主缓冲区。这样：
//   1. 用户可以自由滚动查看历史（备用缓冲区无 scrollback）
//   2. 不会黑屏闪烁（备用缓冲区切换会闪一下）
//   3. Static 写出的内容进入终端 scrollback，永久可回看
//   claude-code / opencode 都用主缓冲区就是这个原因。
// ════════════════════════════════════════════════════════════
import { render } from 'ink';
import React from 'react';
import { App } from '../src/tui/App.tsx';
import { createInitialState } from '../src/services/agentService.ts';
import { listAllSessions, loadSessionById } from '../src/services/sessionService.ts';
import { validateConfigAtStartup } from '../src/core/config-store.ts';

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  const model = args.find(a => a.startsWith('--model='))?.split('=')[1] ?? 'deepseek-v4-pro';
  const resume = args.includes('--resume') || args.includes('-r');
  const sessionId = args.find(a => a.startsWith('--session='))?.split('=')[1];
  const remote = args.find(a => a.startsWith('--remote='))?.split('=')[1];
  return { model, resume, sessionId, remote, rawArgs: args };
}

async function main() {
  // 启动最早：校验 ~/.forgemeteor/config.json，损坏则打印字段级错误并退出
  // 避免带着坏配置进入 TUI 后报模糊错误/白屏。
  await validateConfigAtStartup();

  const { model, resume, sessionId: explicitId, remote, rawArgs } = parseArgs(process.argv);

  // ── fm serve 子命令：启动 HTTP API server ──
  // 必须在 validateConfig 之后（保证配置可用），但在 TUI 启动之前
  if (rawArgs[0] === 'serve') {
    const { serveCommand } = await import('../src/cli/serve.ts');
    await serveCommand(rawArgs.slice(1));
    return;
  }

  // ── fm --remote=<url> 远程引擎模式 ──
  // TUI 连接到远程 FM CLI server，所有会话/消息通过 HTTP 调用
  if (remote) {
    const { runRemoteTui } = await import('../src/cli/remote.ts');
    await runRemoteTui({ remoteUrl: remote, model, sessionId: explicitId });
    return;
  }

  // --resume：进入会话选择模式
  if (resume && !explicitId) {
    const { render: renderResume } = await import('ink');
    const { SessionPicker } = await import('../src/tui/layout/SessionPicker.tsx');

    const sessions = await listAllSessions();

    const { waitUntilExit, rerender, clear } = renderResume(
      React.createElement(SessionPicker, {
        sessions,
        onSelect: async (s: any) => {
          clear();
          const data = await loadSessionById(s.id);
          // 恢复会话：传 initialState + resumeData
          const initialState = await createInitialState();
          const { waitUntilExit: wait2 } = render(
            React.createElement(App, {
              model,
              sessionId: s.id,
              initialState,
              resumeData: data,
            }),
            {
              exitOnCtrlC: false,
              patchConsole: false,
              incrementalRendering: false,
              alternateScreen: false,
            },
          );
          try { await wait2(); } catch (err) { console.error('运行错误:', err); process.exit(1); }
        },
        onCancel: () => { process.exit(0); },
        onNew: () => {
          clear();
          // 新对话：不传 initialState，App 内部用空记忆
          const { waitUntilExit: wait2 } = render(
            React.createElement(App, { model, sessionId: 'new' }),
            {
              exitOnCtrlC: false,
              patchConsole: false,
              incrementalRendering: false,
              alternateScreen: false,
            },
          );
          wait2().catch((err) => { console.error('运行错误:', err); process.exit(1); });
        },
      }),
      {
        exitOnCtrlC: false,
        patchConsole: false,
        incrementalRendering: false,
        alternateScreen: false,
      },
    );

    try { await waitUntilExit(); } catch (err) { console.error('运行错误:', err); process.exit(1); }
    return;
  }

  // 正常启动：新对话，不传 initialState（App 内部用空记忆）
  const sessionId = explicitId ?? 'new';
  const { waitUntilExit } = render(
    React.createElement(App, { model, sessionId }),
    {
      exitOnCtrlC: false,
      patchConsole: false,
      incrementalRendering: false,
      alternateScreen: false,
    },
  );

  try {
    await waitUntilExit();
  } catch (err) {
    console.error('运行错误:', err);
    process.exit(1);
  }
}

main();
