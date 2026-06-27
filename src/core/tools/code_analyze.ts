// ════════════════════════════════════════════════════════════
// core/tools/code_analyze.ts — 代码分析工具
// ════════════════════════════════════════════════════════════
// 用户需求：新增代码分析工具，用于理解代码结构、依赖关系和逻辑
//
// 支持：
//   - structure: 分析项目目录结构（识别入口、核心模块、配置文件）
//   - dependencies: 分析依赖关系（import 图、循环依赖检测）
//   - complexity: 代码复杂度分析（函数长度、圈复杂度）
//   - symbols: 提取符号（类/函数/变量定义）
//   - callgraph: 调用关系分析（谁调用了谁）
// ════════════════════════════════════════════════════════════
import { readFile, stat, readdir } from 'fs/promises';
import { join, extname, basename, dirname, relative } from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import type { ToolDef } from '../types.js';

const execAsync = promisify(exec);

/** 递归收集文件（替代 glob 依赖，用原生 fs）*/
async function collectFiles(rootDir: string, ignore: string[] = []): Promise<string[]> {
  const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', 'coverage']);
  const results: string[] = [];

  async function walk(dir: string, prefix: string) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = entry.name;
      if (IGNORE.has(name)) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.isDirectory()) {
        await walk(join(dir, name), rel);
      } else if (entry.isFile()) {
        results.push(rel);
      }
    }
  }

  await walk(rootDir, '');
  return results;
}

/** 支持分析的代码文件扩展名 */
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.py', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.vue', '.svelte'];

/** 分析项目结构 */
async function analyzeStructure(rootDir: string) {
  const files = await collectFiles(rootDir);

  // 按扩展名分类
  const byExt: Record<string, string[]> = {};
  for (const f of files) {
    const ext = extname(f) || '(无扩展名)';
    if (!byExt[ext]) byExt[ext] = [];
    byExt[ext]!.push(f);
  }

  // 识别入口文件
  const entryCandidates = files.filter(f =>
    /^(index|main|app|server|cli)\.(ts|js|py|go|rs|java)$/i.test(basename(f))
  );

  // 识别配置文件
  const configFiles = files.filter(f =>
    ['package.json', 'tsconfig.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml'].includes(basename(f))
  );

  // 识别核心目录
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length > 1) dirs.add(parts[0]!);
  }

  return {
    totalFiles: files.length,
    byExtension: Object.fromEntries(
      Object.entries(byExt)
        .sort((a, b) => b[1].length - a[1].length)
        .map(([k, v]) => [k, v.length])
    ),
    entryCandidates,
    configFiles,
    topDirs: Array.from(dirs).slice(0, 20),
  };
}

/** 分析依赖关系（import 图）*/
async function analyzeDependencies(rootDir: string, targetFile?: string) {
  const files = targetFile
    ? [targetFile]
    : (await collectFiles(rootDir)).filter(f => /\.(ts|tsx|js|jsx)$/.test(f));

  const importGraph: Record<string, string[]> = {};
  const importedBy: Record<string, string[]> = {};

  for (const file of files) {
    const fullPath = join(rootDir, file);
    try {
      const content = await readFile(fullPath, 'utf-8');
      // 匹配 ES import 和 CommonJS require
      const importRegex = /(?:import\s+.*\s+from\s+|require\s*\(\s*)['"`]([^'"`]+)['"`]/g;
      const imports: string[] = [];
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        imports.push(match[1]!);
      }
      importGraph[file] = imports;
      // 反向索引
      for (const imp of imports) {
        if (!importedBy[imp]) importedBy[imp] = [];
        importedBy[imp]!.push(file);
      }
    } catch {
      // 跳过无法读取的文件
    }
  }

  // 检测循环依赖
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const recursionStack = new Set<string>();

  function dfs(node: string, path: string[]) {
    if (recursionStack.has(node)) {
      const cycleStart = path.indexOf(node);
      if (cycleStart >= 0) {
        cycles.push([...path.slice(cycleStart), node]);
      }
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    recursionStack.add(node);
    const neighbors = importGraph[node] || [];
    for (const next of neighbors) {
      dfs(next, [...path, node]);
    }
    recursionStack.delete(node);
  }

  for (const node of Object.keys(importGraph)) {
    dfs(node, []);
  }

  return {
    totalFiles: files.length,
    importGraph,
    importedBy,
    cycles: cycles.slice(0, 10),  // 最多报告 10 个循环
    mostImported: Object.entries(importedBy)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10)
      .map(([k, v]) => ({ module: k, importedBy: v.length })),
  };
}

/** 分析代码复杂度 */
async function analyzeComplexity(rootDir: string, targetFile?: string) {
  const files = targetFile
    ? [targetFile]
    : (await collectFiles(rootDir)).filter(f => /\.(ts|tsx|js|jsx|py)$/.test(f));

  const results: Array<{
    file: string;
    lines: number;
    functions: number;
    classes: number;
    longestFunction?: { name: string; lines: number };
    complexFunctions: Array<{ name: string; score: number }>;
  }> = [];

  for (const file of files.slice(0, 100)) {  // 限制 100 个文件
    const fullPath = join(rootDir, file);
    try {
      const content = await readFile(fullPath, 'utf-8');
      const lines = content.split('\n').length;

      // 统计函数（简化版：匹配 function/def 关键字）
      const funcMatches = content.match(/(?:function\s+(\w+)|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\(|def\s+(\w+))/g) || [];
      const classMatches = content.match(/class\s+\w+/g) || [];

      // 圈复杂度估算：分支关键字数量
      const branches = (content.match(/(?:if|else|for|while|switch|case|catch|&&|\|\|)/g) || []).length;

      results.push({
        file,
        lines,
        functions: funcMatches.length,
        classes: classMatches.length,
        complexFunctions: branches > 10 ? [{ name: '(整体)', score: branches }] : [],
      });
    } catch {
      // 跳过
    }
  }

  // 按行数排序
  results.sort((a, b) => b.lines - a.lines);

  return {
    totalFiles: results.length,
    totalLines: results.reduce((sum, r) => sum + r.lines, 0),
    largestFiles: results.slice(0, 10),
    averageLines: Math.round(results.reduce((sum, r) => sum + r.lines, 0) / Math.max(1, results.length)),
  };
}

/** 提取符号（类/函数/变量）*/
async function extractSymbols(filePath: string) {
  const content = await readFile(filePath, 'utf-8');

  const symbols: Array<{
    type: 'class' | 'function' | 'const' | 'let' | 'var' | 'interface' | 'type';
    name: string;
    line: number;
  }> = [];

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // 类
    let m = line.match(/^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/);
    if (m) { symbols.push({ type: 'class', name: m[1]!, line: i + 1 }); continue; }

    // 接口
    m = line.match(/^(?:export\s+)?interface\s+(\w+)/);
    if (m) { symbols.push({ type: 'interface', name: m[1]!, line: i + 1 }); continue; }

    // 类型
    m = line.match(/^(?:export\s+)?type\s+(\w+)/);
    if (m) { symbols.push({ type: 'type', name: m[1]!, line: i + 1 }); continue; }

    // 函数
    m = line.match(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/);
    if (m) { symbols.push({ type: 'function', name: m[1]!, line: i + 1 }); continue; }

    // const 函数
    m = line.match(/^(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s*)?\(/);
    if (m) { symbols.push({ type: 'function', name: m[1]!, line: i + 1 }); continue; }

    // const
    m = line.match(/^(?:export\s+)?const\s+(\w+)\s*=/);
    if (m && !line.includes('(')) { symbols.push({ type: 'const', name: m[1]!, line: i + 1 }); continue; }
  }

  return symbols;
}

export const codeAnalyzeTool: ToolDef = {
  name: 'code_analyze',
  description: `代码分析工具，用于理解代码结构、依赖关系和逻辑。支持四种分析：

1. **structure** — 项目结构分析
   识别入口文件、核心目录、配置文件、文件类型分布
2. **dependencies** — 依赖关系分析
   生成 import 图、检测循环依赖、找出被引用最多的模块
3. **complexity** — 代码复杂度分析
   统计函数数、类数、行数、圈复杂度，找出最大的文件
4. **symbols** — 符号提取
   提取文件中的类、函数、接口、类型定义

参数：
- action: "structure" | "dependencies" | "complexity" | "symbols"
- path: 目标路径（structure/dependencies/complexity 用目录，symbols 用文件）
- target: 可选，指定单个文件分析

示例：
- 分析整个项目结构：{ action: "structure", path: "." }
- 分析依赖图：{ action: "dependencies", path: "src" }
- 分析复杂度：{ action: "complexity", path: "src" }
- 提取符号：{ action: "symbols", path: "src/main.ts" }`,
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['structure', 'dependencies', 'complexity', 'symbols'],
        description: '分析类型',
      },
      path: {
        type: 'string',
        description: '目标路径（目录或文件）',
      },
      target: {
        type: 'string',
        description: '可选，指定单个文件',
      },
    },
    required: ['action', 'path'],
  },
  requiresPermission: false,  // 只读分析，无需权限
  handler: async (args) => {
    const action = String(args.action || '');
    const targetPath = String(args.path || '.');
    const target = args.target ? String(args.target) : undefined;
    const rootDir = targetPath;

    try {
      let result: unknown;
      switch (action) {
        case 'structure':
          result = await analyzeStructure(rootDir);
          break;
        case 'dependencies':
          result = await analyzeDependencies(rootDir, target);
          break;
        case 'complexity':
          result = await analyzeComplexity(rootDir, target);
          break;
        case 'symbols':
          result = { symbols: await extractSymbols(target || rootDir) };
          break;
        default:
          return JSON.stringify({ success: false, error: `不支持的分析类型：${action}` });
      }
      return JSON.stringify({ success: true, analysis: result });
    } catch (err: any) {
      return JSON.stringify({
        success: false,
        error: err?.message ?? String(err),
      });
    }
  },
};
