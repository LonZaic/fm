// ════════════════════════════════════════════════════════════
// services/lsp/lspService.ts — LSP 高层 API
// ════════════════════════════════════════════════════════════
// 给 agent 工具和命令用的简化接口
//   - diagnose: 拿文件诊断（error/warning）
//   - completion: 拿补全列表
//   - definition: 拿定义位置
//   - hover: 拿 hover 信息
//
// 这些函数会优雅降级：LSP 不可用时返回空
// ════════════════════════════════════════════════════════════
import { getLSPClient, type Diagnostic, type CompletionItem, type Location, type Hover, type Position } from './lspClient.ts';

/** 诊断文件 */
export async function diagnoseFile(filePath: string): Promise<Diagnostic[]> {
  const client = await getLSPClient();
  if (!client) return [];
  try {
    return await client.getDiagnostics(filePath);
  } catch {
    return [];
  }
}

/** 拿补全 */
export async function getCompletions(
  filePath: string,
  position: Position,
): Promise<CompletionItem[]> {
  const client = await getLSPClient();
  if (!client) return [];
  try {
    return await client.getCompletions(filePath, position);
  } catch {
    return [];
  }
}

/** 跳转定义 */
export async function getDefinition(
  filePath: string,
  position: Position,
): Promise<Location[]> {
  const client = await getLSPClient();
  if (!client) return [];
  try {
    return await client.getDefinition(filePath, position);
  } catch {
    return [];
  }
}

/** Hover */
export async function getHover(
  filePath: string,
  position: Position,
): Promise<Hover | null> {
  const client = await getLSPClient();
  if (!client) return null;
  try {
    return await client.getHover(filePath, position);
  } catch {
    return null;
  }
}

/** 检查 LSP 是否可用 */
export async function isLSPAvailable(): Promise<boolean> {
  const client = await getLSPClient();
  return client !== null;
}

/** 把诊断格式化为可读文本 */
export function formatDiagnostics(diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) return '无诊断';

  const lines: string[] = [];
  for (const d of diagnostics) {
    const sev = d.severity === 'error' ? '✗' : d.severity === 'warning' ? '⚠' : '·';
    const pos = `${d.range.start.line + 1}:${d.range.start.character + 1}`;
    const src = d.source ? `[${d.source}]` : '';
    lines.push(`  ${sev} ${pos} ${d.message} ${src}`);
  }
  return lines.join('\n');
}
