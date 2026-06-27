// ════════════════════════════════════════════════════════════
// cli/serve.ts — fm serve 命令
// ════════════════════════════════════════════════════════════
// 启动 HTTP API server（默认 127.0.0.1:1738）
//
// 用法:
//   fm serve                          # 默认 127.0.0.1:1738
//   fm serve --port=8080              # 自定义端口
//   fm serve --host=0.0.0.0           # 允许远程访问
//   fm serve --auth=secret-token      # 启用 Bearer token 鉴权
//   fm serve --port=0                 # 自动选空闲端口
//
// 启动后:
//   - 健康检查: curl http://127.0.0.1:1738/health
//   - 列会话:   curl http://127.0.0.1:1738/api/sessions
//   - 发消息:   curl -X POST http://127.0.0.1:1738/api/sessions/<id>/message \
//                     -H "Content-Type: application/json" \
//                     -d '{"message":"你好"}'
// ════════════════════════════════════════════════════════════
import { startServer } from '../server/server.ts';

export interface ServeArgs {
  port?: number;
  host?: string;
  auth?: string;
}

/** 解析 fm serve 后的参数 */
export function parseServeArgs(argv: string[]): ServeArgs {
  const args: ServeArgs = {};
  for (const a of argv) {
    if (a.startsWith('--port=')) {
      const v = parseInt(a.slice(7), 10);
      if (!isNaN(v)) args.port = v;
    } else if (a.startsWith('--host=')) {
      args.host = a.slice(7);
    } else if (a.startsWith('--auth=')) {
      args.auth = a.slice(7);
    } else if (a === '--help' || a === '-h') {
      printUsage();
      process.exit(0);
    }
  }
  return args;
}

function printUsage(): void {
  console.log(`
fm serve — 启动 FM CLI HTTP API 服务器

用法:
  fm serve [选项]

选项:
  --port=<N>      监听端口（默认 1738，0=自动选空闲端口）
  --host=<ADDR>   监听地址（默认 127.0.0.1，0.0.0.0=允许远程）
  --auth=<TOKEN>  启用 Bearer token 鉴权
  -h, --help      显示帮助

启动后可调用:
  GET  /health                       健康检查
  GET  /api/sessions                 列出会话
  POST /api/sessions                 创建会话
  GET  /api/sessions/:id             会话详情
  POST /api/sessions/:id/message     发消息（SSE 流式响应）
  POST /api/sessions/:id/abort       中断 Agent
  GET  /api/projects                 项目列表
  GET  /api/models                   模型列表
  GET  /api/providers                Provider 列表

示例:
  fm serve
  fm serve --port=8080 --host=0.0.0.0
  curl http://127.0.0.1:1738/health
`);
}

/** fm serve 命令入口 */
export async function serveCommand(argv: string[] = []): Promise<void> {
  const args = parseServeArgs(argv);

  console.log('🔥 ForgeMeteor · 锻造流星 — HTTP API Server');
  console.log('─'.repeat(60));

  if (!args.auth) {
    console.log('⚠️  警告: 未设置 --auth，服务器对外完全开放（仅本地开发推荐）');
  }

  try {
    const handle = await startServer({
      host: args.host,
      port: args.port,
      authToken: args.auth,
    });

    console.log(`✅ 服务器已启动: ${handle.url}`);
    console.log(`   健康检查: ${handle.url}/health`);
    console.log(`   会话列表: ${handle.url}/api/sessions`);
    console.log('─'.repeat(60));
    console.log('按 Ctrl+C 停止服务器');

    // 优雅关闭
    const shutdown = async (signal: string) => {
      console.log(`\n${signal} 收到，正在关闭服务器...`);
      try {
        await handle.stop();
        console.log('✅ 服务器已关闭');
        process.exit(0);
      } catch (e: any) {
        console.error('关闭失败:', e?.message || e);
        process.exit(1);
      }
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    // 保持进程不退出
    await new Promise(() => { /* 永久等待 */ });
  } catch (e: any) {
    console.error('❌ 启动失败:', e?.message || e);
    process.exit(1);
  }
}
