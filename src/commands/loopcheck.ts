// ════════════════════════════════════════════════════════════
// /loopcheck — 切换式项目监测 Agent（输入开启 / 再输入关闭）
// ════════════════════════════════════════════════════════════
// 设计：toggle 模式
//   - 首次输入 /loopcheck → 启动监测（另一个 AI 操控项目，发现问题解决问题）
//   - 再次输入 /loopcheck → 关闭监测
//   - /loopcheck status    → 查看当前状态
//
// 监测 Agent 与主 Agent 独立：主 agent 空闲时，监测 agent 定期巡检
// 关闭后立即停止，不留后台进程（防烧钱）
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { detectProject, buildLoopCheckSystemPrompt } from '../services/loopcheck.ts';

// 模块级状态：监测是否开启（进程内有效，叉掉即清）
let loopCheckRunning = false;
let loopCheckProfile: ReturnType<typeof detectProject> | null = null;

export function isLoopCheckRunning(): boolean {
  return loopCheckRunning;
}

export const loopcheckCommand: CommandDef = {
  name: 'loopcheck',
  description: '切换项目监测 Agent（输入开启 / 再输入关闭）',
  aliases: ['check', 'monitor'],
  handler: async (ctx: CommandContext) => {
    const sub = ctx.args[0];

    // /loopcheck status — 查看状态
    if (sub === 'status') {
      if (loopCheckRunning && loopCheckProfile) {
        ctx.store?.addSystemCard(
          `项目监测状态：✓ 运行中\n` +
          `类型: ${loopCheckProfile.type}\n` +
          `启动: ${loopCheckProfile.startCommand || '（无）'}\n` +
          `再次输入 /loopcheck 可关闭`
        );
      } else {
        ctx.store?.addSystemCard('项目监测状态：✗ 未运行\n输入 /loopcheck 启动');
      }
      return;
    }

    const cwd = process.cwd();

    // 切换：已运行 → 关闭
    if (loopCheckRunning) {
      loopCheckRunning = false;
      loopCheckProfile = null;
      ctx.store?.addSystemCard('项目监测已关闭 ✓\n后台巡检已停止，不会再调用 API');
      return;
    }

    // 启动监测
    const profile = detectProject(cwd);
    if (profile.type === 'unknown') {
      ctx.store?.addErrorCard('无法识别项目类型，请手动指定启动命令');
      return;
    }

    loopCheckRunning = true;
    loopCheckProfile = profile;

    // 通过 store 显示项目检测结果
    const profileText = [
      `类型: ${profile.type}`,
      profile.startCommand ? `启动: ${profile.startCommand}` : '',
      profile.testCommand ? `测试: ${profile.testCommand}` : '',
      profile.buildCommand ? `构建: ${profile.buildCommand}` : '',
      profile.port ? `端口: ${profile.port}` : '',
    ].filter(Boolean).join('\n');
    ctx.store?.addSystemCard(
      `项目监测已开启 ✓\n${profileText}\n\n` +
      `再次输入 /loopcheck 关闭`
    );

    // 触发红色高光穿越字体动画（3 次循环，共 4.5s）
    ctx.store?.dispatch({
      type: 'setMeta',
      patch: { loopcheckGlowUntil: Date.now() + 4500 },
    });

    // 构建监测任务的消息，交给主 Agent 执行
    const monitorMessage = `请执行项目监测（loopcheck）。

${buildLoopCheckSystemPrompt(profile, cwd)}

现在开始监测。先跑静态检查和构建，然后启动项目做健康检查，发现问题就修复，最后给我总结。`;

    ctx.injectMessage?.(monitorMessage);
  },
};
