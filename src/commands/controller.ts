// ════════════════════════════════════════════════════════════
// /controller — Wi-Fi 遥控器
// 启动 HTTP 服务器，手机/平板访问网址即可遥控终端
// ════════════════════════════════════════════════════════════
import type { CommandDef, CommandContext } from './index.ts';
import { ControllerServer, getAllLocalIPs, getFirewallHint, type ControllerInput } from '../services/controllerService.ts';
import { registerControllerBroadcast } from '../services/feedback.ts';

let controllerServer: ControllerServer | null = null;

export const controllerCommand: CommandDef = {
  name: 'controller',
  description: 'Wi-Fi 遥控器：手机访问网址遥控终端',
  aliases: ['ctrl', 'remote'],
  handler: async (ctx: CommandContext) => {
    // 已在运行 → 显示已有地址
    if (controllerServer) {
      ctx.store?.addSystemCard('遥控器已在运行\n访问手机浏览器即可');
      return;
    }

    // 触发 wifi 连接动画
    ctx.store?.dispatch({ type: 'setMeta', patch: { controllerConnecting: true } as any });

    controllerServer = new ControllerServer();

    try {
      const { port, url } = await controllerServer.start(0);
      const ips = getAllLocalIPs();
      const firewallHint = getFirewallHint(port);

      // 列出所有可用地址（手机可能连任意一个）
      const addrLines = ips.length > 0
        ? ips.map(ip => `  http://${ip}:${port}`).join('\n')
        : `  ${url}`;

      ctx.store?.addSystemCard(
        `Wi-Fi 遥控器已启动\n\n` +
        `访问地址（任选其一，手机和电脑需同一 Wi-Fi）:\n${addrLines}\n\n` +
        `支持: 麦克风 · 方向键 · 输入框 · 粘贴 · 暂停 · 马达反馈` +
        (ips.length > 1 ? `\n\n检测到多个网卡，全部列出方便手机选对的网段。` : '') +
        (firewallHint
          ? `\n\n⚠ 若手机仍打不开：Windows 防火墙可能拦截。以管理员身份运行 PowerShell 执行：\n  ${firewallHint}`
          : '')
      );

      // 连接事件
      controllerServer.on('connect', () => {
        ctx.store?.dispatch({ type: 'setMeta', patch: { controllerConnecting: false, controllerConnected: true } as any });
        ctx.store?.addSystemCard('遥控器已连接');
        // 注册广播：之后 feedback 的声音/震动自动推送到手机
        registerControllerBroadcast((event, data) => controllerServer?.broadcast(event, data));
      });

      controllerServer.on('disconnect', () => {
        ctx.store?.dispatch({ type: 'setMeta', patch: { controllerConnected: false, controllerConnecting: true } as any });
      });

      // 输入事件 → 转发到终端
      controllerServer.on('input', (input: ControllerInput) => {
        if (input.type === 'text' && input.text) {
          // 文本 → 作为 CONTROLLER 消息发送
          process.emit('fm:controller-text' as any, input.text);
        } else if (input.type === 'mic' && input.micText) {
          // 麦克风识别结果 → 作为 CONTROLLER 消息发送
          process.emit('fm:controller-text' as any, input.micText);
        } else if (input.type === 'paste' && input.text) {
          // 粘贴 → 作为 CONTROLLER 消息发送
          process.emit('fm:controller-text' as any, input.text);
        } else if (input.type === 'key' && input.key) {
          // 按键 → 转发
          process.emit('fm:controller-key' as any, input.key);
        } else if (input.type === 'pause') {
          process.emit('fm:controller-pause' as any);
        }
      });
    } catch (e: any) {
      ctx.store?.addSystemCard(`遥控器启动失败: ${e?.message || e}`);
      ctx.store?.dispatch({ type: 'setMeta', patch: { controllerConnecting: false } as any });
      controllerServer?.stop();
      controllerServer = null;
    }
  },
};

/** 停止遥控器（供 /exit 调用） */
export function stopController() {
  if (controllerServer) {
    controllerServer.stop();
    controllerServer = null;
    // 注销广播，避免 feedback 继续向已关闭的服务器推送
    registerControllerBroadcast(null);
  }
}
