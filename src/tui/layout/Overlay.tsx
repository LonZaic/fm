// ════════════════════════════════════════════════════════════
// layout/Overlay.tsx — 交互式覆盖层（会话选择 / 模型选择 / 配置向导）
// ════════════════════════════════════════════════════════════
import { Box, Text, useInput } from 'ink';
import React, { useState, useEffect } from 'react';
import { useStore } from '../state/store.js';
import { FG, GLYPH, TONE } from '../theme/tokens.js';
import { loadSessionById, saveCurrentSession } from '../../services/sessionService.ts';
import { loadConfig, saveConfig, setProviderKey, BUILTIN_PROVIDERS, type AppConfig } from '../../services/configService.ts';
import { setRuntimeModel } from '../../core/config.ts';
import { createClient } from '../../core/api-client.ts';
import { DEFAULT_QUESTIONS, buildPreviewHtmlPrompt, extractHtmlFromResponse } from '../../services/prefrontend.ts';
import {
  listShopCatalog, searchItems, installItem, uninstallItem, listInstalled,
  type ShopItem,
} from '../../services/shopService.ts';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { exec } from 'child_process';
import { JamHouseOverlay } from './JamHouseOverlay.js';
import { ExitConfirm } from './ExitConfirm.js';

/** 跨平台打开浏览器 */
function openBrowser(p: string) {
  const cmd = process.platform === 'win32' ? `start "" "${p}"`
    : process.platform === 'darwin' ? `open "${p}"`
    : `xdg-open "${p}"`;
  exec(cmd, () => {});
}

function formatTime(ts: number): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  return `${Math.floor(diff / 86_400_000)}天前`;
}

/** 会话选择 + 窗口选择
 *  排版规则（用户需求）：
 *    - 一个框竖着排
 *    - 最多 5 项高度（超出滚动）
 *    - 上下键选择，Enter 确认
 *    - 每行格式：项目路径  对话名字  创建时间
 */
const RESUME_MAX_VISIBLE = 5;

/** 绝对时间格式：YYYY-MM-DD HH:MM */
function formatAbsoluteTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 截断字符串到指定显示宽度（按字符数简化，CJK 算 2） */
function truncateStr(s: string, maxChars: number): string {
  if (!s) return '';
  let len = 0;
  let out = '';
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 127 ? 2 : 1;
    if (len + w > maxChars) {
      out += '…';
      break;
    }
    out += ch;
    len += w;
  }
  return out;
}

function ResumePicker({ sessions, projects, currentProjectId, onDone }: {
  sessions: any[];
  projects?: any[];
  currentProjectId?: string | null;
  onDone: () => void;
}) {
  const { state, dispatch } = useStore();
  const [step, setStep] = useState<'select' | 'window'>('select');
  const [selected, setSelected] = useState(0);
  const [picked, setPicked] = useState<any>(null);
  // 项目标签: null = "全部", 否则为 projectId
  // 默认聚焦当前项目(若有),让用户优先看到本项目会话
  const [projectTab, setProjectTab] = useState<string | null>(
    currentProjectId ? (sessions.some(s => s.projectId === currentProjectId) ? currentProjectId : null) : null
  );

  // 按当前项目标签过滤会话
  const filteredSessions = (projects && projects.length > 0)
    ? (projectTab === null
        ? sessions
        : sessions.filter(s => s.projectId === projectTab))
    : sessions;

  // 计算滚动窗口：选中项始终可见，窗口大小固定 RESUME_MAX_VISIBLE
  const total = filteredSessions.length;
  let scrollOffset = 0;
  if (total > RESUME_MAX_VISIBLE) {
    // 选中项尽量居中，但不出边界
    scrollOffset = Math.max(0, selected - Math.floor(RESUME_MAX_VISIBLE / 2));
    scrollOffset = Math.min(scrollOffset, total - RESUME_MAX_VISIBLE);
  }
  const visibleSessions = filteredSessions.slice(scrollOffset, scrollOffset + RESUME_MAX_VISIBLE);
  const hasMore = total > RESUME_MAX_VISIBLE;

  // 终端宽度，用于截断项目路径
  const cols = process.stdout.columns ?? 80;
  // 列宽分配：选中符(2) + 路径(约35%) + 名字(约30%) + 时间(18)
  const pathWidth = Math.max(12, Math.floor(cols * 0.38));
  const nameWidth = Math.max(10, Math.floor(cols * 0.30));
  const timeWidth = 17;

  // 项目标签页列表: [全部, ...projects],只取有会话的项目 + 当前项目
  const tabs: Array<{ id: string | null; name: string }> = [{ id: null, name: '全部' }];
  if (projects && projects.length > 0) {
    const sessionsProjectIds = new Set(sessions.map(s => s.projectId).filter(Boolean));
    for (const p of projects) {
      // 只显示有会话的项目,或是当前项目
      if (sessionsProjectIds.has(p.id) || p.id === currentProjectId) {
        tabs.push({ id: p.id, name: p.name });
      }
    }
  }

  useInput((input, key) => {
    if (step === 'select') {
      if (key.leftArrow) {
        // ← 切到上一个项目标签
        if (tabs.length > 1) {
          const curIdx = tabs.findIndex(t => t.id === projectTab);
          const nextIdx = curIdx <= 0 ? tabs.length - 1 : curIdx - 1;
          setProjectTab(tabs[nextIdx]!.id);
          setSelected(0);
        }
      } else if (key.rightArrow) {
        // → 切到下一个项目标签
        if (tabs.length > 1) {
          const curIdx = tabs.findIndex(t => t.id === projectTab);
          const nextIdx = curIdx < 0 || curIdx >= tabs.length - 1 ? 0 : curIdx + 1;
          setProjectTab(tabs[nextIdx]!.id);
          setSelected(0);
        }
      } else if (key.upArrow) {
        setSelected((s) => Math.max(0, s - 1));
      } else if (key.downArrow) {
        setSelected((s) => Math.min(filteredSessions.length - 1, s + 1));
      } else if (key.return) {
        const s = filteredSessions[selected];
        if (s) { setPicked(s); setStep('window'); setSelected(0); }
      } else if (key.escape) onDone();
    } else if (step === 'window') {
      // window 选择：0=当前窗口, 1=新窗口
      if (key.upArrow || key.downArrow) setSelected((s) => (s === 0 ? 1 : 0));
      else if (key.return) {
        if (selected === 0) {
          // 当前窗口：加载会话数据
          loadSessionById(picked.id).then((data) => {
            dispatch({ type: 'setMeta', patch: { resumePicker: null } as any });
            process.emit('fm:resume', { id: picked.id, data, newWindow: false });
          });
          onDone();
        } else {
          // 新窗口：启动新终端进程
          dispatch({ type: 'setMeta', patch: { resumePicker: null } as any });
          process.emit('fm:resume', { id: picked.id, newWindow: true });
          onDone();
        }
      } else if (key.escape) { setStep('select'); setSelected(0); }
    }
  });

  if (step === 'select') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>恢复会话</Text>
        {/* 项目切换标签(仅当有多个项目时显示) */}
        {tabs.length > 1 ? (
          <Box flexDirection="row" marginTop={0}>
            <Text color={FG.meta}>项目: </Text>
            {tabs.map((t, i) => {
              const active = t.id === projectTab;
              const sep = i < tabs.length - 1 ? ' │ ' : '';
              return (
                <Box key={String(t.id)} flexDirection="row">
                  <Text color={active ? TONE.brand : FG.sub} bold={active}>
                    {active ? `[${t.name}]` : ` ${t.name} `}
                  </Text>
                  <Text color={FG.faint}>{sep}</Text>
                </Box>
              );
            })}
          </Box>
        ) : null}
        <Text color={FG.meta}>↑↓ 选择 · ←→ 切项目 · Enter 确认 · Esc 取消{hasMore ? ` · 共 ${total} 条` : ''}</Text>
        <Box flexDirection="column" marginTop={1}>
          {/* 顶部滚动指示 */}
          {hasMore && scrollOffset > 0 ? (
            <Text color={FG.faint}>  {GLYPH.arrowUp} 还有 {scrollOffset} 条</Text>
          ) : null}
          {visibleSessions.length === 0 ? (
            <Text color={FG.meta}>该项目暂无会话</Text>
          ) : null}
          {visibleSessions.map((s, i) => {
            const realIdx = scrollOffset + i;
            const sel = realIdx === selected;
            // 提取三列数据
            const projectPath = (s.projectPaths?.[0] ?? s.cwd ?? '').replace(/\\/g, '/');
            const shortPath = projectPath ? truncateStr(projectPath.split('/').pop() || projectPath, pathWidth) : '(无项目)';
            const name = truncateStr(s.name || '(未命名)', nameWidth);
            const time = formatAbsoluteTime(s.createdAt ?? s.updatedAt);
            return (
              <Box key={s.id} flexDirection="row" gap={1}>
                <Text color={sel ? TONE.brand : FG.faint}>{sel ? GLYPH.chevronRight : ' '}</Text>
                <Text color={sel ? TONE.accent : FG.sub}>{shortPath.padEnd(pathWidth)}</Text>
                <Text color={sel ? TONE.brand : FG.body} bold={sel}>{name.padEnd(nameWidth)}</Text>
                <Text color={FG.meta}>{time}</Text>
              </Box>
            );
          })}
          {/* 底部滚动指示 */}
          {hasMore && scrollOffset + RESUME_MAX_VISIBLE < total ? (
            <Text color={FG.faint}>  {GLYPH.arrowDown} 还有 {total - scrollOffset - RESUME_MAX_VISIBLE} 条</Text>
          ) : null}
        </Box>
      </Box>
    );
  }

  // window 选择
  const options = ['当前窗口', '新窗口'];
  return (
    <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
      <Text color={TONE.brand} bold>打开方式</Text>
      <Text color={FG.meta}>会话: {picked?.name || '(未命名)'}</Text>
      <Box flexDirection="column" marginTop={1}>
        {options.map((opt, i) => {
          const sel = i === selected;
          return (
            <Box key={opt} flexDirection="row" gap={1}>
              <Text color={sel ? TONE.brand : FG.faint}>{sel ? `${GLYPH.chevronRight} ` : '  '}</Text>
              <Text color={sel ? TONE.brand : FG.body} bold={sel}>{opt}</Text>
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}><Text color={FG.meta}>↑↓ 选择 · Enter 确认 · Esc 返回</Text></Box>
    </Box>
  );
}

/** 模型选择 */
function ModelPicker({ models, onDone }: {
  models: { providerId: string; name: string; model: string; baseURL: string }[];
  onDone: () => void;
}) {
  const { dispatch } = useStore();
  const [selected, setSelected] = useState(0);

  useInput((input, key) => {
    if (key.upArrow) setSelected((s) => Math.max(0, s - 1));
    else if (key.downArrow) setSelected((s) => Math.min(models.length - 1, s + 1));
    else if (key.return) {
      const m = models[selected];
      if (m) {
        // 切换 provider + model（更新 config 里的 model 字段）
        loadConfig().then(async (config: AppConfig) => {
          config.provider = m.providerId;
          if (config.providers[m.providerId]) {
            config.providers[m.providerId]!.model = m.model;
          } else {
            // 跨 provider 切换目标尚无凭证条目 → 用 baseURL bootstrap 一个空 apiKey 条目,
            // 让用户后续通过 / 配置 Key。否则 createClient() fallback 会用 deepseek 默认值。
            config.providers[m.providerId] = {
              name: m.name,
              baseURL: m.baseURL || '',
              apiKey: '',
              model: m.model,
            };
          }
          await saveConfig(config);
          setRuntimeModel(m.model);  // 同步运行时，确保后续任务用此模型
          dispatch({ type: 'setMeta', patch: { model: m.model, modelPicker: null } as any });
          const needKey = !config.providers[m.providerId]!.apiKey;
          dispatch({ type: 'add', card: { id: `c-${Date.now()}`, kind: 'system', text: `已切换到 ${m.name} · ${m.model}${needKey ? '（未配置 API Key,请用 / 配置）' : ''}` } });
          onDone();
        });
      }
    } else if (key.escape) onDone();
  });

  return (
    <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
      <Text color={TONE.brand} bold>切换模型</Text>
      <Text color={FG.meta}>↑↓ 选择 · Enter 确认 · Esc 取消</Text>
      <Box flexDirection="column" marginTop={1}>
        {models.map((m, i) => {
          const sel = i === selected;
          return (
            <Box key={m.providerId} flexDirection="row" gap={1}>
              <Text color={sel ? TONE.brand : FG.faint}>{sel ? `${GLYPH.chevronRight} ` : '  '}</Text>
              <Text color={sel ? TONE.brand : FG.body} bold={sel}>{m.name}</Text>
              <Text color={FG.meta}>{GLYPH.bullet}</Text>
              <Text color={FG.sub}>{m.model}</Text>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** 工作流等级选择器（Rookie / Pro / Veteran）
 *
 * 上下键选等级，选中行从左到右被长条矩形包裹，
 * 并有动感光波从左到右扫过，等级越高蓝色越深、光波越快。
 */
function WorkflowPicker({ levels, current, onDone }: {
  levels: { level: number; name: string; color: string; sweepMs: number; when: string; cost: string; strategy: string }[];
  current: number;
  onDone: () => void;
}) {
  const { dispatch } = useStore();
  const [selected, setSelected] = useState(() => {
    const idx = levels.findIndex(l => l.level === current);
    return idx >= 0 ? idx : 0;
  });
  // 光波动画进度（0..1），用 requestInterval 驱动
  const [sweepProgress, setSweepProgress] = useState(0);

  const activeDef = levels[selected]!;

  // 光波动画：按当前选中等级的 sweepMs 决定速度
  useEffect(() => {
    setSweepProgress(0);
    const start = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - start;
      const progress = (elapsed % activeDef.sweepMs) / activeDef.sweepMs;
      setSweepProgress(progress);
    }, 40);  // 40ms 刷新（25fps）
    return () => clearInterval(timer);
  }, [selected, activeDef.sweepMs]);

  useInput((input, key) => {
    if (key.upArrow) setSelected(s => Math.max(0, s - 1));
    else if (key.downArrow) setSelected(s => Math.min(levels.length - 1, s + 1));
    else if (key.return) {
      const picked = levels[selected]!;
      dispatch({ type: 'setMeta', patch: { workflowLevel: picked.level, workflowPicker: null } as any });
      dispatch({ type: 'add', card: {
        id: `c-${Date.now()}`,
        kind: 'system',
        text: `工作流等级切换为 ${picked.name} (Level ${picked.level})\n${picked.when}\n\n花费：${picked.cost}`,
      } });
      onDone();
    } else if (key.escape) onDone();
  });

  return (
    <Box flexDirection="column" borderStyle="single" borderColor={activeDef.color} paddingX={1} paddingY={0}>
      <Box flexDirection="row">
        <Text color={activeDef.color} bold>工作流等级</Text>
        <Text color={FG.meta}>  ↑↓ 选择 · Enter 确认 · Esc 取消</Text>
      </Box>

      <Box flexDirection="column" marginTop={1}>
        {levels.map((l, i) => {
          const sel = i === selected;
          const isCurrent = l.level === current;
          // 选中行：长条矩形包裹 + 光波效果
          if (sel) {
            return (
              <SweepRow key={l.level} def={l} progress={sweepProgress} isCurrent={isCurrent} />
            );
          }
          // 未选中行：普通显示
          return (
            <Box key={l.level} flexDirection="row" gap={1}>
              <Text color={FG.faint}>  </Text>
              <Text color={FG.meta}>{isCurrent ? '● ' : '  '}</Text>
              <Text color={l.color} bold={false}>{l.name}</Text>
              <Text color={FG.meta}> · Level {l.level} · {l.cost}</Text>
            </Box>
          );
        })}
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Text color={activeDef.color}>└─ {activeDef.when}</Text>
      </Box>
    </Box>
  );
}

/** 选中行的光波渲染：长条矩形 + 从左到右光波扫过 */
function SweepRow({ def, progress, isCurrent }: {
  def: { name: string; color: string; level: number; cost: string };
  progress: number;  // 0..1
  isCurrent: boolean;
}): React.ReactElement {
  // 构造选中行内容：" ›  Veteran · Level 3 · 最高 "
  const label = `${isCurrent ? '●' : ' '} ›  ${def.name} · Level ${def.level} · ${def.cost}`;
  const len = label.length;

  // 光波宽度和位置
  const WAVE_WIDTH = 6;
  const waveCenter = progress * (len + WAVE_WIDTH * 2) - WAVE_WIDTH;

  // 逐字符渲染：光波内的字符用 def.color + bold，其他用 def.color 但不加粗
  const chars: React.ReactElement[] = [];
  for (let i = 0; i < len; i++) {
    const dist = Math.abs(i - waveCenter);
    if (dist < WAVE_WIDTH) {
      // 光波内：加粗 + 高亮（边缘渐隐用空格密度模拟）
      chars.push(
        <Text key={i} color={def.color} bold>{label[i]}</Text>
      );
    } else {
      // 光波外：普通色
      chars.push(
        <Text key={i} color={def.color} bold={false}>{label[i]}</Text>
      );
    }
  }

  return (
    <Box flexDirection="row">
      {/* 长条矩形包裹：用 def.color 的背景色块 */}
      <Text backgroundColor={def.color} color={def.color}>▌</Text>
      <Box flexDirection="row">{chars}</Box>
      <Text backgroundColor={def.color} color={def.color}>▐</Text>
    </Box>
  );
}

/** 配置向导：选服务商 → 输入模型名 → 输入 apiKey */
function ConfigWizard({ providers, onDone }: {
  providers: { providerId: string; name: string; baseURL: string; model: string }[];
  onDone: () => void;
}) {
  const { dispatch } = useStore();
  const [step, setStep] = useState<'provider' | 'model' | 'apikey' | 'done'>('provider');
  const [selected, setSelected] = useState(0);
  const [picked, setPicked] = useState<any>(null);
  const [modelName, setModelName] = useState('');
  const [apiKey, setApiKey] = useState('');

  useInput((input, key) => {
    if (step === 'provider') {
      if (key.upArrow) setSelected((s) => Math.max(0, s - 1));
      else if (key.downArrow) setSelected((s) => Math.min(providers.length - 1, s + 1));
      else if (key.return) {
        const p = providers[selected];
        if (p) { setPicked(p); setModelName(p.model); setStep('model'); }
      } else if (key.escape) onDone();
    } else if (step === 'model') {
      if (key.return) {
        if (modelName.trim()) setStep('apikey');
      } else if (key.backspace || key.delete) {
        setModelName((s) => s.slice(0, -1));
      } else if (key.escape) { setStep('provider'); setSelected(0); }
      else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setModelName((s) => s + input);
      }
    } else if (step === 'apikey') {
      if (key.return) {
        if (apiKey.trim()) {
          // 保存配置
          setProviderKey(picked.providerId, apiKey.trim(), modelName.trim()).then(() => {
            setRuntimeModel(modelName.trim());  // 同步运行时
            dispatch({ type: 'setMeta', patch: { model: modelName.trim(), configWizard: null } as any });
            dispatch({ type: 'add', card: { id: `c-${Date.now()}`, kind: 'system', text: `配置成功 · ${picked.name} · ${modelName.trim()}` } });
            setStep('done');
            onDone();
          });
        }
      } else if (key.backspace || key.delete) {
        setApiKey((s) => s.slice(0, -1));
      } else if (key.escape) { setStep('model'); }
      else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setApiKey((s) => s + input);
      }
    }
  });

  if (step === 'provider') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>配置模型 — 选择服务商</Text>
        <Text color={FG.meta}>↑↓ 选择 · Enter 确认 · Esc 取消</Text>
        <Box flexDirection="column" marginTop={1}>
          {providers.map((p, i) => {
            const sel = i === selected;
            return (
              <Box key={p.providerId} flexDirection="row" gap={1}>
                <Text color={sel ? TONE.brand : FG.faint}>{sel ? `${GLYPH.chevronRight} ` : '  '}</Text>
                <Text color={sel ? TONE.brand : FG.body} bold={sel}>{p.name}</Text>
              </Box>
            );
          })}
        </Box>
      </Box>
    );
  }

  if (step === 'model') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>配置模型 — 输入模型名</Text>
        <Text color={FG.meta}>服务商: {picked?.name}</Text>
        <Box flexDirection="row" marginTop={1} gap={1}>
          <Text color={TONE.brand}>{GLYPH.chevronRight}</Text>
          <Text color={FG.body}>{modelName}<Text color={TONE.brand}>▎</Text></Text>
        </Box>
        <Box marginTop={1}><Text color={FG.meta}>Enter 确认 · Esc 返回</Text></Box>
      </Box>
    );
  }

  if (step === 'apikey') {
    const masked = apiKey.length > 8
      ? `${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`
      : '•'.repeat(apiKey.length);
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>配置模型 — 输入 API Key</Text>
        <Text color={FG.meta}>服务商: {picked?.name} · 模型: {modelName}</Text>
        <Box flexDirection="row" marginTop={1} gap={1}>
          <Text color={TONE.brand}>{GLYPH.chevronRight}</Text>
          <Text color={FG.body}>{masked}<Text color={TONE.brand}>▎</Text></Text>
        </Box>
        <Box marginTop={1}><Text color={FG.meta}>Enter 完成配置 · Esc 返回</Text></Box>
      </Box>
    );
  }

  return <></>;
}

/** 前端风格预选 — 问题选择 → AI 生成 HTML 预览 → 浏览器打开 → 确认/补充 */
function PrefrontendPicker({ onDone }: {
  onDone: (result: { answers: Record<string, string>; customText: string } | null) => void;
}) {
  const { dispatch } = useStore();
  const questions = DEFAULT_QUESTIONS;
  const [phase, setPhase] = useState<'question' | 'generating' | 'preview' | 'refine'>('question');
  const [qIdx, setQIdx] = useState(0);
  const [optIdx, setOptIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [customMode, setCustomMode] = useState(false);
  const [customText, setCustomText] = useState('');
  const [allCustom, setAllCustom] = useState('');
  const [refineText, setRefineText] = useState('');
  const [spinnerIdx, setSpinnerIdx] = useState(0);
  const [error, setError] = useState('');

  const currentQ = questions[qIdx];
  const options = currentQ ? [...currentQ.options, '我要补充'] : [];

  // spinner 动画
  useEffect(() => {
    if (phase !== 'generating') return;
    const t = setInterval(() => setSpinnerIdx(i => (i + 1) % GLYPH.spinner.length), 80);
    return () => clearInterval(t);
  }, [phase]);

  const nextQuestion = () => {
    setOptIdx(0);
    if (qIdx < questions.length - 1) {
      setQIdx(i => i + 1);
    } else {
      void generatePreview();
    }
  };

  const generatePreview = async (refine?: string) => {
    setPhase('generating');
    setError('');
    try {
      const api = await createClient();
      const prompt = buildPreviewHtmlPrompt(answers, allCustom, refine);
      const resp = await api.chat({
        model: '',
        system: '你是资深前端设计工程师，擅长把抽象风格描述转化为具体视觉实现。只输出 HTML 代码。',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 8000,
      });
      const html = extractHtmlFromResponse(resp.text);
      const tmpPath = join(tmpdir(), `fm-prefrontend-${Date.now()}.html`);
      writeFileSync(tmpPath, html, 'utf-8');
      openBrowser(tmpPath);
      setPhase('preview');
    } catch (e: any) {
      setError(e?.message || String(e));
      setPhase('question');
    }
  };

  useInput((input, key) => {
    if (phase === 'question') {
      if (customMode) {
        if (key.return) {
          if (currentQ) {
            setAnswers(a => ({ ...a, [currentQ.id]: customText || '(自定义)' }));
          }
          if (customText) {
            setAllCustom(prev => prev + (prev ? '\n' : '') + `${currentQ?.label}: ${customText}`);
          }
          setCustomText('');
          setCustomMode(false);
          nextQuestion();
        } else if (key.backspace || key.delete) {
          setCustomText(t => t.slice(0, -1));
        } else if (key.escape) {
          setCustomMode(false);
          setCustomText('');
        } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
          setCustomText(t => t + input);
        }
      } else {
        if (key.upArrow) setOptIdx(i => Math.max(0, i - 1));
        else if (key.downArrow) setOptIdx(i => Math.min(options.length - 1, i + 1));
        else if (key.return) {
          const sel = options[optIdx];
          if (sel === '我要补充') {
            setCustomMode(true);
            setCustomText('');
          } else if (currentQ && sel) {
            setAnswers(a => ({ ...a, [currentQ.id]: sel }));
            nextQuestion();
          }
        } else if (key.escape) {
          onDone(null);
        }
      }
    } else if (phase === 'preview') {
      if (input === 'y' || key.return) {
        onDone({ answers, customText: allCustom });
      } else if (input === 'n') {
        setPhase('refine');
        setRefineText('');
      } else if (key.escape) {
        onDone(null);
      }
    } else if (phase === 'refine') {
      if (key.return) {
        void generatePreview(refineText);
      } else if (key.backspace || key.delete) {
        setRefineText(t => t.slice(0, -1));
      } else if (key.escape) {
        setPhase('preview');
      } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setRefineText(t => t + input);
      }
    }
  });

  if (phase === 'generating') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>{GLYPH.spinner[spinnerIdx]} AI 正在生成前端预览…</Text>
        <Text color={FG.meta}>根据你的选择生成 HTML 并打开浏览器</Text>
      </Box>
    );
  }

  if (phase === 'preview') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
        <Text color={TONE.brand} bold>浏览器已打开预览页面</Text>
        <Text color={FG.meta}>请查看浏览器中的界面预览</Text>
        <Box flexDirection="row" marginTop={1} gap={2}>
          <Text color={TONE.brand} bold>[y] 我喜欢</Text>
          <Text color={TONE.warn} bold>[n] 我不喜欢，要补充</Text>
        </Box>
        {error ? <Text color={TONE.err}>错误: {error}</Text> : null}
      </Box>
    );
  }

  if (phase === 'refine') {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={TONE.warn} paddingX={1}>
        <Text color={TONE.warn} bold>补充调整要求</Text>
        <Text color={FG.meta}>告诉 AI 你想怎么改</Text>
        <Box flexDirection="row" marginTop={1} gap={1}>
          <Text color={TONE.warn}>{GLYPH.chevronRight}</Text>
          <Text color={FG.body}>{refineText}<Text color={TONE.warn}>▎</Text></Text>
        </Box>
        <Box marginTop={1}><Text color={FG.meta}>Enter 重新生成 · Esc 返回</Text></Box>
      </Box>
    );
  }

  // phase === 'question'
  return (
    <Box flexDirection="column" borderStyle="single" borderColor={TONE.brand} paddingX={1}>
      <Text color={TONE.brand} bold>前端风格预选</Text>
      <Text color={FG.meta}>问题 {qIdx + 1}/{questions.length} · {currentQ?.label}</Text>
      <Box flexDirection="column" marginTop={1}>
        {customMode ? (
          <Box flexDirection="column">
            <Text color={TONE.accent}>输入你的补充（Enter 确认 · Esc 取消）:</Text>
            <Box flexDirection="row" gap={1} marginTop={1}>
              <Text color={TONE.accent}>{GLYPH.chevronRight}</Text>
              <Text color={FG.body}>{customText}<Text color={TONE.accent}>▎</Text></Text>
            </Box>
          </Box>
        ) : (
          options.map((opt, i) => {
            const sel = i === optIdx;
            return (
              <Box key={opt} flexDirection="row" gap={1}>
                <Text color={sel ? TONE.brand : FG.faint}>{sel ? `${GLYPH.chevronRight} ` : '  '}</Text>
                <Text color={opt === '我要补充' ? (sel ? TONE.accent : FG.sub) : (sel ? TONE.brand : FG.body)} bold={sel}>
                  {opt}
                </Text>
              </Box>
            );
          })
        )}
      </Box>
      {!customMode && <Box marginTop={1}><Text color={FG.meta}>↑↓ 选择 · Enter 确认 · Esc 取消</Text></Box>}
    </Box>
  );
}

// ════════════════════════════════════════════════════════════
// Skill & MCP 商城
// ────────────────────────────────────────────────────────────
// 交互:
//   列表页: ↑↓ 选 · ←→ 翻页 · / 搜索 · Enter 详情 · i 安装 · m 我的
//   搜索页: 输入关键字 Enter 过滤，Esc 返回列表
//   详情页: i 安装/卸载 · Enter 也安装 · Esc 返回
//   我的页: ↑↓ 选 · u 卸载 · Esc 返回
// ════════════════════════════════════════════════════════════
const PAGE_SIZE = 10;

function ShopPicker({ kind, onDone }: {
  kind: 'skills' | 'mcps';
  onDone: () => void;
}): React.ReactElement {
  const [phase, setPhase] = useState<'list' | 'search' | 'detail' | 'mine'>('list');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);     // 当前页内选中索引
  const [page, setPage] = useState(0);              // 当前页码
  const [detailItem, setDetailItem] = useState<ShopItem | null>(null);
  const [toast, setToast] = useState('');

  const { catalog, installed } = listShopCatalog(kind);
  const filtered = phase === 'search' && query ? searchItems(catalog, query) : catalog;
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageStart = safePage * PAGE_SIZE;
  const pageItems = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  const safeSel = Math.min(selected, Math.max(0, pageItems.length - 1));
  const current = pageItems[safeSel];

  // toast 自动消失
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  useInput((input, key) => {
    if (phase === 'list') {
      if (key.upArrow) setSelected(s => Math.max(0, s - 1));
      else if (key.downArrow) setSelected(s => Math.min(pageItems.length - 1, s + 1));
      else if (key.leftArrow) {
        if (safePage > 0) { setPage(p => p - 1); setSelected(0); }
      } else if (key.rightArrow) {
        if (safePage < totalPages - 1) { setPage(p => p + 1); setSelected(0); }
      } else if (key.return) {
        if (current) { setDetailItem(current); setPhase('detail'); }
      } else if (input === '/') {
        setPhase('search'); setQuery(''); setSelected(0); setPage(0);
      } else if (input === 'm' || input === 'M') {
        setPhase('mine'); setSelected(0);
      } else if (input === 'i' || input === 'I') {
        if (current) doInstall(current);
      } else if (key.escape) {
        onDone();
      }
    } else if (phase === 'search') {
      if (key.return) {
        setPhase('list'); setSelected(0); setPage(0);
      } else if (key.backspace || key.delete) {
        setQuery(q => {
          const nq = q.slice(0, -1);
          return nq;
        });
      } else if (key.escape) {
        setPhase('list'); setQuery('');
      } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setQuery(q => q + input);
      }
    } else if (phase === 'detail') {
      if (input === 'i' || input === 'I' || key.return) {
        if (detailItem) doInstall(detailItem);
      } else if (key.escape) {
        setPhase('list');
      }
    } else if (phase === 'mine') {
      if (key.upArrow) setSelected(s => Math.max(0, s - 1));
      else if (key.downArrow) setSelected(s => {
        const mine = listInstalled(kind);
        return Math.min(mine.length - 1, s + 1);
      });
      else if (input === 'u' || input === 'U') {
        const mine = listInstalled(kind);
        const it = mine[safeSel];
        if (it) {
          const r = uninstallItem(kind, it.id);
          setToast(r.message);
        }
      } else if (key.escape) {
        setPhase('list');
      }
    }
  });

  function doInstall(item: ShopItem) {
    if (installed.has(item.id)) {
      const r = uninstallItem(kind, item.id);
      setToast(r.message);
    } else {
      const r = installItem(kind, item.id);
      setToast(r.message);
    }
  }

  const title = kind === 'skills' ? 'SKILL SHOP · 方法论商城' : 'MCP SHOP · 工具商城';
  const accent = kind === 'skills' ? TONE.brand : '#9D7BFF';

  // ── 搜索页 ──
  if (phase === 'search') {
    const live = searchItems(catalog, query);
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={accent} paddingX={1}>
        <Text color={accent} bold>{title} — 搜索</Text>
        <Box marginTop={1}>
          <Text color={FG.meta}>搜索: </Text>
          <Text color={FG.body} bold>{query}</Text>
          <Text color={accent}>_</Text>
        </Box>
        <Box marginTop={1}>
          <Text color={FG.meta}>匹配 {live.length} 项 · Enter 确认搜索 · Esc 返回</Text>
        </Box>
        {live.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            {live.slice(0, 8).map((it, i) => (
              <Text key={it.id} color={i === 0 ? accent : FG.body}>
                {i === 0 ? '▸ ' : '  '}{it.name} — {it.summary}
              </Text>
            ))}
            {live.length > 8 && <Text color={FG.faint}>  .. 还有 {live.length - 8} 项</Text>}
          </Box>
        )}
      </Box>
    );
  }

  // ── 详情页 ──
  if (phase === 'detail' && detailItem) {
    const isInst = installed.has(detailItem.id);
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={accent} paddingX={1}>
        <Text color={accent} bold>{title} — 详情</Text>
        <Box marginTop={1} flexDirection="column">
          <Text color={FG.body} bold>{detailItem.name} <Text color={FG.faint}>v{detailItem.version ?? '1.0'}</Text></Text>
          <Text color={FG.meta}>{detailItem.official ? '官方' : '社区'} · {detailItem.size ?? '—'} · {detailItem.author ?? 'fm'}</Text>
          <Box marginTop={1}><Text color={FG.body}>{detailItem.description}</Text></Box>
          {detailItem.keywords && detailItem.keywords.length > 0 && (
            <Box marginTop={1}><Text color={FG.meta}>关键词: {detailItem.keywords.join(' · ')}</Text></Box>
          )}
          {detailItem.tags && detailItem.tags.length > 0 && (
            <Text color={FG.meta}>标签: {detailItem.tags.join(' · ')}</Text>
          )}
          {detailItem.requires && detailItem.requires.length > 0 && (
            <Box marginTop={1}><Text color={TONE.warn}>依赖: {detailItem.requires.join(' · ')}</Text></Box>
          )}
        </Box>
        <Box marginTop={1}>
          <Text color={isInst ? TONE.ok : accent} bold>
            {isInst ? '✓ 已安装' : '○ 未安装'}
          </Text>
        </Box>
        <Box marginTop={1}>
          <Text color={FG.meta}>
            i {isInst ? '卸载' : '安装'} · Enter 安装 · Esc 返回
          </Text>
        </Box>
        {toast && <Box marginTop={1}><Text color={TONE.ok}>{toast}</Text></Box>}
      </Box>
    );
  }

  // ── 我的已安装页 ──
  if (phase === 'mine') {
    const mine = listInstalled(kind);
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={accent} paddingX={1}>
        <Text color={accent} bold>{title} — 已安装 ({mine.length})</Text>
        <Text color={FG.meta}>↑↓ 选择 · u 卸载 · Esc 返回</Text>
        <Box marginTop={1} flexDirection="column">
          {mine.length === 0 ? (
            <Text color={FG.faint}>暂无已安装项</Text>
          ) : mine.map((it, i) => (
            <Text key={it.id} color={i === safeSel ? accent : FG.body}>
              {i === safeSel ? '▸ ' : '  '}{it.name} — {it.summary}
              <Text color={FG.faint}> · {new Date(it.installedAt).toLocaleDateString()}</Text>
            </Text>
          ))}
        </Box>
        {toast && <Box marginTop={1}><Text color={TONE.ok}>{toast}</Text></Box>}
      </Box>
    );
  }

  // ── 列表页 ──
  return (
    <Box flexDirection="column" borderStyle="single" borderColor={accent} paddingX={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text color={accent} bold>{title}</Text>
        <Text color={FG.meta}>共 {total} 项 · 已装 {installed.size}</Text>
      </Box>
      <Text color={FG.meta}>↑↓ 选择 · ←→ 翻页 · / 搜索 · i 安装 · m 我的 · Esc 退出</Text>
      <Box marginTop={1} flexDirection="column">
        {pageItems.length === 0 ? (
          <Text color={FG.faint}>无匹配项</Text>
        ) : pageItems.map((it, i) => {
          const isInst = installed.has(it.id);
          const prefix = i === safeSel ? '▸ ' : '  ';
          const mark = isInst ? '✓' : '○';
          const markColor = isInst ? TONE.ok : FG.faint;
          return (
            <Box key={it.id} flexDirection="row">
              <Text color={markColor}>{mark} </Text>
              <Text color={i === safeSel ? accent : FG.body}>
                {prefix}{(it.name).padEnd(18)}
              </Text>
              <Text color={i === safeSel ? accent : FG.meta}> {it.summary}</Text>
              {it.official && <Text color={FG.faint}> [官方]</Text>}
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1} flexDirection="row">
        <Text color={FG.meta}>第 {safePage + 1}/{totalPages} 页</Text>
        <Text color={FG.faint}> │ </Text>
        <Text color={accent}>{'«'.repeat(safePage + 1)}</Text>
        <Text color={FG.faint}>{'·'.repeat(Math.max(0, totalPages - safePage - 1))}</Text>
        {safeSel >= 0 && current && (
          <>
            <Text color={FG.faint}> │ </Text>
            <Text color={FG.body}>{current.name}: {current.description}</Text>
          </>
        )}
      </Box>
      {toast && <Box marginTop={1}><Text color={TONE.ok}>{toast}</Text></Box>}
    </Box>
  );
}

/** Overlay 入口：根据 store 状态渲染对应组件 */
export function Overlay(): React.ReactElement | null {
  const { state, dispatch } = useStore();
  const meta = state as any;

  if (meta.resumePicker) {
    return (
      <ResumePicker
        sessions={meta.resumePicker.sessions}
        projects={meta.resumePicker.projects}
        currentProjectId={meta.resumePicker.currentProjectId}
        onDone={() => dispatch({ type: 'setMeta', patch: { resumePicker: null } as any })}
      />
    );
  }
  if (meta.modelPicker) {
    return (
      <ModelPicker
        models={meta.modelPicker}
        onDone={() => dispatch({ type: 'setMeta', patch: { modelPicker: null } as any })}
      />
    );
  }
  if (meta.workflowPicker) {
    return (
      <WorkflowPicker
        levels={meta.workflowPicker.levels}
        current={meta.workflowPicker.current}
        onDone={() => dispatch({ type: 'setMeta', patch: { workflowPicker: null } as any })}
      />
    );
  }
  if (meta.prefrontendPicker) {
    return (
      <PrefrontendPicker
        onDone={(result) => {
          dispatch({ type: 'setMeta', patch: { prefrontendPicker: null } as any });
          if (result) {
            // 注入 prefrontend 系统提示 + 显示确认卡片
            const summary = Object.entries(result.answers)
              .map(([k, v]) => `${k}: ${v}`)
              .join(' · ');
            dispatch({ type: 'add', card: {
              id: `c-${Date.now()}`,
              kind: 'system',
              text: `前端风格已确认\n${summary}${result.customText ? `\n补充: ${result.customText}` : ''}`,
            } });
            // 通知主流程注入系统提示（通过事件，commands/prefrontend.ts 监听）
            process.emit('fm:prefrontend-done' as any, result);
          }
        }}
      />
    );
  }
  if (meta.configWizard) {
    return (
      <ConfigWizard
        providers={meta.configWizard.providers}
        onDone={() => dispatch({ type: 'setMeta', patch: { configWizard: null } as any })}
      />
    );
  }
  if (meta.skillShop) {
    return (
      <ShopPicker
        kind="skills"
        onDone={() => dispatch({ type: 'setMeta', patch: { skillShop: null } as any })}
      />
    );
  }
  if (meta.mcpShop) {
    return (
      <ShopPicker
        kind="mcps"
        onDone={() => dispatch({ type: 'setMeta', patch: { mcpShop: null } as any })}
      />
    );
  }
  // ── Jam House: 浏览/管理已发布项目，查看 agent 评论（高级淡红主题）──
  if ((meta as any).jamHouse) {
    return (
      <JamHouseOverlay
        onDone={() => dispatch({ type: 'setMeta', patch: { jamHouse: null } as any })}
      />
    );
  }
  // ── 退出确认窗（/exit 或叉掉时弹出，Enter 退出 / Esc 取消）──
  if ((meta as any).exitConfirm) {
    return <ExitConfirm />;
  }
  return null;
}
