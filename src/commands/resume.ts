// ════════════════════════════════════════════════════════════
// commands/resume.ts — /resume 会话切换（列出 → 选择 → 当前/新窗口）
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { listAllSessions, loadSessionById } from '../services/sessionService.ts';
import { saveCurrentSession } from '../services/sessionService.ts';
import type { SessionMeta } from '../services/sessionService.ts';
import { listProjects, getCurrentProject } from '../services/workspace.ts';

export const resumeCommand: CommandDef = {
  name: 'resume',
  description: '切换到历史会话',
  aliases: ['r'],
  handler: async (ctx) => {
    const sessions = await listAllSessions();
    if (sessions.length === 0) {
      ctx.store?.addSystemCard('暂无历史会话');
      return;
    }
    // 拉取项目列表 + 当前项目,供 ResumePicker 顶部按项目分组切换
    const [projects, current] = await Promise.all([listProjects(), getCurrentProject()]);
    // 进入会话选择模式（通过 store 状态触发 SessionPicker overlay）
    ctx.store?.dispatch({
      type: 'setMeta',
      patch: {
        resumePicker: {
          sessions,
          projects,
          currentProjectId: current?.id ?? null,
          step: 'select' as const,
        },
      } as any,
    });
  },
};
