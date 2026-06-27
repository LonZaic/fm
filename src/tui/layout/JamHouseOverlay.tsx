// ════════════════════════════════════════════════════════════
// tui/layout/JamHouseOverlay.tsx — Jam House 覆盖层
// ────────────────────────────────────────────────────────────
// 高级淡红主题。三个视图:
//   - list    主页: 仓库列表，搜索/删除/重命名/进入
//   - comments 仓库内: 评论列表，挑选待存区/提交/删评论
//   - rename  重命名输入
//
// 按键:
//   主页:    ↑↓ 选 · Enter 进入 · / 搜索 · d 删除 · r 重命名 · Esc 返回
//   评论页:  ↑↓ 选 · c 挑选模式 · s 提交 · d 删评论 · Esc 返回主页
//   删除模式: 选仓库后按 3 下 Enter 确认（防误触）· Esc 取消
//   重命名:  输入新名 · Enter 确认 · Esc 取消
//   挑选模式: ↑↓ 选 · Enter 加入/移出待存区 · Esc 退出挑选模式
// ════════════════════════════════════════════════════════════
import React, { useState, useEffect, useCallback } from 'react';
import { Box, Text, useInput } from 'ink';
import {
  listRepos, searchRepos, getRepo, deleteRepo, renameRepo,
  listComments, deleteComment, getStaging, addToStaging, removeFromStaging,
  type JamRepo, type JamComment,
} from '../../services/jamHouse.ts';

// ── 高级淡红主题色 ──
const JAM = {
  primary: '#c8534a',    // 主色（高级淡红，舒适不刺眼）
  border: '#a63a32',     // 边框深红
  selectedFg: '#ffd6d2', // 选中行文字浅红（反色，终端兼容）
  faint: '#8a3a35',      // 次要红
  name: '#e8a39c',       // agent 名字色（偏浅）
};

type View = 'list' | 'comments' | 'rename';

interface Props {
  onDone: () => void;
}

export function JamHouseOverlay({ onDone }: Props): React.ReactElement {
  const [view, setView] = useState<View>('list');
  const [repos, setRepos] = useState<JamRepo[]>(() => listRepos());
  const [selected, setSelected] = useState(0);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [currentRepo, setCurrentRepo] = useState<JamRepo | null>(null);
  const [comments, setComments] = useState<JamComment[]>([]);
  const [commentSel, setCommentSel] = useState(0);
  const [picking, setPicking] = useState(false);        // 挑选模式
  const [staging, setStaging] = useState<string[]>([]);  // 待存区 commentId 列表
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteConfirmCount, setDeleteConfirmCount] = useState(0);
  const [renameValue, setRenameValue] = useState('');
  const [toast, setToast] = useState('');

  // toast 自动消失
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  // 刷新仓库列表
  const refreshRepos = useCallback(() => {
    setRepos(searching && query ? searchRepos(query) : listRepos());
  }, [searching, query]);

  // 进入仓库评论页
  const enterRepo = useCallback((repo: JamRepo) => {
    setCurrentRepo(repo);
    setComments(listComments(repo.repoKey));
    setStaging(getStaging(repo.repoKey));
    setCommentSel(0);
    setView('comments');
  }, []);

  // 刷新当前仓库评论
  const refreshComments = useCallback(() => {
    if (!currentRepo) return;
    const r = getRepo(currentRepo.repoKey);
    if (r) setCurrentRepo(r);
    setComments(listComments(currentRepo.repoKey));
    setStaging(getStaging(currentRepo.repoKey));
  }, [currentRepo]);

  const safeRepoSel = Math.min(selected, Math.max(0, repos.length - 1));
  const safeCommentSel = Math.min(commentSel, Math.max(0, comments.length - 1));

  useInput((input, key) => {
    // ── 搜索模式 ──
    if (searching) {
      if (key.return) {
        setSearching(false);
        setRepos(query ? searchRepos(query) : listRepos());
        setSelected(0);
      } else if (key.backspace || key.delete) {
        setQuery(q => {
          const nq = q.slice(0, -1);
          setRepos(nq ? searchRepos(nq) : listRepos());
          return nq;
        });
      } else if (key.escape) {
        setSearching(false);
        setQuery('');
        setRepos(listRepos());
      } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setQuery(q => {
          const nq = q + input;
          setRepos(searchRepos(nq));
          return nq;
        });
      }
      return;
    }

    // ── 重命名模式 ──
    if (view === 'rename') {
      if (key.return) {
        const r = repos[safeRepoSel];
        if (r && renameValue.trim()) {
          renameRepo(r.repoKey, renameValue.trim());
          setToast(`已重命名为「${renameValue.trim()}」`);
          refreshRepos();
        }
        setView('list');
        setRenameValue('');
      } else if (key.backspace || key.delete) {
        setRenameValue(v => v.slice(0, -1));
      } else if (key.escape) {
        setView('list');
        setRenameValue('');
      } else if (input && !key.ctrl && !key.meta && input !== '\r' && input !== '\n') {
        setRenameValue(v => v + input);
      }
      return;
    }

    // ── 主页（list）──
    if (view === 'list') {
      if (key.upArrow) {
        setSelected(s => Math.max(0, s - 1));
        setDeleteMode(false);
        setDeleteConfirmCount(0);
      } else if (key.downArrow) {
        setSelected(s => Math.min(repos.length - 1, s + 1));
        setDeleteMode(false);
        setDeleteConfirmCount(0);
      } else if (key.return) {
        const r = repos[safeRepoSel];
        if (!r) return;
        if (deleteMode) {
          // 删除模式: 按 Enter 累计确认，3 次真删
          const next = deleteConfirmCount + 1;
          if (next >= 3) {
            deleteRepo(r.repoKey);
            setToast(`已删除「${r.name}」`);
            setDeleteMode(false);
            setDeleteConfirmCount(0);
            refreshRepos();
            setSelected(s => Math.max(0, s - 1));
          } else {
            setDeleteConfirmCount(next);
          }
        } else {
          enterRepo(r);
        }
      } else if (input === '/') {
        setSearching(true);
        setQuery('');
      } else if (input === 'd' || input === 'D') {
        setDeleteMode(m => !m);
        setDeleteConfirmCount(0);
      } else if (input === 'r' || input === 'R') {
        const r = repos[safeRepoSel];
        if (r) {
          setRenameValue(r.name);
          setView('rename');
        }
      } else if (key.escape) {
        if (deleteMode) {
          setDeleteMode(false);
          setDeleteConfirmCount(0);
        } else {
          onDone();
        }
      }
      return;
    }

    // ── 评论页（comments）──
    if (view === 'comments') {
      if (key.upArrow) {
        setCommentSel(s => Math.max(0, s - 1));
      } else if (key.downArrow) {
        setCommentSel(s => Math.min(comments.length - 1, s + 1));
      } else if (key.return && picking) {
        // 挑选模式: Enter 加入/移出待存区
        const c = comments[safeCommentSel];
        if (c) {
          if (staging.includes(c.id)) {
            removeFromStaging(currentRepo!.repoKey, c.id);
            setStaging(s => s.filter(id => id !== c.id));
            setToast('已从待存区移除');
          } else {
            addToStaging(currentRepo!.repoKey, c.id);
            setStaging(s => [...s, c.id]);
            setToast('已加入待存区');
          }
        }
      } else if (input === 'c' || input === 'C') {
        setPicking(p => !p);
      } else if (input === 's' || input === 'S') {
        // 提交: 有待存区提示用 /submit，没有则提示全部
        if (currentRepo) {
          const hint = staging.length > 0
            ? `待存区有 ${staging.length} 条，输入 /submit ${currentRepo.name} 提交`
            : `将提交全部 ${comments.length} 条，输入 /submit ${currentRepo.name} 提交`;
          setToast(hint);
        }
      } else if (input === 'd' || input === 'D') {
        const c = comments[safeCommentSel];
        if (c && currentRepo) {
          deleteComment(currentRepo.repoKey, c.id);
          setToast('已删除评论');
          refreshComments();
        }
      } else if (key.escape) {
        if (picking) {
          setPicking(false);
        } else {
          setView('list');
          refreshRepos();
        }
      }
      return;
    }
  });

  // ════════════════════════════════════════════════════════════
  // 渲染
  // ════════════════════════════════════════════════════════════

  // ── 搜索模式 ──
  if (searching) {
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={JAM.border} paddingX={1}>
        <Text color={JAM.primary} bold>JAM HOUSE · 搜索</Text>
        <Box marginTop={1}>
          <Text color={JAM.faint}>搜索: </Text>
          <Text color={JAM.primary} bold>{query}</Text>
          <Text color={JAM.primary}>_</Text>
        </Box>
        <Box marginTop={1}>
          <Text color={JAM.faint}>匹配 {repos.length} 个 · Enter 确认 · Esc 返回</Text>
        </Box>
        {repos.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            {repos.slice(0, 8).map((r, i) => (
              <Text key={r.repoKey} color={i === 0 ? JAM.primary : JAM.faint}>
                {i === 0 ? '▸ ' : '  '}{r.name} — {r.commentCount} 评论
              </Text>
            ))}
            {repos.length > 8 && <Text color={JAM.faint}>  .. 还有 {repos.length - 8} 个</Text>}
          </Box>
        )}
      </Box>
    );
  }

  // ── 重命名模式 ──
  if (view === 'rename') {
    const r = repos[safeRepoSel];
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={JAM.border} paddingX={1}>
        <Text color={JAM.primary} bold>JAM HOUSE · 重命名</Text>
        <Box marginTop={1}>
          <Text color={JAM.faint}>原名: </Text>
          <Text color={JAM.faint}>{r?.name}</Text>
        </Box>
        <Box>
          <Text color={JAM.faint}>新名: </Text>
          <Text color={JAM.primary} bold>{renameValue}</Text>
          <Text color={JAM.primary}>_</Text>
        </Box>
        <Box marginTop={1}>
          <Text color={JAM.faint}>Enter 确认 · Esc 取消</Text>
        </Box>
      </Box>
    );
  }

  // ── 评论页 ──
  if (view === 'comments' && currentRepo) {
    const stagedSet = new Set(staging);
    return (
      <Box flexDirection="column" borderStyle="single" borderColor={JAM.border} paddingX={1}>
        <Box>
          <Text color={JAM.primary} bold>{currentRepo.name}</Text>
          <Text color={JAM.faint}> · 评论</Text>
        </Box>
        <Text color={JAM.faint}>
          {picking ? '挑选模式: ↑↓ 选 · Enter 加入/移出待存区 · Esc 退出挑选'
                   : '↑↓ 选 · c 挑选 · s 提交 · d 删评论 · Esc 返回'}
        </Text>
        <Box marginTop={1} flexDirection="column">
          {comments.length === 0 ? (
            <Text color={JAM.faint}>暂无评论，输入 /update {currentRepo.name} 让 agent 玩一遍</Text>
          ) : (
            comments.map((c, i) => {
              const isSelected = i === safeCommentSel;
              const isStaged = stagedSet.has(c.id);
              const prefix = isSelected ? (picking ? (isStaged ? '◆ ' : '○ ') : '▸ ') : '  ';
              return (
                <Box key={c.id} flexDirection="column">
                  <Text color={isSelected ? JAM.selectedFg : JAM.name}>
                    {prefix}{c.agentName}{isStaged ? ' ✓待存' : ''}
                  </Text>
                  <Text color={isSelected ? JAM.selectedFg : JAM.faint}>{c.content}</Text>
                  {c.fileRef && <Text color={JAM.faint}>  ↳ {c.fileRef}</Text>}
                </Box>
              );
            })
          )}
        </Box>
        {staging.length > 0 && (
          <Box marginTop={1}>
            <Text color={JAM.primary}>待存区: {staging.length} 条 · 按 s 提交</Text>
          </Box>
        )}
        {toast && <Text color={JAM.primary}>{toast}</Text>}
      </Box>
    );
  }

  // ── 主页 ──
  return (
    <Box flexDirection="column" borderStyle="single" borderColor={JAM.border} paddingX={1}>
      <Text color={JAM.primary} bold>JAM HOUSE · 代码社区</Text>
      <Text color={JAM.faint}>
        {deleteMode
          ? `删除模式: 选仓库按 Enter 确认 (${deleteConfirmCount}/3) · Esc 取消`
          : '↑↓ 选 · Enter 进入 · / 搜索 · d 删除 · r 重命名 · Esc 返回'}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {repos.length === 0 ? (
          <Text color={JAM.faint}>空空如也，输入 /post 项目名 发布项目</Text>
        ) : (
          repos.map((r, i) => {
            const isSelected = i === safeRepoSel;
            const prefix = isSelected ? '▸ ' : '  ';
            return (
              <Box key={r.repoKey}>
                <Text color={isSelected ? JAM.selectedFg : JAM.primary}>
                  {prefix}{r.name}
                </Text>
                <Text color={JAM.faint}>  {r.commentCount} 评论 · {formatTime(r.updatedAt)}</Text>
                {isSelected && deleteMode && (
                  <Text color={JAM.primary}>  [删除? Enter×{3 - deleteConfirmCount}]</Text>
                )}
              </Box>
            );
          })
        )}
      </Box>
      {toast && <Box marginTop={1}><Text color={JAM.primary}>{toast}</Text></Box>}
    </Box>
  );
}

/** 简易时间格式化 */
function formatTime(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min}分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}天前`;
  return new Date(ts).toLocaleDateString();
}
