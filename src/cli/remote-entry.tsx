// ════════════════════════════════════════════════════════════
// cli/remote-entry.tsx — 远程引擎模式 TUI 组件
// ════════════════════════════════════════════════════════════
// 远程模式专用 ink TUI：
//   1. 选择/创建会话
//   2. 输入消息，发送到远程 server
//   3. 流式渲染 SSE 事件（text/tool_start/tool_end/done/error）
//   4. Ctrl+C 中断当前消息（再次按退出）
//
// 视觉与本地 TUI 风格一致：用户消息蓝条、AI 回复白条、工具调用青色。
// ════════════════════════════════════════════════════════════
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Box, Text, useInput, useStdin, useStdout, Newline } from 'ink';
import TextInput from 'ink-text-input';
import type { RemoteFmClient, RemoteSessionMeta } from './remote.ts';

interface RemoteTuiProps {
  client: RemoteFmClient;
  initialSessionId?: string;
}

type Mode = 'select' | 'chat';

interface ChatLine {
  kind: 'user' | 'assistant' | 'tool' | 'system' | 'error';
  text: string;
  ts: number;
}

/** 会话选择视图 */
function SessionSelect({
  client,
  onSelect,
  onCancel,
}: {
  client: RemoteFmClient;
  onSelect: (id: string, name: string) => void;
  onCancel: () => void;
}): React.ReactElement {
  const [sessions, setSessions] = useState<RemoteSessionMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    client.listSessions()
      .then((s) => { setSessions(s); setLoading(false); })
      .catch((e) => { setError(e?.message || String(e)); setLoading(false); });
  }, [client]);

  useInput(useCallback((input, key) => {
    if (creating) {
      if (key.return) {
        // 创建新会话
        client.createSession(newName.trim() || undefined)
          .then((r) => onSelect(r.id, r.name))
          .catch((e) => { setError(e?.message || String(e)); setCreating(false); });
      } else if (key.escape) {
        setCreating(false);
        setNewName('');
      }
      return;
    }
    if (input === 'q' || key.escape) {
      onCancel();
      return;
    }
    if (input === 'n') {
      setCreating(true);
      return;
    }
    if (sessions.length === 0) return;
    if (key.upArrow) setCursor((c) => Math.max(0, c - 1));
    if (key.downArrow) setCursor((c) => Math.min(sessions.length - 1, c + 1));
    if (key.return) {
      const s = sessions[cursor];
      if (s) onSelect(s.id, s.name);
    }
  }, [creating, newName, sessions, cursor, client, onSelect, onCancel]));

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">🔥 FM CLI · 远程引擎模式 — 选择会话</Text>
      </Box>
      {loading && <Text color="gray">加载中...</Text>}
      {error && <Text color="red">错误: {error}</Text>}
      {!loading && !error && !creating && (
        <>
          {sessions.length === 0 ? (
            <Text color="yellow">暂无会话，按 n 创建新会话</Text>
          ) : (
            <Box flexDirection="column">
              {sessions.map((s, i) => (
                <Box key={s.id}>
                  <Text color={i === cursor ? 'cyan' : 'gray'}>
                    {i === cursor ? '▶ ' : '  '}
                    [{s.id.slice(0, 8)}] {s.name}
                  </Text>
                  <Text color="gray" dimColor> · {new Date(s.updatedAt).toLocaleString('zh-CN')}</Text>
                </Box>
              ))}
            </Box>
          )}
          <Box marginTop={1}>
            <Text color="gray">↑↓ 选择 · Enter 进入 · n 新建 · q 退出</Text>
          </Box>
        </>
      )}
      {creating && (
        <Box flexDirection="column">
          <Text color="cyan">新建会话（输入名称，Enter 确认 / Esc 取消）:</Text>
          <TextInput value={newName} onChange={setNewName} placeholder="会话名称（可留空）" />
        </Box>
      )}
    </Box>
  );
}

/** 聊天视图 */
function Chat({
  client,
  sessionId,
  sessionName,
  onExit,
}: {
  client: RemoteFmClient;
  sessionId: string;
  sessionName: string;
  onExit: () => void;
}): React.ReactElement {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [currentTool, setCurrentTool] = useState<string | null>(null);
  const [exitConfirm, setExitConfirm] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // 加载历史消息
  useEffect(() => {
    client.getSession(sessionId)
      .then((data) => {
        const history: ChatLine[] = (data.messages || []).map((m: any) => ({
          kind: m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : 'system',
          text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
          ts: m.timestamp || Date.now(),
        }));
        setLines(history);
      })
      .catch(() => { /* 忽略历史加载失败 */ });
  }, [client, sessionId]);

  useInput(useCallback((_, key) => {
    // Ctrl+C: 第一次中断当前流，第二次退出
    if (key.ctrl && _ === 'c') {
      if (streaming && abortRef.current) {
        abortRef.current.abort();
        client.abortSession(sessionId).catch(() => {});
        setStreaming(false);
        setLines((prev) => [...prev, { kind: 'system', text: '⏹ 已中断', ts: Date.now() }]);
      } else if (exitConfirm) {
        onExit();
      } else {
        setExitConfirm(true);
        setTimeout(() => setExitConfirm(false), 2000);
      }
      return;
    }
    // Esc: 中断流
    if (key.escape && streaming && abortRef.current) {
      abortRef.current.abort();
      setStreaming(false);
    }
  }, [streaming, exitConfirm, client, sessionId, onExit]));

  const sendMessage = useCallback(() => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    setLines((prev) => [...prev, { kind: 'user', text, ts: Date.now() }]);
    setStreaming(true);
    setStreamText('');
    setCurrentTool(null);

    let assistantText = '';
    abortRef.current = client.sendMessage(sessionId, text, (event, data) => {
      switch (event) {
        case 'text':
          assistantText += data.delta || '';
          setStreamText(assistantText);
          break;
        case 'tool_start':
          setCurrentTool(`🔧 ${data.name} ${data.args ? JSON.stringify(data.args).slice(0, 80) : ''}`);
          break;
        case 'tool_end':
          setLines((prev) => [...prev, {
            kind: 'tool',
            text: `🔧 ${data.name}: ${typeof data.output === 'string' ? data.output.slice(0, 200) : JSON.stringify(data.output).slice(0, 200)}`,
            ts: Date.now(),
          }]);
          setCurrentTool(null);
          break;
        case 'permission':
          // 远程模式默认自动批准（HTTP server 端处理）
          break;
        case 'plan':
          // 简化处理：显示计划步骤数
          if (data.plan?.steps?.length) {
            setLines((prev) => [...prev, {
              kind: 'system',
              text: `📋 计划: ${data.plan.steps.length} 步`,
              ts: Date.now(),
            }]);
          }
          break;
        case 'done':
          if (data.aborted) {
            setLines((prev) => [...prev, { kind: 'system', text: '⏹ 已中断', ts: Date.now() }]);
          } else if (data.message) {
            setLines((prev) => [...prev, {
              kind: 'assistant',
              text: data.message.content || assistantText || '(空回复)',
              ts: Date.now(),
            }]);
          }
          setStreaming(false);
          setStreamText('');
          break;
        case 'error':
          setLines((prev) => [...prev, { kind: 'error', text: `❌ ${data.error}`, ts: Date.now() }]);
          setStreaming(false);
          setStreamText('');
          break;
      }
    });
  }, [input, streaming, client, sessionId]);

  return (
    <Box flexDirection="column" padding={1}>
      {/* 标题栏 */}
      <Box marginBottom={1}>
        <Text bold color="cyan">🔥 FM CLI · 远程</Text>
        <Text color="gray"> · {sessionName} · </Text>
        <Text color="gray" dimColor>{sessionId.slice(0, 8)}</Text>
      </Box>

      {/* 消息流 */}
      <Box flexDirection="column" flexGrow={1}>
        {lines.map((l, i) => (
          <Box key={i} marginBottom={0}>
            {l.kind === 'user' && <Text color="blue">▶ </Text>}
            {l.kind === 'assistant' && <Text color="white">● </Text>}
            {l.kind === 'tool' && <Text color="cyan">  </Text>}
            {l.kind === 'system' && <Text color="gray" dimColor>  </Text>}
            {l.kind === 'error' && <Text color="red">✗ </Text>}
            <Text
              color={l.kind === 'user' ? 'blue' : l.kind === 'tool' ? 'cyan' : l.kind === 'error' ? 'red' : l.kind === 'system' ? 'gray' : 'white'}
              dimColor={l.kind === 'system'}
              wrap="truncate-end"
            >
              {l.text.slice(0, 500)}
            </Text>
          </Box>
        ))}
        {/* 流式输出 */}
        {streaming && (
          <Box>
            <Text color="green">● </Text>
            <Text color="white">{streamText || '...'}</Text>
          </Box>
        )}
        {currentTool && (
          <Box>
            <Text color="cyan" dimColor>{currentTool}</Text>
          </Box>
        )}
      </Box>

      {/* 输入栏 */}
      <Box marginTop={1} borderTop borderStyle="single" borderColor="gray">
        {!streaming ? (
          <>
            <Text color="green">› </Text>
            <TextInput
              value={input}
              onChange={setInput}
              onSubmit={sendMessage}
              placeholder="输入消息（Enter 发送）..."
            />
          </>
        ) : (
          <Text color="yellow">⏳ AI 思考中... Ctrl+C 中断</Text>
        )}
      </Box>

      {/* 退出确认 */}
      {exitConfirm && (
        <Box marginTop={1}>
          <Text color="yellow" bold>再按 Ctrl+C 退出远程 TUI</Text>
        </Box>
      )}
    </Box>
  );
}

/** 远程 TUI 主组件 */
export function RemoteTui({ client, initialSessionId }: RemoteTuiProps): React.ReactElement {
  const [mode, setMode] = useState<Mode>(initialSessionId ? 'chat' : 'select');
  const [currentSession, setCurrentSession] = useState<{ id: string; name: string } | null>(
    initialSessionId ? { id: initialSessionId, name: '远程会话' } : null
  );

  // 如果给了 initialSessionId，先取会话名
  useEffect(() => {
    if (initialSessionId && !currentSession?.name) {
      client.getSession(initialSessionId)
        .then((data) => setCurrentSession({ id: data.id, name: data.name }))
        .catch(() => setCurrentSession({ id: initialSessionId, name: '远程会话' }));
    }
  }, [initialSessionId, client, currentSession]);

  if (mode === 'select' || !currentSession) {
    return (
      <SessionSelect
        client={client}
        onSelect={(id, name) => {
          setCurrentSession({ id, name });
          setMode('chat');
        }}
        onCancel={() => process.exit(0)}
      />
    );
  }

  return (
    <Chat
      client={client}
      sessionId={currentSession.id}
      sessionName={currentSession.name}
      onExit={() => process.exit(0)}
    />
  );
}
