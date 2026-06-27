// ════════════════════════════════════════════════════════════
// layout/Composer.tsx — 输入框（ccm2 输入逻辑 + fm-cli 样式）
// ────────────────────────────────────────────────────────────
// 输入逻辑移植自 ccm2（Cursor + kill ring + yank/pop）：
//   所有文本在扁平字符串上操作，Cursor 类管理 offset + 视觉行。
//
// Kill Ring（剪切环）：
//   Ctrl+K → 删到行尾并入环   Ctrl+U → 删到行首并入环
//   Ctrl+W → 删前一词并入环   Meta+Backspace → 同上
//   Ctrl+Y → yank（粘贴最近 kill）  Alt+Y → yank-pop（轮换）
//
// 文本操作：
//   Ctrl+A/E 行首/尾   Ctrl+B/F 左右按字   Ctrl+H 删前一字
//   Ctrl+D 删后一字（空时双按退出）  Alt+B/F 词移动  Alt+D 删后一词
//   Esc 双按清除输入   \ + Enter 强制换行   Shift/Alt+Enter 换行
//   Ctrl+P/N 历史导航   ↑/↓ 单行历史 / 多行光标
//
// 保留 fm-cli 视觉样式：Glyph、模型名、分隔线、硬件光标定位等不变。
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput, useStdout } from 'ink';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { wrapText } from '../utils/wrap.js';
import { SlashCommandMenu, filterCommands } from './SlashCommandMenu.js';
import { useStore } from '../state/store.js';
import { WhisperMonitor, subscribeWhisper } from '../../core/agent/whisper.js';
import { useTypeahead } from '../../hooks/useTypeahead.js';
import { useDoublePress } from '../../hooks/useDoublePress.js';
import { ptyManager } from '../../core/pty/index.js';
import { useLang, t } from '../../i18n/index.js';
import {
  Cursor,
  pushToKillRing, getLastKill, resetKillAppend, resetYankState,
  recordYankAt, yankPop, updateYankLen,
} from '../../core/cursor.js';
import { execSync } from 'node:child_process';

export interface ComposerProps {
  onSubmit: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

const MAX_HEIGHT = 5;

/**
 * 读取系统剪贴板（Ctrl+V 粘贴用）。
 * - Windows: powershell Get-Clipboard（原生支持多行/Unicode）
 * - macOS: pbpaste
 * - Linux: xclip / xsel（都没有则返回空串）
 * 失败静默返回 ''，不打断输入。
 */
function readClipboard(): string {
  try {
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    let raw: string;
    if (isWin) {
      // powershell 输出末尾带 CRLF，需裁剪
      raw = execSync('powershell -NoProfile -NonInteractive -Command Get-Clipboard -Format Text', {
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } else if (isMac) {
      raw = execSync('pbpaste', { encoding: 'utf8', timeout: 2000 });
    } else {
      // Linux: 优先 xclip，回退 xsel
      try {
        raw = execSync('xclip -selection clipboard -o', { encoding: 'utf8', timeout: 2000 });
      } catch {
        raw = execSync('xsel --clipboard --output', { encoding: 'utf8', timeout: 2000 });
      }
    }
    return raw;
  } catch {
    return '';
  }
}

export function Composer({ onSubmit, disabled, placeholder }: ComposerProps): React.ReactElement {
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;
  const { state: meta } = useStore();
  useLang();  // 订阅语言变化

  // ═══ 文本状态：Cursor 实例（扁平字符串 + offset）═══
  const [cursor, setCursor] = useState<Cursor>(() => Cursor.create('', cols - 4));
  const [slashSelected, setSlashSelected] = useState(0);

  // ═══ Esc 双按提示（ccm2 useDoublePress 管理）═══
  const [escPending, setEscPending] = useState(false);

  // ═══ 输入历史导航 ═══
  const historyRef = useRef<string[]>([]);
  const historyIdx = useRef(-1);
  const draftSnapshot = useRef('');

  // ═══ Whisper ═══
  const [whisperProposal, setWhisperProposal] = useState<string | null>(null);
  const [whisperSelected, setWhisperSelected] = useState(0);

  // ═══ Typeahead ═══
  const currentLine = cursor.text.split('\n')[0] ?? '';
  const cursorCol = cursor.getVisualPos().column;
  const ta = useTypeahead({
    input: currentLine,
    cursorOffset: cursorCol,
    history: historyRef.current,
    cwd: process.cwd(),
    enabled: !disabled && !whisperProposal,
  });

  // 订阅 Whisper
  useEffect(() => {
    return subscribeWhisper((proposal) => {
      setWhisperProposal(proposal);
      setWhisperSelected(0);
    });
  }, []);

  // 通知 Whisper 输入变化
  useEffect(() => {
    if (disabled) {
      WhisperMonitor.start();
      WhisperMonitor.onInputChange(cursor.text);
    } else {
      WhisperMonitor.stop();
    }
    return () => WhisperMonitor.stop();
  }, [disabled, cursor.text]);

  /** 更新 Cursor（不重置 kill/yank 状态） */
  const setCursorText = useCallback((text: string, offset: number) => {
    setCursor(Cursor.create(text, cols - 4, offset));
  }, [cols]);

  /** 应用 Cursor 变更（可能是同 text 不同 offset） */
  const applyCursor = useCallback((c: Cursor) => {
    setCursorText(c.text, c.offset);
  }, [setCursorText]);

  // ═══ 历史导航 ═══
  const navigateHistory = useCallback((dir: 'up' | 'down') => {
    const hist = historyRef.current;
    if (hist.length === 0) return;
    if (dir === 'up') {
      if (historyIdx.current === -1) {
        draftSnapshot.current = cursor.text;
        historyIdx.current = hist.length - 1;
      } else if (historyIdx.current > 0) {
        historyIdx.current -= 1;
      } else return;
      setCursorText(hist[historyIdx.current] ?? '', (hist[historyIdx.current] ?? '').length);
    } else {
      if (historyIdx.current === -1) return;
      if (historyIdx.current < hist.length - 1) {
        historyIdx.current += 1;
        setCursorText(hist[historyIdx.current] ?? '', (hist[historyIdx.current] ?? '').length);
      } else {
        historyIdx.current = -1;
        setCursorText(draftSnapshot.current, draftSnapshot.current.length);
      }
    }
  }, [cursor.text, setCursorText, cols]);

  // ═══ Kill 操作 ═══
  const killToLineEnd = useCallback(() => {
    const { cursor: newC, killed } = cursor.deleteToLineEnd();
    pushToKillRing(killed, 'append');
    applyCursor(newC);
  }, [cursor, applyCursor]);

  const killToLineStart = useCallback(() => {
    const { cursor: newC, killed } = cursor.deleteToLineStart();
    pushToKillRing(killed, 'prepend');
    applyCursor(newC);
  }, [cursor, applyCursor]);

  const killWordBefore = useCallback(() => {
    const { cursor: newC, killed } = cursor.deleteWordBefore();
    pushToKillRing(killed, 'prepend');
    applyCursor(newC);
  }, [cursor, applyCursor]);

  const yank = useCallback(() => {
    const text = getLastKill();
    if (!text) return;
    const startOffset = cursor.offset;
    const newC = cursor.insert(text);
    recordYankAt(startOffset, text.length);
    applyCursor(newC);
  }, [cursor, applyCursor]);

  const yankPopOp = useCallback(() => {
    const pop = yankPop();
    if (!pop) return;
    const before = cursor.text.slice(0, pop.start);
    const after = cursor.text.slice(pop.start + pop.length);
    const newText = before + pop.text + after;
    updateYankLen(pop.text.length);
    setCursorText(newText, pop.start + pop.text.length);
  }, [cursor, setCursorText]);

  // ═══ 提交 ═══
  const handleSubmit = useCallback((txt: string) => {
    if (!txt.trim()) return;
    onSubmit(txt);
    const hist = historyRef.current;
    if (hist[hist.length - 1] !== txt) {
      hist.push(txt);
      if (hist.length > 200) hist.shift();
      historyRef.current = hist;
    }
    historyIdx.current = -1;
    draftSnapshot.current = '';
    setCursorText('', 0);
    setSlashSelected(0);
  }, [onSubmit, setCursorText]);

  // ═══ Esc 双按清空输入（ccm2 useDoublePress）═══
  const handleEscDoublePress = useDoublePress(
    (pending) => setEscPending(pending),
    () => {
      // 双击 Esc → 清空输入并入历史
      if (cursor.text.trim()) {
        const hist = historyRef.current;
        if (hist[hist.length - 1] !== cursor.text) { hist.push(cursor.text); historyRef.current = hist; }
      }
      setCursorText('', 0);
      historyIdx.current = -1;
    },
  );

  // ═══ 主输入处理（ccm2 分发模式：mapKey → 具体操作）═══
  useInput((input, key) => {
    if (disabled) return;

    // PTY 活跃时：键盘输入转发给 PTY，Composer 不处理
    if (ptyManager.active && ptyManager.active.status === 'running') return;

    // ═══ 最小 ANSI 残余过滤 ═══
    // ink 的 useInput 偶尔把焦点事件 \x1b[O/\x1b[I 的尾巴（[O/[I）和
    // SGR 鼠标残余当作普通 input 交付。这些不会出现在正常打字中，直接吞掉。
    // （ccm2 用自己的 parse-keypress 在更底层解决，fm-cli 用 npm ink 需要这层兜底）
    if (input === '[O' || input === '[I') return;               // 焦点事件残余
    // SGR 鼠标序列：CardStream 启用了鼠标模式处理滚轮，这里吞掉避免污染输入框。
    // 用全局匹配：快速滚动时 data 可能合并多帧（\x1b[<64;1;1M\x1b[<64;1;1M）
    if (/\x1b?\[<\d+;\d+;\d+[Mm]/.test(input)) return;
    if (/^\[\?\d+[hl]$/.test(input)) return;                     // 光标显隐 [?25h/l
    // 吞掉完整 ANSI 转义序列（ESC + CSI 参数 + 终止符）
    if (input.includes('\x1b') && /\x1b\[[\d;]*[A-Za-z~]/.test(input)) return;

    // ═══ Whisper 提议处理 ═══
    if (whisperProposal) {
      if (key.upArrow || key.downArrow) { setWhisperSelected(s => s === 0 ? 1 : 0); return; }
      if (key.return) {
        if (whisperSelected === 0) {
          const proposal = WhisperMonitor.confirm();
          if (proposal) onSubmit(`[WHISPER_MERGE] ${proposal}`);
          setCursorText('', 0);
        } else { WhisperMonitor.reject(); }
        setWhisperProposal(null);
        return;
      }
      return;
    }

    const isSlashMode = cursor.text.startsWith('/');
    const slashQuery = isSlashMode ? cursor.text.slice(1) : '';
    const slashMatches = isSlashMode ? filterCommands(slashQuery) : [];

    // ═══ / 命令空搜索 + Enter → 配置 ═══
    if (isSlashMode && slashQuery === '' && key.return) {
      onSubmit('/');
      setCursorText('', 0);
      return;
    }

    // ═══ 斜杠命令选择 ═══
    if (isSlashMode && slashMatches.length > 0) {
      if (key.upArrow) { setSlashSelected(s => Math.max(0, s - 1)); return; }
      if (key.downArrow) { setSlashSelected(s => Math.min(slashMatches.length - 1, s + 1)); return; }
      if (key.tab || key.return) {
        const cmd = slashMatches[Math.min(slashSelected, slashMatches.length - 1)];
        if (cmd) { onSubmit(`/${cmd.name}`); setCursorText('', 0); setSlashSelected(0); }
        return;
      }
    }

    // ═══ @文件补全 ═══
    if (ta.isVisible && !isSlashMode) {
      if (key.upArrow) { ta.selectNext(); return; }
      if (key.downArrow) { ta.selectPrev(); return; }
      if (key.tab) {
        const accepted = ta.accept();
        if (accepted !== null) { setCursorText(accepted, accepted.length); ta.dismiss(); return; }
      }
      if (key.escape) { ta.dismiss(); return; }
    }

    // ── 重置 kill/yank 非连续状态（ccm2 模式）──
    const isKillKey = (key.ctrl && (input === 'k' || input === 'u' || input === 'w')) || (key.meta && (key.backspace || key.delete));
    const isYankKey = (key.ctrl || key.meta) && input === 'y';
    if (!isKillKey) resetKillAppend();
    if (!isYankKey) resetYankState();

    // ═══ Ctrl+字母 分发（readline 风格）═══
    if (key.ctrl && !key.meta) {
      switch (input) {
        case 'a': applyCursor(cursor.startOfLine()); return;
        case 'e': applyCursor(cursor.endOfLine()); return;
        case 'b': applyCursor(cursor.left()); return;
        case 'f': applyCursor(cursor.right()); return;
        case 'h': applyCursor(cursor.deleteTokenBefore() ?? cursor.backspace()); return;
        case 'd':
          if (cursor.text === '') return;  // 空输入不退出（预留）
          applyCursor(cursor.del()); return;
        case 'k': killToLineEnd(); return;
        case 'u': killToLineStart(); return;
        case 'w': killWordBefore(); return;
        case 'y': yank(); return;
        case 'p': navigateHistory('up'); return;
        case 'n': navigateHistory('down'); return;
        // Ctrl+V → 粘贴系统剪贴板（在光标处插入，保留多行）
        case 'v': {
          const clip = readClipboard();
          if (clip) applyCursor(cursor.insert(clip));
          return;
        }
        // Ctrl+J → 换行（readline 风格）
        case 'j': applyCursor(cursor.insert('\n')); return;
      }
    }

    // ═══ Meta+字母 分发（Emacs 风格）═══
    if (key.meta && !key.ctrl) {
      if (input === 'b') { applyCursor(cursor.prevWord()); return; }
      if (input === 'f') { applyCursor(cursor.nextWord()); return; }
      if (input === 'd') { const { cursor: newC } = cursor.deleteWordAfter(); applyCursor(newC); return; }
      if (input === 'y') { yankPopOp(); return; }
      // Meta+Backspace → kill word before
      if (key.backspace) { killWordBefore(); return; }
      // Meta+Delete → kill to line end
      if (key.delete) { killToLineEnd(); return; }
    }

    // ═══ Ctrl+方向键 → 词移动 ═══
    if (key.ctrl && key.leftArrow) { applyCursor(cursor.prevWord()); return; }
    if (key.ctrl && key.rightArrow) { applyCursor(cursor.nextWord()); return; }

    // ═══ Esc 双按 → 清空输入（useDoublePress 管理）═══
    if (key.escape) { handleEscDoublePress(); return; }

    // ═══ Enter 换行/提交 ═══
    if (key.return) {
      // \ + Enter → 强制换行（去掉 \，插 \n）
      if (cursor.offset > 0 && cursor.text[cursor.offset - 1] === '\\') {
        applyCursor(cursor.backspace().insert('\n'));
        return;
      }
      // Shift+Enter / Alt+Enter → 换行
      if (key.shift || key.meta) {
        applyCursor(cursor.insert('\n'));
        return;
      }
      // 正常 Enter → 提交
      handleSubmit(cursor.text);
      return;
    }

    // ═══ Backspace / Delete（token-first，与 ccm2 一致）═══
    if (key.backspace) {
      applyCursor(cursor.deleteTokenBefore() ?? cursor.backspace());
      return;
    }
    if (key.delete) {
      applyCursor(cursor.del());
      return;
    }

    // ═══ 方向键（ccm2 三级降级：视觉行 → 逻辑行 → 历史）═══
    if (key.leftArrow && !key.ctrl) { applyCursor(cursor.left()); return; }
    if (key.rightArrow && !key.ctrl) { applyCursor(cursor.right()); return; }
    if (key.upArrow && !key.shift) {
      // 1. 尝试视觉行上移
      const up = cursor.up();
      if (!up.equals(cursor)) { applyCursor(up); return; }
      // 2. 尝试逻辑行（段落）上移
      const upLogical = cursor.upLogicalLine();
      if (!upLogical.equals(cursor)) { applyCursor(upLogical); return; }
      // 3. 到顶 → 历史导航
      if (!isSlashMode) navigateHistory('up');
      return;
    }
    if (key.downArrow && !key.shift) {
      const down = cursor.down();
      if (!down.equals(cursor)) { applyCursor(down); return; }
      const downLogical = cursor.downLogicalLine();
      if (!downLogical.equals(cursor)) { applyCursor(downLogical); return; }
      if (!isSlashMode) navigateHistory('down');
      return;
    }

    // ═══ Home / End（含转义序列 \x1b[H \x1b[F \x1b[1~ \x1b[4~）═══
    if (key.home || input === '\x1b[H' || input === '\x1b[1~') { applyCursor(cursor.startOfLine()); return; }
    if (key.end || input === '\x1b[F' || input === '\x1b[4~') { applyCursor(cursor.endOfLine()); return; }

    // ═══ Tab → 2 空格（非补全场景）═══
    if (key.tab) { applyCursor(cursor.insert('  ')); return; }

    // ═══ 普通字符插入 ═══
    if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
      // SSH/tmux 下 backspace 产生的 DEL 字符（\x7f）
      if (input.includes('\x7f')) {
        const delCount = (input.match(/\x7f/g) || []).length;
        let c = cursor;
        for (let i = 0; i < delCount; i++) c = c.deleteTokenBefore() ?? c.backspace();
        applyCursor(c);
        resetKillAppend();
        resetYankState();
        return;
      }
      // 插入（Cursor.insert 会把 \r → \n，支持多行粘贴）
      applyCursor(cursor.insert(input));
      // SSH-coalesced Enter：慢链接上 "o"+Enter 合并为 "o\r"
      if (input.length > 1 && input.endsWith('\r') && !input.slice(0, -1).includes('\r') && input[input.length - 2] !== '\\') {
        handleSubmit(cursor.insert(input.replace(/\r$/, '')).text);
      }
    }
  });

  // ═══ 计算显示行 ═══
  const lineCells = Math.max(20, cols - 4);
  const text = cursor.text;
  const visualPos = cursor.getVisualPos();
  const logicalLines = text.split('\n');
  const displayLines: string[] = [];
  // 每个逻辑行 wrap 后拼接
  for (let i = 0; i < logicalLines.length; i++) {
    const wrapped = wrapText(logicalLines[i] || '', lineCells);
    if (wrapped.length === 0) displayLines.push('');
    else displayLines.push(...wrapped);
  }

  const isOverflow = displayLines.length > MAX_HEIGHT;
  const visibleLines = isOverflow ? displayLines.slice(-MAX_HEIGHT) : displayLines;
  const hiddenLines = displayLines.length - visibleLines.length;
  const isEmpty = text === '';
  const totalLines = logicalLines.length;

  // 光标在 displayLines 中的位置
  let cursorDisplayRow = visualPos.line;
  let cursorDisplayCol = visualPos.column;
  // clamp
  if (cursorDisplayRow >= visibleLines.length) cursorDisplayRow = visibleLines.length - 1;
  if (cursorDisplayRow < 0) cursorDisplayRow = 0;
  // 调整列：取当前显示行文本长度 clamp
  if (visibleLines[cursorDisplayRow]) {
    cursorDisplayCol = Math.min(cursorDisplayCol, visibleLines[cursorDisplayRow]!.length);
  }

  // ═══ 斜杠命令检测（useInput 和 JSX 都需要）═══
  const isSlashMode = cursor.text.startsWith('/');
  const slashQuery = isSlashMode ? cursor.text.slice(1) : '';
  const slashMatches = isSlashMode ? filterCommands(slashQuery) : [];

  const promptGlyph = disabled ? GLYPH.ring : GLYPH.chevronRight;
  const promptColor = disabled ? FG.faint : TONE.brand;

  return (
    <Box flexDirection="column" flexShrink={0}>
      {/* Whisper 提议 */}
      {whisperProposal ? (
        <Box flexDirection="column" flexShrink={0} marginBottom={1}>
          <Text color={TONE.brand} bold> Whisper 检测到你的输入，要并入正在做的事吗？</Text>
          <Text color={FG.faint}> 内容：{whisperProposal.slice(0, 40)}{whisperProposal.length > 40 ? '…' : ''}</Text>
          <Box flexDirection="row" gap={2}>
            <Text color={whisperSelected === 0 ? TONE.ok : FG.faint}>
              {whisperSelected === 0 ? '▸' : ' '} 是，并入
            </Text>
            <Text color={whisperSelected === 1 ? TONE.warn : FG.faint}>
              {whisperSelected === 1 ? '▸' : ' '} 否，继续打字
            </Text>
          </Box>
          <Text color={FG.faint}> ↑↓ 选择 · Enter 确认</Text>
        </Box>
      ) : null}

      {/* 斜杠命令菜单 */}
      {isSlashMode && slashQuery !== '' && slashMatches.length > 0 ? (
        <SlashCommandMenu query={slashQuery} selectedIndex={slashSelected} />
      ) : null}

      {/* @文件补全菜单 */}
      {ta.isVisible && !isSlashMode && ta.suggestions.length > 0 ? (
        <Box flexDirection="column" flexShrink={0} marginBottom={1}>
          {ta.suggestions.slice(0, 6).map((sug, idx) => (
            <Box key={sug.id} flexDirection="row" gap={1}>
              <Text color={idx === ta.selectedIndex ? TONE.brand : FG.faint}>
                {idx === ta.selectedIndex ? '▸' : ' '} {sug.icon ?? ' '}
              </Text>
              <Text color={idx === ta.selectedIndex ? FG.strong : FG.faint}>
                {sug.displayText}
              </Text>
              {sug.subtitle ? (
                <Text color={FG.faint} dimColor>{sug.subtitle}</Text>
              ) : null}
            </Box>
          ))}
          <Text color={FG.faint} dimColor> {t('composer.slash_hint')}</Text>
        </Box>
      ) : null}

      {/* Esc 双按提示 */}
      {escPending && cursor.text ? (
        <Text color={TONE.warn} dimColor> 再按一次 Esc 清空输入</Text>
      ) : null}

      {/* 上方分隔线 */}
      <Text color={FG.faint}>{'─'.repeat(cols)}</Text>

      {/* 输入区域 */}
      <Box flexDirection="row" flexShrink={0} gap={1}>
        <Text color={promptColor}>{promptGlyph}</Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {isEmpty && !disabled ? (
            <Text color={FG.meta}>{placeholder ?? t('composer.placeholder.default')}</Text>
          ) : (
            <>
              {isOverflow ? (
                <Text color={FG.meta}>{t('composer.folded_lines', { count: hiddenLines })}</Text>
              ) : null}
              {visibleLines.map((line, i) => (
                <Text key={i} color={disabled ? FG.meta : FG.body} wrap="truncate">
                  {line || ' '}
                </Text>
              ))}
            </>
          )}
        </Box>
        {totalLines > 1 ? (
          <Text color={FG.faint}>{totalLines}L</Text>
        ) : null}
      </Box>

      {/* 下方分隔线 */}
      <Text color={FG.faint}>{'─'.repeat(cols)}</Text>

      {/* 输入框下方区域已迁移到 App.tsx 的 FooterBar（TIP/安慰话专用）
          模型名也已迁移到顶部 StatusRow，这里只保留真实光标定位器 */}
      <CursorPositioner
        visibleLines={visibleLines}
        cursorDisplayRow={cursorDisplayRow}
        cursorDisplayCol={cursorDisplayCol}
        disabled={!!disabled}
      />
    </Box>
  );
}

// ═══ 真实光标定位（修复中文 IME 拼音预编辑位置）═══
// 问题：Ink 全屏重绘后终端光标停在最后一行（FooterBar），Windows IME 跟着
//       硬件光标走，导致拼音字母出现在输入框下方而不是输入框里。
//       尤其 FooterBar 的 TIP 每 25-70 秒变化触发 Ink 重渲染，光标被移走，
//       而原依赖项不含 text → 不重新定位 → IME 在 FooterBar 行 echo 字母。
//
// 修复要点：
//   1. 每次渲染后都重新定位（无依赖数组）—— 任何重渲染（TIP 变化等）都重定位
//   2. 显示硬件光标 \x1b[?25h —— 让 IME 明确跟随光标位置
//   3. 上移后先回行首 \x1b[1G 再右移 —— 避免当前列已偏移导致右移越过目标
//
// Composer 布局（从底往上）：
//   1行 FooterBar（TIP/安慰话）
//   1行 下分隔线
//   N行 输入区域（visibleLines）
//   1行 上分隔线
// 光标要定位到输入区域的 cursorDisplayRow 行
export function CursorPositioner({
  visibleLines,
  cursorDisplayRow,
  cursorDisplayCol,
  disabled,
}: {
  visibleLines: string[];
  cursorDisplayRow: number;
  cursorDisplayCol: number;
  disabled: boolean;
}): null {
  // 无依赖数组：每次 Composer 重渲染后都重新定位光标。
  // 只写 stdout 不 setState，不会触发重渲染循环。
  useEffect(() => {
    if (disabled) {
      // 禁用（AI 工作中 / Whisper 监听态）：隐藏硬件光标，交还终端默认行为
      process.stdout.write('\x1b[?25l');
      return;
    }
    // 延迟到 Ink 渲染完成后定位（Ink 异步刷新，同步写会被覆盖）
    const timer = setTimeout(() => {
      // 从底部往上数到输入光标行：
      //   ink 渲染完最后一帧后，硬件光标停在 FooterBar 之"下"一行（trailing 行）
      //   跳过该 trailing(1) + FooterBar(1) + 下分隔线(1) = 3行
      //   输入区域共 visibleLines 行，光标在第 cursorDisplayRow 行（0-based）
      //   从输入区域底部往上 (visibleLines - 1 - cursorDisplayRow) 行
      const TRAILING = 1;        // ink 帧尾换行导致光标多降 1 行
      const FOOTER_HEIGHT = 1;   // FooterBar 固定预留 1 行（TIP/安慰话）
      const DIVIDER = 1;         // 输入框下分隔线
      const upRows = TRAILING + FOOTER_HEIGHT + DIVIDER + (visibleLines.length - 1 - cursorDisplayRow);
      // 右移：prompt glyph(1) + gap(1) + cursorDisplayCol
      const rightCols = 2 + cursorDisplayCol;
      // 定位光标：先上移，回行首，再右移（避免当前列偏移导致错位）
      if (upRows > 0) process.stdout.write(`\x1b[${upRows}A`);
      process.stdout.write('\x1b[1G');  // 回到当前行第 1 列
      if (rightCols > 1) process.stdout.write(`\x1b[${rightCols - 1}C`);
      // 显示硬件光标：让 Windows IME 跟随光标位置 echo 拼音字母
      process.stdout.write('\x1b[?25h');
    }, 0);
    return () => clearTimeout(timer);
  });
  return null;
}
