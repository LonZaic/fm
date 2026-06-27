// ════════════════════════════════════════════════════════════
// 命令注册表 — 所有斜杠命令
// ════════════════════════════════════════════════════════════
import { helpCommand } from './help.ts';
import { memoryCommand } from './memory.ts';
import { planCommand } from './plan.ts';
import { sessionsCommand } from './sessions.ts';
import { setupCommand } from './setup.ts';
import { clearCommand, exitCommand, taskModeCommand } from './misc.ts';
import { loopcheckCommand } from './loopcheck.ts';
import { prefrontendCommand } from './prefrontend.ts';
import { resumeCommand } from './resume.ts';
import { modelCommand } from './model.ts';
import { configCommand } from './config.ts';
import { chunkCommand } from './chunk.ts';
import { adCommand } from './ad.ts';
import { skillCommand } from './skill.ts';
import { plusCommand } from './plus.ts';
import { workflowCommand } from './workflow.ts';
import { exploreCommand } from './explore.ts';
import { cnCommand, cnhmCommand, cntwCommand, engCommand, langCommand } from './lang.ts';
import { btwCommand } from './btw.ts';
import { backCommand } from './back.ts';
import { dudeCommand } from './dude.ts';
import { controllerCommand } from './controller.ts';
import { skillshopCommand, mcpshopCommand } from './shop.ts';
import { ralphCommand } from './ralph.ts';
import { workspaceCommand } from './workspace.ts';
import { projectCommand } from './project.ts';
import { stateCommand } from './state.ts';
import { sleepCommand, cronCommand } from './sleep.ts';
import { doctorCommand } from './doctor.ts';
import { rewindCommand } from './rewind.ts';
import { lspCommand } from './lsp.ts';
import { taskCommand } from './task.ts';
import { pluginCommand } from './plugin.ts';
import { replayCommand } from './replay.ts';
import { mcpCommand } from './mcp.ts';
import { telemetryCommand } from './telemetry.ts';
import { traceCommand } from './trace.ts';
import { mapCommand } from './map.ts';
import { timelineCommand } from './timeline.ts';
import { forkCommand, mergeCommand } from './fork.ts';
import { collabCommand } from './collab.ts';
import { shareCommand } from './share.ts';
import { importCommand } from './import.ts';
import { subCommand } from './sub.ts';
import { feedbackCommand, toneOnCommand, toneOffCommand } from './feedback.ts';
import { compactCommand } from './compact.ts';
import { postCommand } from './post.ts';
import { jamCommand } from './jam.ts';
import { submitCommand } from './submit.ts';
import { updateCommand } from './update.ts';
import { nameCommand, ainameCommand } from './name.ts';
import type { SessionManager } from '../hooks/useSession.ts';
import type { AgentState } from '../services/agentService.ts';
import type { StoreApi } from '../tui/state/store.js';

export interface CommandContext {
  args: string[];
  session: SessionManager;
  state: AgentState;
  setMode: (mode: 'auto' | 'plan' | 'explore' | 'simple') => void;
  getMode: () => 'auto' | 'plan' | 'explore' | 'simple';
  /** TUI store：命令通过 store 添加卡片，不再用 ANSI 渲染 */
  store?: StoreApi;
  /** 注入消息：命令产生一条消息，让主 Agent 处理（loopcheck 用）*/
  injectMessage?: (msg: string) => void;
  /** 注入额外系统提示（prefrontend 用）*/
  injectSystemPrompt?: (prompt: string) => void;
}

export type CommandHandler = (ctx: CommandContext) => Promise<void> | void;

export interface CommandDef {
  name: string;
  description: string;
  aliases?: string[];
  handler: CommandHandler;
}

export const commands: CommandDef[] = [
  helpCommand,
  memoryCommand,
  planCommand,
  sessionsCommand,
  setupCommand,
  clearCommand,
  exitCommand,
  taskModeCommand,
  loopcheckCommand,
  prefrontendCommand,
  resumeCommand,
  modelCommand,
  configCommand,
  chunkCommand,
  adCommand,
  skillCommand,
  plusCommand,
  workflowCommand,
  exploreCommand,
  cnCommand,
  cnhmCommand,
  cntwCommand,
  engCommand,
  langCommand,
  btwCommand,
  backCommand,
  dudeCommand,
  controllerCommand,
  skillshopCommand,
  mcpshopCommand,
  ralphCommand,
  workspaceCommand,
  projectCommand,
  stateCommand,
  sleepCommand,
  cronCommand,
  doctorCommand,
  rewindCommand,
  lspCommand,
  taskCommand,
  pluginCommand,
  replayCommand,
  mcpCommand,
  telemetryCommand,
  traceCommand,
  mapCommand,
  timelineCommand,
  forkCommand,
  mergeCommand,
  collabCommand,
  shareCommand,
  importCommand,
  subCommand,
  feedbackCommand,
  toneOnCommand,
  toneOffCommand,
  compactCommand,
  postCommand,
  jamCommand,
  submitCommand,
  updateCommand,
  nameCommand,
  ainameCommand,
];

/** 查找命令 */
export function findCommand(name: string): CommandDef | undefined {
  return commands.find((cmd) => cmd.name === name || cmd.aliases?.includes(name));
}

/** 列出所有命令名（用于帮助）*/
export function listCommandNames(): { name: string; desc: string; aliases?: string[] }[] {
  return commands.map((c) => ({ name: c.name, desc: c.description, aliases: c.aliases }));
}
