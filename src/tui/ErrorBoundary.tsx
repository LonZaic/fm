// ════════════════════════════════════════════════════════════
// ErrorBoundary — 捕获 React 渲染异常，避免整屏白屏
// ════════════════════════════════════════════════════════════
// 痛点：React 组件抛错会冒泡到根 → Ink 渲染中断 → 终端白屏/卡死。
// 这里用 class 组件（error boundary 必须是 class）catch，
// 渲染一张友好的错误卡片，提供：
//   r = 回滚最近一次未完成的文件改动（rewindToLatest）
//   c = 清除错误继续（重新渲染子树，多数瞬时错误可自愈）
//   q = 退出
// 故意不依赖 store：store 自身出问题时 ErrorBoundary 仍能兜底。
import React from 'react';
import { Box, Text, useInput, useApp } from 'ink';
import { rewindToLatest } from '../core/agent/file-history.js';
import { GLYPH } from './theme/tokens.js';

interface Props {
  children: React.ReactNode;
}
interface State {
  error: Error | null;
  rewinding: boolean;
  rewindResult: string[] | null;
  rewindError: string | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = {
    error: null,
    rewinding: false,
    rewindResult: null,
    rewindError: null,
  };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // patchConsole=false 时 console.error 直接进终端 scrollback，便于排查
    console.error('[ErrorBoundary]', error.stack || error);
    if (info.componentStack) console.error('[componentStack]', info.componentStack);
  }

  private handleRewind = async (): Promise<void> => {
    if (this.state.rewinding) return;
    this.setState({ rewinding: true, rewindError: null });
    try {
      const changed = await rewindToLatest();
      this.setState({ rewindResult: changed, rewinding: false });
    } catch (e: any) {
      this.setState({ rewindError: e?.message || String(e), rewinding: false });
    }
  };

  private handleContinue = (): void => {
    this.setState({ error: null, rewindResult: null, rewindError: null });
  };

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <ErrorView
        error={this.state.error}
        rewinding={this.state.rewinding}
        rewindResult={this.state.rewindResult}
        rewindError={this.state.rewindError}
        onRewind={this.handleRewind}
        onContinue={this.handleContinue}
      />
    );
  }
}

interface ErrorViewProps {
  error: Error;
  rewinding: boolean;
  rewindResult: string[] | null;
  rewindError: string | null;
  onRewind: () => void;
  onContinue: () => void;
}

function ErrorView(props: ErrorViewProps): React.ReactElement {
  const { error, rewinding, rewindResult, rewindError, onRewind, onContinue } = props;
  const { exit } = useApp();

  useInput((input, key) => {
    if (rewinding) return;
    const c = input.toLowerCase();
    if (c === 'r') onRewind();
    else if (c === 'c') onContinue();
    else if (c === 'q' || (key.ctrl && input === 'c')) exit();
  });

  const msg = error.message || String(error);
  const name = error.name || 'Error';

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="red" paddingX={1} marginY={0}>
      <Text color="red" bold>
        {'  '}{GLYPH.warn ?? '!'} 渲染异常已拦截（未崩溃）
      </Text>
      <Text color="gray">{'  '}{name}: {msg.slice(0, 500)}</Text>

      <Box marginTop={1} flexDirection="column">
        {rewinding ? (
          <Text color="yellow">{'  '}正在回滚未完成的文件改动…</Text>
        ) : rewindResult ? (
          <Text color={rewindResult.length > 0 ? 'green' : 'gray'}>
            {'  '}已回滚 {rewindResult.length} 个文件改动{rewindResult.length > 0 ? '' : '（无可回滚内容）'}
          </Text>
        ) : rewindError ? (
          <Text color="red">{'  '}回滚失败: {rewindError}</Text>
        ) : null}
      </Box>

      <Box marginTop={1}>
        <Text color="cyan">{'  '}[r]</Text>
        <Text color="gray"> 回滚最近改动　</Text>
        <Text color="cyan">[c]</Text>
        <Text color="gray"> 清除错误继续　</Text>
        <Text color="cyan">[q]</Text>
        <Text color="gray"> 退出</Text>
      </Box>
      <Text color="gray" wrap="truncate">
        {'  '}提示: 若反复出错，按 r 回滚后把上面的错误信息发给开发者。
      </Text>
    </Box>
  );
}
