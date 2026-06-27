// ════════════════════════════════════════════════════════════
// services/loopcheck.ts — 项目监测 Agent（纯数据 + 系统提示）
// ════════════════════════════════════════════════════════════
// 场景：项目做好后，用户说 "/loopcheck" 或 "监测一下"
// 流程：
//   1. 分析项目类型（package.json / requirements.txt / Cargo.toml）
//   2. 启动项目（npm run dev / python main.py / cargo run）
//   3. 模拟用户操作（curl 接口 / 截图 UI / 跑测试）
//   4. 发现问题 → 自动修复 → 重新检测
//   5. 循环直到无问题或达到上限
//
// 这相当于"另一个 AI 去操控这个项目"
// ════════════════════════════════════════════════════════════
import fs from 'fs';
import path from 'path';

/** 项目类型检测 */
export interface ProjectProfile {
  type: 'node' | 'python' | 'rust' | 'go' | 'unknown';
  startCommand: string;
  testCommand: string;
  buildCommand: string;
  port?: number;
  healthCheck?: string;
}

/** 检测项目类型 */
export function detectProject(cwd: string): ProjectProfile {
  const has = (f: string) => {
    try { return fs.existsSync(path.join(cwd, f)); } catch { return false; }
  };

  if (has('package.json')) {
    let pkg: any = {};
    try { pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')); } catch {}
    const scripts = pkg.scripts || {};
    return {
      type: 'node' as const,
      startCommand: scripts.dev ? 'npm run dev' : scripts.start ? 'npm start' : 'node .',
      testCommand: scripts.test ? 'npm test' : '',
      buildCommand: scripts.build ? 'npm run build' : '',
      port: 3000,
      healthCheck: 'http://localhost:3000',
    };
  }

  if (has('requirements.txt') || has('main.py') || has('app.py')) {
    const main = has('app.py') ? 'app.py' : 'main.py';
    return {
      type: 'python' as const,
      startCommand: `python ${main}`,
      testCommand: has('pytest.ini') || has('tests') ? 'pytest' : '',
      buildCommand: '',
      port: 8000,
      healthCheck: 'http://localhost:8000',
    };
  }

  if (has('Cargo.toml')) {
    return {
      type: 'rust' as const,
      startCommand: 'cargo run',
      testCommand: 'cargo test',
      buildCommand: 'cargo build',
    };
  }

  if (has('go.mod')) {
    return {
      type: 'go' as const,
      startCommand: 'go run .',
      testCommand: 'go test ./...',
      buildCommand: 'go build',
    };
  }

  return {
    type: 'unknown' as const,
    startCommand: '',
    testCommand: '',
    buildCommand: '',
  };
}

/** 监测发现的问题 */
export interface CheckIssue {
  severity: 'critical' | 'warning' | 'info';
  category: 'startup' | 'runtime' | 'test' | 'lint' | 'build' | 'ui';
  message: string;
  detail?: string;
  suggestedFix?: string;
}

/** 监测结果 */
export interface LoopCheckResult {
  issues: CheckIssue[];
  fixedIssues: CheckIssue[];
  remainingIssues: CheckIssue[];
  rounds: number;
  passed: boolean;
}

/**
 * loopcheck 的系统提示词
 * 让 AI 扮演"项目监测员"，主动运行项目、发现问题、修复
 */
export function buildLoopCheckSystemPrompt(profile: ProjectProfile, cwd: string): string {
  return `你是 ForgeMeteor 的项目监测 Agent（loopcheck）。

你的任务是：像一个真实的 QA 工程师一样，操控刚做好的项目，发现问题并修复。

## 项目信息
- 类型: ${profile.type}
- 工作目录: ${cwd}
- 启动命令: ${profile.startCommand}
- 测试命令: ${profile.testCommand || '（无）'}
- 构建命令: ${profile.buildCommand || '（无）'}
${profile.port ? `- 预期端口: ${profile.port}` : ''}

## 监测流程（按顺序执行）
1. **静态检查**：跑 lint / typecheck，发现代码问题
2. **构建检查**：跑 build，确保能编译通过
3. **启动检查**：后台启动项目，等待 3-5 秒，检查是否成功启动
4. **健康检查**：${profile.healthCheck ? `curl ${profile.healthCheck} 验证服务响应` : '检查进程是否存活'}
5. **功能测试**：跑 test 套件，看通过率
6. **接口探测**：如果有 API，curl 几个关键接口看响应
7. **问题修复**：发现的问题，直接用工具修复，然后重新检测

## 规则
- 每发现一个问题，立即修复，修复后重新验证
- 最多循环 5 轮（避免无限循环）
- 如果同一问题修复 2 次仍失败，标记为"未解决"并继续下一个
- 最后给出总结：修复了什么、还剩什么问题
- 启动项目时用后台模式（不要阻塞）`;
}
