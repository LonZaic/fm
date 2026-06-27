// ════════════════════════════════════════════════════════════
// layout/ExitConfirm.tsx — 退出确认弹窗
// ════════════════════════════════════════════════════════════
// 用户点叉/输入 /exit 时弹出
// Enter → 真正退出（切断 AI API 连接 + 保存会话 + 进程退出）
// Esc   → 取消，继续使用
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';
import { useStore } from '../state/store.js';
import { FG, TONE } from '../theme/tokens.js';
import { performExit } from '../../commands/misc.ts';
import { useLang, t } from '../../i18n/index.js';

export function ExitConfirm(): React.ReactElement {
  const { state, dispatch } = useStore();
  const [exiting, setExiting] = useState(false);
  useLang();  // 订阅语言变化

  useInput((_input, key) => {
    if (exiting) return;  // 退出中不响应
    if (key.return) {
      // Enter → 退出（performExit 内部已做 setAborted + 等待 + exit）
      setExiting(true);
      performExit().catch(() => process.exit(0));
    } else if (key.escape) {
      // Esc → 取消
      dispatch({ type: 'setMeta', patch: { exitConfirm: null } as any });
    }
  });

  return (
    <Box flexDirection="column" borderStyle="double" borderColor={TONE.warn} paddingX={2} paddingY={1}>
      <Text color={TONE.warn} bold>{t('exit.title')}</Text>
      <Text color={FG.body}> </Text>
      <Text color={FG.body}>{t('exit.confirm')}</Text>
      <Text color={FG.body}>{t('exit.cancel')}</Text>
      {exiting ? (
        <Text color={FG.faint}> {t('exit.in_progress')}</Text>
      ) : null}
    </Box>
  );
}
