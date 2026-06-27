// ════════════════════════════════════════════════════════════
// /replay — 会话回放命令
// ════════════════════════════════════════════════════════════
// 命令：
//   /replay list                 列出所有录像
//   /replay start                开始录制当前会话
//   /replay stop                 停止录制
//   /replay play <sessionId>     回放指定会话
//   /replay play <id> --speed 2  倍速回放（0.5/1/2/4/0=即时）
//   /replay delete <id>          删除录像
//   /replay status               录制状态
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import {
  startRecording,
  stopRecording,
  isRecording,
  loadRecording,
  listRecordings,
  deleteRecording,
  playRecording,
  getRecordingSummary,
  type ReplaySpeed,
} from '../services/replayService.ts';

export const replayCommand: CommandDef = {
  name: 'replay',
  description: '会话录制 + 回放：复盘 AI 之前的操作流',
  aliases: ['rec'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0] ?? 'list';

    // /replay status
    if (sub === 'status') {
      if (isRecording()) {
        ctx.store?.addSystemCard('录制状态: ● 录制中\n用 /replay stop 结束并保存');
      } else {
        ctx.store?.addSystemCard('录制状态: ○ 未录制\n用 /replay start 开始');
      }
      return;
    }

    // /replay start
    if (sub === 'start') {
      if (isRecording()) {
        ctx.store?.addErrorCard('已在录制中，用 /replay stop 先停止');
        return;
      }
      const sessionId = `s-${Date.now().toString(36)}`;
      startRecording(sessionId, { workdir: process.cwd() });
      ctx.store?.addSystemCard(`● 开始录制会话\nID: ${sessionId}\n用 /replay stop 结束`);
      return;
    }

    // /replay stop
    if (sub === 'stop') {
      if (!isRecording()) {
        ctx.store?.addErrorCard('未在录制中');
        return;
      }
      const recording = await stopRecording();
      if (recording) {
        ctx.store?.addSystemCard(
          `■ 录制结束\n${getRecordingSummary(recording)}\n\n用 /replay play ${recording.sessionId} 回放`
        );
      }
      return;
    }

    // /replay list
    if (sub === 'list' || sub === 'ls') {
      const list = await listRecordings();
      if (list.length === 0) {
        ctx.store?.addSystemCard('暂无录像\n用 /replay start 开始录制');
        return;
      }
      const lines = list.map((r) => {
        const date = new Date(r.startedAt).toLocaleString();
        return `  ${r.sessionId} · ${date} · ${r.turnCount} 轮 · ${r.eventCount} 事件`;
      });
      ctx.store?.addSystemCard(`录像列表 (${list.length}):\n${lines.join('\n')}`);
      return;
    }

    // /replay play <id> [--speed N]
    if (sub === 'play') {
      const sessionId = ctx.args[1];
      if (!sessionId) {
        ctx.store?.addErrorCard('用法: /replay play <sessionId> [--speed 0.5|1|2|4|0]');
        return;
      }
      // 解析速度
      let speed: ReplaySpeed = 1;
      const speedIdx = ctx.args.indexOf('--speed');
      if (speedIdx >= 0 && ctx.args[speedIdx + 1]) {
        const s = parseFloat(ctx.args[speedIdx + 1]!);
        if ([0, 0.5, 1, 2, 4].includes(s)) {
          speed = s as ReplaySpeed;
        } else {
          ctx.store?.addErrorCard(`无效速度: ${s}（支持 0/0.5/1/2/4）`);
          return;
        }
      }

      const recording = await loadRecording(sessionId);
      if (!recording) {
        ctx.store?.addErrorCard(`录像不存在: ${sessionId}`);
        return;
      }

      ctx.store?.addSystemCard(`▶ 回放 ${sessionId} · 速度 ${speed}x\n${getRecordingSummary(recording)}`);

      // 回放
      await playRecording(recording, {
        speed,
        onEvent: (event) => {
          const prefix = {
            user_message: '用户',
            assistant_message: 'AI',
            assistant_token: '',
            tool_call: '工具',
            tool_result: '结果',
            system: '系统',
            error: '错误',
          }[event.type];
          if (prefix) {
            ctx.store?.addSystemCard(`[${prefix}] ${event.content.slice(0, 200)}`);
          }
        },
        onComplete: () => {
          ctx.store?.addSystemCard('■ 回放结束');
        },
      });
      return;
    }

    // /replay delete <id>
    if (sub === 'delete' || sub === 'rm') {
      const id = ctx.args[1];
      if (!id) {
        ctx.store?.addErrorCard('用法: /replay delete <id>');
        return;
      }
      const ok = await deleteRecording(id);
      if (ok) {
        ctx.store?.addSystemCard(`✓ 已删除录像 ${id}`);
      } else {
        ctx.store?.addErrorCard(`录像不存在: ${id}`);
      }
      return;
    }

    // 未知
    ctx.store?.addSystemCard(
      '会话回放系统\n\n' +
      '用法:\n' +
      '  /replay start                开始录制\n' +
      '  /replay stop                 停止录制\n' +
      '  /replay status               录制状态\n' +
      '  /replay list                 列出录像\n' +
      '  /replay play <id>            回放\n' +
      '  /replay play <id> --speed 2  倍速回放（0/0.5/1/2/4）\n' +
      '  /replay delete <id>          删除\n\n' +
      '录像保存到 .forgemeteor/replays/'
    );
  },
};
