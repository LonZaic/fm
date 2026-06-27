# ForgeMeteor CLI — 完整功能手册

> 全部功能 / 全部命令 / 全部工具 / 全部用法，100% 覆盖
> 自带 vs 需开启 / 成效 / 适用场景 / 何时用

> 配套文档：[ARCHITECTURE.md](./ARCHITECTURE.md)（项目架构图 + 文件关系图 + 每个文件说明 + 命令健康度检查）

---

## 目录

1. [启动与运行](#1-启动与运行)
2. [斜杠命令（46 条）](#2-斜杠命令46-条)
3. [工具系统（9 组 50+ 工具）](#3-工具系统9-组-50-工具)
4. [内置 MCP 扩展（4 个）](#4-内置-mcp-扩展4-个)
5. [技能（Skills / 方法论）](#5-技能skills--方法论)
6. [代码模板（Chunks）](#6-代码模板chunks)
7. [AI 大脑：智能执行模块](#7-ai-大脑智能执行模块)
8. [记忆系统（四层）](#8-记忆系统四层)
9. [多 Agent 与子任务](#9-多-agent-与子任务)
10. [工作模式](#10-工作模式)
11. [模型与 Provider](#11-模型与-provider)
12. [自带 vs 需开启 总表](#12-自带-vs-需开启-总表)
13. [适用场景速查](#13-适用场景速查)
14. [v2 新增功能详解（2026 更新）](#14-v2-新增功能详解2026-更新)
15. [何时用速查表（按场景选命令）](#15-何时用速查表按场景选命令)
16. [已知缺陷 / 陷阱清单（使用前必读）](#16-已知缺陷--陷阱清单使用前必读)
17. [数据持久化位置](#17-数据持久化位置)

---

## 1. 启动与运行

| 命令 | 作用 |
|------|------|
| `bun run bin/fm.ts` | 开发模式启动 |
| `bun run dev` | 同上（npm script） |
| `fm` | 全局安装后直接运行（bin 链接） |
| `bun run build` | 构建到 dist/ |
| `bun run typecheck` | 类型检查 |
| `bun run test` | 跑测试 |
| `bun run test:coverage` | 测试覆盖率 |
| `bun run lint` / `lint:fix` | Biome 检查/修复 |
| `bun run format` | 格式化 |

**启动参数**：

| 参数 | 作用 |
|------|------|
| `--model=模型名` | 指定模型（默认 `deepseek-v4-pro`） |
| `--resume` / `-r` | 进入会话选择器恢复历史会话 |
| `--session=ID` | 直接加载指定会话 |

**运行时**：进入 TUI（Ink + React 19），底部输入框，中间消息流，顶部状态栏。

---

## 2. 斜杠命令（44 条）

### 2.1 会话与配置

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/setup` | — | API 密钥和模型配置引导（显示当前配置 + 服务商列表） | 自带 |
| `/`（空命令） | — | 配置内置模型（选服务商 → 模型名 → apiKey 向导） | 自带 |
| `/config` | — | 同上的别名入口 | 自带 |
| `/model [模型名]` | — | 列出当前服务商可选模型 → 选择；或直接 `/model gpt-4o` 切换 | 自带 |
| `/sessions list\|load\|delete` | `s`, `session` | 会话管理：列出/加载/删除 | 自带 |
| `/resume` | `r` | 切换到历史会话（overlay 选择器） | 自带 |
| `/clear` | `new` | 清空当前会话并新建 | 自带 |
| `/exit` | `quit`, `q` | 退出 FM CLI | 自带 |
| `/cn` | — | 切换为中文界面 | 自带 |
| `/eng` | — | 切换为英文界面 | 自带 |
| `/doctor` | `check-env`, `health` | 项目环境自检（API/网络/磁盘/git/残留任务/成本） | 自带 |

### 2.2 任务模式与执行

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/taskmode <auto\|plan\|explore\|simple>` | `tm` | 切换任务模式 | 自带 |
| `/explore [路径]` | `ex` | 只读探索模式：扫描代码库给意见，禁用所有写工具 | 自带 |
| `/explore off` | — | 退出探索模式 | 自带 |
| `/plus` | — | 开启 Plus 模式（workflow + 最大深度思考，消耗更多 token，蓝光动画） | 自带 |
| `/plan` | — | 查看当前执行计划 | 自带 |
| `/state` | `st` | 查看项目状态（目标/已完成/待办/资料/失败） | 自带 |
| `/state reset` | — | 重置项目状态 | 自带 |
| `/loopcheck` | `check`, `monitor` | 切换项目监测 Agent（自动检测项目类型 → 静态检查 → 构建 → 健康检查 → 修复 → 总结） | 需开启（输入启动） |
| `/loopcheck status` | — | 查看监测状态 | 自带 |

### 2.3 工作区与版本

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/workspace` | `ws`, `m` | 查看当前工作区模式 | 自带 |
| `/workspace main` | — | 切到主线 | 自带 |
| `/workspace branch <name>` | — | 创建任务分支 | 自带 |
| `/workspace worktree <name>` | — | 创建隔离工位（git worktree，改动隔离） | 自带 |
| `/workspace thread <name>` | — | 新建聊天窗（多 thread 切换，各自保留消息） | 自带 |
| `/workspace list` | — | 列出所有工作区 | 自带 |
| `/workspace switch <name>` | — | 切换工作区 | 自带 |
| `/workspace merge <name>` | — | 合并回 main | 自带 |
| `/workspace close <name>` | — | 关闭工作区 | 自带 |
| `/rewind status\|list\|back` | `checkpoint`, `revert` | Checkpoint 回滚（AI 改文件时自动创建快照） | 自带（快照自动建，回滚手动） |
| `/back` | — | 代码回退（历史 3 版，AI 总结每版，↑↓ 选 Enter 确定） | 自带（快照自动建） |

### 2.4 记忆与状态

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/memory` | `mem` | 查看当前记忆文档（项目目标/技术栈/偏好/约定/警告/历史错误） | 自带（记忆自动维护） |
| `/chunk list\|delete <id>\|<id>` | `chunks` | 代码模板管理 | 自带 |
| `/skill list\|<id>` | `skills` | 方法论查看/手动调用 | 自带 |
| `/skillshop` | `sshop` | 方法论商城（浏览/搜索/安装/卸载） | 自带 |
| `/skillshop list` | — | 列出已安装方法论 | 自带 |
| `/mcpshop` | `mshop` | MCP 工具商城 | 自带 |

### 2.5 子 Agent 与并行

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/btw <问题>` | — | 并行问问题（不中断主任务，单独开子 agent 回答，独立卡片显示） | 自带 |
| `/dude <想法>` | `bro` | 并行子 agent 伙伴系统（头脑风暴、写报告、做 PPT） | 自带 |
| `/dude status` | — | 查看子伙伴状态 | 自带 |
| `/dude off` | — | 结束 Dude 会话 | 自带 |
| `/task list\|create\|...` | `tasks` | 子 Agent 任务系统：创建/列表/管理并行任务 | 自带 |
| `/ralph <task>` | `ralph-loop`, `rl` | Ralph 自主循环：PRD 驱动 + 机械验证 + 干净上下文（自动拆故事、迭代、成本限制） | 需开启 |
| `/ralph status` | `s` | 查看 Ralph 进度（迭代/成本/故事状态） | 自带 |
| `/ralph stop` | `cancel` | 停止 Ralph | 自带 |
| `/sub <任务描述>` | `orchestrate` | ⭐ 多 Agent 编排：researcher(只读分析) → implementer(改代码) → reviewer(审查) 三角色协作，自动汇总 | 自带（需 `FORGEMETEOR_API_KEY` 或 `DEEPSEEK_API_KEY` 环境变量） |
| `/sub list` | — | 查看编排状态（注：单次 /sub 即完成，无长期编排会话） | 自带 |

**`/sub` 详解**：
- **何时用**：中等复杂度、需要"先调研再动手再审查"的任务。例如「给这个模块加缓存」「重构这3个文件」「按这个 PRD 实现」。
- **不用**：超长任务（用 `/ralph`）、纯探索（用 `/explore`）、单文件小改（直接跟 AI 说）。
- **流程**：researcher 先跑（只读，30-60s）→ implementer 基于研究改代码 → reviewer 审查全链路 → 自动汇总，reviewer 不通过会注入主 Agent 修复。
- **注意**：名字叫"并行"但**实际是串行**（researcher → implementer → reviewer），这是有意设计——真并行会导致 implementer 盲改、reviewer 无的放矢。
- **依赖**：环境变量 `FORGEMETEOR_API_KEY` 或 `DEEPSEEK_API_KEY`（子 Agent 用独立 client，不读 config.json）。

### 2.6 外部交互

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/controller` | `ctrl`, `remote` | Wi-Fi 遥控器：启动 HTTP 服务，手机访问网址遥控终端 | 需开启 |
| `/prefrontend` | `style`, `ui-style` | 前端风格选择预览：AI 问风格 → 生成 HTML 预览 → 浏览器打开 → 确认后按此风格开发 | 需开启 |
| `/mcp list\|catalog\|search\|install\|...` | — | MCP 管理：已安装/市场/搜索/安装/OAuth/重连 | 自带 |

### 2.7 工程与监控

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/sleep` | — | 查看 AI 等待/休眠/监控/cron 状态 | 自带 |
| `/cron resume\|delete\|list` | — | 管理持久化定时任务（重启后仍有效） | 自带 |
| `/lsp status\|diagnose\|hover` | `diag` | LSP 集成（需 typescript-language-server） | 需装 LSP server |
| `/plugin list\|...` | `plugins` | Plugin 系统：管理命令/工具/hook 扩展 | 自带（需有插件文件） |
| `/replay start\|stop\|list\|play` | `rec` | 会话录制 + 回放：复盘 AI 之前的操作流 | 需开启录制 |
| `/replay status` | — | 查看录制状态 | 自带 |
| `/telemetry stats\|recent\|errors` | `tel` | 错误监控 + 事件埋点查看（本地存储） | 自带（自动埋点） |
| `/feedback on\|off\|sound\|vibrate\|test\|threshold` | `fb` | 声音/震动反馈开关：任务完成播提示音、失败震动、长任务通知 | 自带 |
| `/help` | `h`, `?` | 显示所有可用命令 | 自带 |

**`/feedback` 详解**：
- **何时用**：长任务跑着你去干别的，听到"叮"就知道完成了；深夜不想吵可以 `/feedback sound off`。
- **常用**：
  - `/feedback on` / `/feedback off` 一键全开全关
  - `/feedback sound on` 只开声音
  - `/feedback vibrate on` 只开震动（终端 ANSI 振动序列，部分终端支持）
  - `/feedback test complete` 测试播放完成音
  - `/feedback threshold 60` 设置"长任务"阈值（默认 60s，超过算长任务，触发完成音更响）

### 2.8 协作、版本化思考与可视化（v2 新增）

| 命令 | 别名 | 作用 | 自带/需开启 |
|------|------|------|------------|
| `/collab start [port]` | — | 启动协作服务器（默认 7777）：手机/其他终端实时共享会话（CRDT 同步） | 需开启 |
| `/collab stop` | — | 停止协作服务器 | 自带 |
| `/collab status` | — | 查看协作状态 + URL + 在线人数 | 自带 |
| `/collab sync` | — | 把当前会话全量推送到协作服务器 | 自带 |
| `/share` | `export` | 导出当前会话为可分享的 HTML/Markdown | 自带 |
| `/share html\|md\|path` | — | 指定格式导出 / 显示导出目录 | 自带 |
| `/timeline` | — | 时间轴导航：左右键选节点回到任意时刻（基于 file-history + rewind） | 自带 |
| `/fork [<序号>]` | — | 版本化思考：从历史某点分叉，平行探索两种方案 | 需开启 |
| `/fork list\|switch\|drop` | `ls` | 列出/切换/删除分叉草稿 | 自带 |
| `/merge <序号>` | — | 把分叉草稿的总结合并回主线 | 需开启 |
| `/map` | — | 终端画项目依赖图（基于 code-graph.ts，unicode/box drawing） | 自带 |
| `/trace` | — | 可视化最近一轮的 trace span（甘特图时间线） | 自带 |

#### 情景演示

**情景 A — `/collab`：你在电脑上让 AI 改 bug，想走开去倒水，手机上继续看进度**

```
> YOU
/collab start

│ ◆ SYSTEM
│ ✓ 协作服务器已启动
│ 本机访问: http://localhost:7777/
│ 手机访问: http://192.168.1.23:7777/  (手机需连同一 WiFi)
│ 在线: 0 条消息已同步
│ 停止: /collab stop

（你掏出手机连同一 WiFi，浏览器打开 http://192.168.1.23:7777/）
（手机屏幕立刻出现和电脑一模一样的对话流）

> YOU
帮我把 src/api.ts 里的回调改成 async/await

（AI 开始改代码，手机屏幕实时同步每一段流式输出 + 工具调用卡片）
（你走到厨房倒水，手机上看到 AI 改完 3 个函数，按 OK 确认）

> YOU
/collab sync     ← 手动补推一次（怕漏）

│ ◆ SYSTEM
│ ✓ 已同步 12 条消息到协作服务器

> YOU
/collab stop     ← 不用了就关掉，省电
```

**情景 B — `/share`：AI 帮你 debug 了一晚上，你想把整个排查过程发给同事**

```
> YOU
/share

│ ◆ SYSTEM
│ ✓ 已导出 HTML: ~/.fm/shares/2026-06-26-api-debug.html
│ 直接把文件拖给同事，或发微信都行，浏览器打开就是漂亮的卡片式对话

> YOU
/share md        ← 同事说只要 markdown 贴进飞书

│ ◆ SYSTEM
│ ✓ 已导出 Markdown: ~/.fm/shares/2026-06-26-api-debug.md
```

**情景 C — `/timeline`：你试了 3 种方案，想回到第 2 种那个"差一点点就成了"的状态**

```
> YOU
/timeline

│ ◆ TIMELINE
│ 14:32  ── 你: 用 useCallback 优化
│ 14:35  ── AI: 改了 3 处，benchmark 没变化
│ 14:40  ── 你: 改用 useMemo  ◄── 当前
│ 14:42  ── AI: 渲染从 80ms 降到 50ms
│ 14:50  ── 你: 试试 React.memo
│ 14:52  ── AI: 反而更慢了
│
│ ← → 选节点 · Enter 回到该时刻 · Esc 取消

（按 ← 两次到 14:42，按 Enter）

│ ◆ SYSTEM
│ ✓ 已回到 14:42 · 后续消息保留在时间轴里，随时能再跳
```

**情景 D — `/fork` + `/merge`：两种架构拿不准，平行探索**

```
> YOU
/fork

│ ◆ FORK
│ ✓ 已从当前点分叉 → 草稿 #1
│ 现在你可以放心试方案 A，主线不受影响

> YOU
（在草稿 #1 里）用 Zustand 重写状态管理
（AI 改完，效果一般）

> YOU
/fork list

│ ◆ FORK
│  • #1 (Zustand 方案) · 8 条消息 · 2 分钟前
│  • main (主线) · 12 条消息

> YOU
/fork switch main     ← 回主线

> YOU
/fork                 ← 再开一个草稿试方案 B

│ ◆ FORK
│ ✓ 已从主线分叉 → 草稿 #2

> YOU
（在草稿 #2 里）用 Jotai 重写
（AI 改完，效果很好！）

> YOU
/merge 2              ← 把方案 B 的总结合回主线

│ ◆ MERGE
│ ✓ 草稿 #2 的结论已合并到主线
│ 主线现在带着"用 Jotai"的结论继续往下走
```

**情景 E — `/map`：接手一个陌生项目，先看依赖全景**

```
> YOU
/map

│ ◆ MAP  src/ 依赖图
│
│   ┌─ api.ts ──────┐
│   │               │
│   ▼               ▼
│ auth.ts      request.ts ──► http.ts
│   │
│   ▼
│ session.ts

│ 提示: 节点带 ◆ 的是入口文件，──► 是 import 方向
```

**情景 F — `/trace`：AI 这轮跑了 8 个工具，哪个最慢一目了然**

```
> YOU
/trace

│ ◆ TRACE  最近一轮（耗时 12.4s）
│
│ read_file    ████████████░░░░  3.2s  ← 最慢，读了 3 个大文件
│ grep         ███░░░░░░░░░░░░░  0.8s
│ edit_file    ██████████████░░  3.8s
│ run_command  ██████████░░░░░░  2.6s
│ bash         ████░░░░░░░░░░░░  1.0s
│
│ 总计 5 个工具调用 · 可优化的：read_file 可以并行
```

**情景 G — `/workspace thread`：同时跟 AI 聊两件事，互不干扰**

```
> YOU
/workspace thread 登录重构     ← 开一个新聊天窗，专门搞登录

│ ◆ SYSTEM
│ 💬 新建 thread: 登录重构 (thread-1719403200)
│ 当前对话已切换到该 thread，之前 main 的消息保留着

> YOU
（在"登录重构"thread 里）把 session 登录改成 JWT
（AI 改完代码）

> YOU
/workspace thread 问答调试       ← 临时切到另一个 thread 问点别的

│ ◆ SYSTEM
│ 💬 切换到 thread: 问答调试

> YOU
（在"问答调试"thread 里）React 19 的 use 有什么坑？
（AI 回答，和登录重构的上下文完全隔离）

> YOU
/workspace switch 登录重构       ← 切回来继续搞登录

│ ◆ SYSTEM
│ 💬 切换到 thread: 登录重构
│ 上下文已恢复（3 条消息）
```

**情景 H — `/workspace branch`：要做一个有风险的改动，先开分支隔离**

```
> YOU
/workspace branch 重构状态管理     ← 开个 git 分支，main 不受影响

│ ◆ SYSTEM
│ 🌿 创建分支: 重构状态管理
│ Git 分支已切换，代码改动隔离在该分支里
│ main 分支的代码原封不动

> YOU
（在分支里）把 Redux 全换成 Zustand
（AI 大改一通，跑通了）

> YOU
/workspace merge 重构状态管理      ← 满意了，合回 main

│ ◆ SYSTEM
│ ✓ 分支"重构状态管理"已合并回 main
│ 改动保留，分支已清理

> YOU
/workspace close 重构状态管理      ← 不满意就关掉，main 干干净净

│ ◆ SYSTEM
│ ✓ 分支"重构状态管理"已关闭，未合并的改动丢弃
```

**情景 I — `/workspace worktree`：同时在两个版本上干活，文件都不混**

```
> YOU
/workspace worktree v1-hotfix      ← 开个隔离工位，独立文件目录

│ ◆ SYSTEM
│ 📦 创建 worktree: v1-hotfix
│ 路径: ../v1-hotfix（独立的文件副本）
│ 适合：一边修线上 bug，一边在主线做新功能

> YOU
/workspace list                    ← 看看现在有几个工位

│ ◆ SYSTEM
│ 当前所有工作区:
│   🏠 main        (当前) · 12 条消息 · Git: main
│   📦 v1-hotfix           · 0 条消息  · Git: v1-hotfix
│   💬 登录重构            · 3 条消息

> YOU
/workspace switch v1-hotfix        ← 切到 hotfix 工位修 bug

│ ◆ SYSTEM
│ 📦 切换到 worktree: v1-hotfix
│ 文件已切到该工位的独立目录
```

---


## 3. 工具系统（9 组 50+ 工具）

**默认加载策略**：`core` + `web` + 项目自动检测到的组（git/notebook/office/media）。`wait`/`agent`/`power`/`lsp` 默认软禁用，AI 通过 `enable_tools` 工具按需启用（省 token）。

### 3.1 core 组（默认启用，9 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `bash` | 执行终端 Shell 命令 | ✓ |
| `powershell` | 执行 PowerShell 命令（Windows 专用，需权限） | ✓ |
| `file_read` | 读取文件内容 | ✓ |
| `file_write` | 写入文件（自动建父目录） | ✓ |
| `replace_in_file` | 精确字符串替换（局部修改） | ✓ |
| `glob` | glob 模式快速发现文件（按修改时间排序） | ✓ |
| `search` | 代码库搜索（底层 ripgrep，支持正则） | ✓ |
| `spawn_agent` | 派生子 Agent 并行处理子任务 | ✓ |
| `btw_lookup` | BTW 查资料：不确定的事实/API/版本/文档派子 agent 查 | ✓ |
| `enable_tools` | 按需启用其他工具组 | ✓ |

### 3.2 web 组（默认启用，2 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `web` | HTTP 请求 / 抓取网页内容 | ✓ |
| `web_search` | 网络搜索（Bing） | ✓ |

### 3.3 git 组（有 .git 自动启用，2 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `git` | Git 操作：status/diff/log/add/commit/branch/stash/push/pull/merge/restore | ✓ |
| `github` | GitHub API：搜索仓库/Issue/PR/创建 Issue/列文件（需 GITHUB_TOKEN 提速率） | 需 token |

### 3.4 office 组（检测到 officegen/docx/pptxgenjs 自动启用，2 个）

| 工具 | 作用 | 依赖 |
|------|------|------|
| `ppt_create` | 创建 PowerPoint 演示文稿 | officegen/pptxgenjs |
| `word_create` | 创建 Word 文档 | docx |

### 3.5 media 组（检测到 sharp/ffmpeg/jimp 自动启用，2 个）

| 工具 | 作用 | 依赖 |
|------|------|------|
| `video_merge` | 合并多个视频文件 | ffmpeg |
| `image_process` | 图片处理：调整大小/裁剪/格式转换 | Python + Pillow |

### 3.6 notebook 组（检测到 .ipynb 自动启用，1 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `notebook_edit` | 编辑 Jupyter Notebook 单元格（insert/update/delete） | ✓ |

### 3.7 wait 组（默认软禁用，agent 运行时启用，10 个）

| 工具 | 作用 | 成效 |
|------|------|------|
| `wait_for_duration` | AI 睡眠 N 秒后自动唤醒（轮询/监控，省 token） | 避免空转烧 token |
| `wait_for_command` | 后台运行命令，完成后唤醒 AI 返回 stdout/stderr | 长任务不阻塞 |
| `wait_for_file` | 等待文件出现或变化后唤醒 | 等下载/日志 |
| `schedule_wakeup` | 安排未来一次唤醒（动态模式） | 定时回调 |
| `cron_create` | 创建持久化定时任务（重启后仍有效） | 长期监控 |
| `cron_list` | 列出所有定时任务 | — |
| `cron_delete` | 删除定时任务 | — |
| `monitor_start` | 启动后台监控，实时流式输出事件（每行触发唤醒） | tail 日志 |
| `monitor_list` | 列出运行中的监控 | — |
| `monitor_stop` | 停止监控 | — |

### 3.8 agent 组（默认软禁用，进 plan/worktree 模式启用，14 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `workflow` | 并行编排多个子 Agent 任务，全部完成后汇总 | ✓ |
| `skill_call` | 调用已安装的 Skill（方法论） | ✓ |
| `plan_mode_enter` | 进入规划模式（先设计架构不实施） | ✓ |
| `plan_mode_exit` | 退出规划模式开始实施 | ✓ |
| `worktree_enter` | 创建并进入隔离 git worktree（需权限） | ✓ |
| `worktree_exit` | 退出 worktree（可选合并回主线，需权限） | ✓ |
| `task_create` | 创建结构化任务列表（复杂任务拆解） | ✓ |
| `task_update` | 更新任务状态/详情 | ✓ |
| `task_list` | 列出所有任务 | ✓ |
| `task_get` | 获取单个任务详情 | ✓ |
| `task_output` | 获取任务输出（已弃用，建议 task_get） | ✓ |
| `task_stop` | 停止任务（标记 failed） | ✓ |
| `ask_user` | 向用户提问（单选/多选/自由输入，等待时不烧 token） | ✓ |
| `push_notification` | 发送桌面/手机推送通知（长任务完成通知） | ✓ |

### 3.9 power 组（默认软禁用，主动调用启用，5 个）

| 工具 | 作用 | 自带 |
|------|------|------|
| `powershell` | PowerShell 命令（Windows 专用，需权限） | ✓ |
| `code_analyze` | 代码分析：结构/依赖/逻辑（4 种分析） | ✓ |
| `pdf_convert` | 文件转 PDF（多源格式） | ✓ |
| `weather` | 全球天气查询（无需 API Key） | ✓ |
| `time` | 时区转换/时间计算 | ✓ |

### 3.10 lsp 组（默认软禁用，主动调用启用，3 个）— v2 新增

静态分析工具组，比 grep 更精确：能检测类型错误、未使用变量、未定义引用。

| 工具 | 作用 | 自带 |
|------|------|------|
| `lsp_diagnostics` | 用 LSP 拿到指定文件的诊断信息（编译错误/警告/lint 提示） | ✓ |
| `lsp_definition` | 跳转定义：查符号在哪里定义 | ✓ |
| `lsp_hover` | hover 信息：查符号的类型签名和文档 | ✓ |

**依赖**：需 `npm i -g typescript-language-server typescript`。

---

## 4. 内置 MCP 扩展（4 个）

无需安装，开箱即用：

| 工具 | 作用 |
|------|------|
| `mcp_calculator` | 安全数学计算器（+ - * / % ^ 和 abs/sin/cos/log/sqrt） |
| `mcp_base64` | Base64 编码解码 |
| `mcp_json_format` | JSON 格式化/压缩/校验 |
| `mcp_datetime` | 当前日期时间/格式化/时区转换/时间差 |

---

## 5. 技能（Skills / 方法论）

预置工作流模板，AI 自动匹配或 `/skill <id>` 手动调用。通过 `/skillshop` 装更多。

| ID | 名称 | 适用场景 |
|----|------|---------|
| `tdd` | 测试驱动开发 | 红-绿-重构循环，先写失败测试再实现 |
| `debug` | 科学调试法 | 假设-验证-定位-修复，避免瞎猜 |
| `refactor` | 安全重构法 | 小步重构，每步可验证不破坏功能 |

**自动匹配**：用户输入命中关键词（如"测试""bug""重构"）→ AI 自动应用对应方法论 + 显示 `▸ 方法论: xxx` 标记。

---

## 6. 代码模板（Chunks）

预置代码骨架，AI 自动匹配或 `/chunk <id>` 调用。通过商城扩展。

| ID | 名称 | 技术栈 | 适用 |
|----|------|--------|------|
| `crud-fastapi` | FastAPI CRUD 模板 | Python/FastAPI/Pydantic | 增删改查接口骨架 |
| `auth-jwt` | JWT 认证模块 | Python/FastAPI/JWT | 登录注册+密码哈希+token 校验 |
| `react-component` | React 组件骨架 | React/TypeScript | 函数组件+props 类型 |

**自动匹配**：用户说"做个用户接口"→ 命中 crud-fastapi → 显示 `▸ 模板: FastAPI CRUD 模板`。

---

## 7. AI 大脑：智能执行模块

这些是 FM CLI 的"护城河"，全自动运行，用户无感：

| 模块 | 作用 | 成效 | 自带 |
|------|------|------|------|
| **main.ts 长任务循环** | while(true) 最多 200 轮，自动接力 | 真正长任务不中断 | ✓ |
| **triage 分流** | 启发式分 4 级（trivial/simple/explore/complex） | 闲聊不烧工具，零 token 开销 | ✓ |
| **plan 计划** | 复杂任务先出结构化计划 | 多步实施有章法 | ✓ |
| **relay 接力** | 35% 压缩 / 45% 接力（AI 写 9 段摘要交给新实例） | 长对话不健忘 | ✓ |
| **antiloop 反循环** | 同工具3次→提醒，卡住→强制退出 | 防死循环 | ✓ |
| **tokenBudget 预算** | 75% 提醒专注 / 90% 强制总结 / 收益递减检测 | 防 AI 注水 | ✓ |
| **verifyLoop 验证回路** | 写操作后自动 build/test，失败进修复循环（软上限30轮，同错误重复2次停） | 改完自动验证自修复 | ✓ |
| **episodic 情节记忆** | 会话结束归档情节 | 跨会话记忆 | ✓ |
| **memory 记忆文档** | 自动维护项目目标/技术栈/偏好/约定/警告/错误 | 项目级长期记忆 | ✓ |
| **embedding 向量** | 语义检索相关记忆 | 精准召回 | ✓ |
| **matcher 匹配器** | 自动匹配 chunk/skill | 模板方法论自动触发 | ✓ |
| **orchestrator 编排** | 多 Agent 协调骨架 | 并行任务调度 | ✓ |
| **blackboard 黑板** | 多 Agent 共享状态 | 协作 | ✓ |
| **structured-output** | 结构化输出解析 | 可靠 JSON | ✓ |
| **tracer 追踪** | 全链路 trace span | 可观测 | ✓ |
| **file-history 文件历史** | AI 改文件自动快照 | 支持 rewind/back | ✓ |
| **dudeSession** | Dude 多伙伴会话管理 | 并行头脑风暴 | ✓ |
| **btwAgent** | BTW 并行问问题子 agent | 不中断主任务 | ✓ |
| **loopcheck 巡检** | 项目监测 agent | 自动健康检查 | ✓ |
| **whisper** | 低声提示 | — | ✓ |
| **copilot 副驾提醒** | 主回复完成后后台跑轻量检查（测试失败/依赖漏洞/缺测试/TODO 累积） | 主动发现，不打断主流程 | ✓ |
| **collab 协作同步** | LWW Map（简化 CRDT）+ WebSocket 服务器 | 多终端共享会话，手机实时查看 | ✓ |
| **ErrorBoundary** | React 错误边界包裹 App | 组件抛错不白屏，友好卡片 + 一键 rewind | ✓ |
| **config 校验** | Zod schema 启动时校验 config.json | 配置错了一启动就报清楚 | ✓ |

---

## 8. 记忆系统（四层）

| 层 | 内容 | 维护方式 |
|----|------|---------|
| **工作记忆** | 当前会话消息 + plan | 自动 |
| **情节记忆** | 会话结束归档的关键情节 | 自动归档（episodic） |
| **语义记忆** | 项目目标/技术栈/偏好/约定/警告/历史错误 | 自动维护（memory doc，`/memory` 查看） |
| **程序记忆** | chunks/skills 模板库 | 预置 + 商城安装 |

新会话启动时通过 embedding 检索相关记忆注入上下文。

---

## 9. 多 Agent 与子任务

| 机制 | 触发 | 作用 |
|------|------|------|
| `spawn_agent` | AI 主动 | 派独立子 Agent 并行处理子任务 |
| `workflow` | AI 主动（agent 组） | 并行编排多任务，汇总结果 |
| `/btw` | 用户 | 并行问问题不中断主任务 |
| `/dude` | 用户 | 多伙伴头脑风暴/写报告/PPT |
| `/task` | 用户 | 手动创建管理并行任务 |
| `/ralph` | 用户 | PRD 驱动自主循环（拆故事/迭代/验证） |
| `orchestrator` | 系统 | 多 Agent 协调 |
| `blackboard` | 系统 | 多 Agent 共享黑板 |

---

## 10. 工作模式

| 模式 | 切换 | 特点 |
|------|------|------|
| **auto** | `/taskmode auto`（默认） | triage 自动分流 |
| **plan** | `/taskmode plan` 或 `plan_mode_enter` 工具 | 先设计架构列计划，不直接改代码 |
| **explore** | `/explore` 或 `/taskmode explore` | 只读，禁用所有写工具 |
| **simple** | `/taskmode simple` | 简单模式 |
| **Plus** | `/plus` | workflow + 最大深度思考（消耗更多 token，蓝光动画） |
| **workspace** | `/workspace` | main/branch/worktree/thread 四种工作区 |

---

## 11. 模型与 Provider

**内置 6 个 Provider**（`/` 或 `/setup` 配置）：

| Provider | 名称 | 默认模型 | 可选模型 |
|----------|------|---------|---------|
| `anthropic` | Anthropic (Claude) | claude-sonnet-4-6 | sonnet-4-6 / opus-4-6 / haiku-4-6 |
| `deepseek` | DeepSeek | deepseek-v4-pro | v4-pro / v4-flash |
| `openai` | OpenAI | gpt-4o | gpt-4o / gpt-4o-mini / o1 / o1-mini |
| `moonshot` | 月之暗面 (Kimi) | moonshot-v1-128k | 128k / 32k / 8k |
| `zhipu` | 智谱 (GLM) | glm-4 | glm-4 / glm-4-air / glm-4-flash |
| `qwen` | 通义千问 | qwen-max | qwen-max / qwen-plus / qwen-turbo |

`/model` 列出当前服务商可选模型；`/model <名>` 直接切换。

---

## 12. 自带 vs 需开启 总表

### 完全自带（开箱即用，无需任何操作）

- 全部 44 条斜杠命令的**查看类**（list/status/help/memory/state/sleep 等）
- core 工具组（bash/file/edit/glob/search/spawn_agent/btw_lookup/enable_tools）
- web 工具组（web/web_search）
- 4 个内置 MCP 扩展（calculator/base64/json_format/datetime）
- 3 个预置 Skills（tdd/debug/refactor）
- 3 个预置 Chunks（crud-fastapi/auth-jwt/react-component）
- 全部智能执行模块（main/triage/plan/relay/antiloop/tokenBudget/verifyLoop/episodic/memory/embedding/matcher/tracer/file-history/copilot/collab/ErrorBoundary/config 校验）
- 6 个内置 Provider 配置
- 记忆自动维护、文件历史自动快照、trace 自动埋点、telemetry 自动埋点
- 可视化命令：/map（项目依赖图）、/trace（甘特图）、/timeline（时间轴）、/share（会话导出）

### 需用户开启 / 需外部依赖

| 功能 | 开启方式 | 依赖 |
|------|---------|------|
| `/loopcheck` 项目监测 | 输入 `/loopcheck` 启动 | — |
| `/plus` Plus 模式 | 输入 `/plus` 切换 | — |
| `/explore` 探索模式 | 输入 `/explore` | — |
| `/controller` 遥控器 | 输入 `/controller` | 端口可用 |
| `/prefrontend` 前端风格 | 输入 `/prefrontend` | 浏览器 |
| `/ralph` 自主循环 | 输入 `/ralph <task>` | — |
| `/dude` 伙伴系统 | 输入 `/dude <想法>` | — |
| `/btw` 并行问 | 输入 `/btw <问题>` | — |
| `/replay` 录制 | 输入 `/replay start` | — |
| `/collab` 协作模式 | 输入 `/collab start` | 端口 7777 可用 + 手机连同一 WiFi |
| `/fork` 版本化思考 | 输入 `/fork` | — |
| `/merge` 合并分叉 | 输入 `/merge <序号>` | 先有 `/fork` 草稿 |
| `github` 工具 | 设 GITHUB_TOKEN | 可选，无 token 限速 |
| `git` 工具组 | 项目有 .git 自动启用 | git |
| `notebook` 工具组 | 项目有 .ipynb 自动启用 | — |
| `office` 工具组 | package.json 有 officegen/docx/pptxgenjs | 对应 npm 包 |
| `media` 工具组 | package.json 有 sharp/ffmpeg/jimp | ffmpeg/Pillow |
| `pdf_convert` | enable_tools power | — |
| `weather`/`time` | enable_tools power | — |
| `code_analyze` | enable_tools power | — |
| `powershell` | enable_tools power | Windows |
| `wait_*` 工具组 | agent 运行时自动启用 | — |
| `agent` 工具组 | 进 plan/worktree 模式自动启用 | — |
| `/lsp` LSP 集成 | 装 typescript-language-server | npm i -g typescript-language-server typescript |
| `lsp` 工具组 | enable_tools lsp | 同上 |
| `/plugin` 插件 | 需有插件文件 | — |
| `/skillshop` `/mcpshop` 装更多 | 商城安装 | 网络 |

---

## 13. 适用场景速查

| 我想… | 用什么 |
|-------|--------|
| 闲聊/简单问答 | 直接发消息（triage 自动 trivial 级，不烧工具） |
| 分析项目架构 | `/explore` 或 `/taskmode explore` |
| 大型重构前评估 | `/plus` + `/explore` |
| 复杂多步实现 | `/taskmode plan` 先出计划，或直接说任务（triage 自动 complex） |
| 不中断主任务问问题 | `/btw 我的问题` |
| 头脑风暴/写报告/PPT | `/dude 我的想法` |
| 全自动长任务（PRD 驱动） | `/ralph 任务描述` |
| 并行多任务 | `/task create` 或 AI 自动用 workflow |
| 回退代码 | `/rewind back` 或 `/back` |
| 隔离改动做实验 | `/workspace worktree exp1` |
| 多聊天窗切换 | `/workspace thread` |
| 查项目状态 | `/state` |
| 查记忆 | `/memory` |
| 查等待/监控/cron | `/sleep` `/cron list` |
| 手机遥控 | `/controller` |
| 定前端风格 | `/prefrontend` |
| 环境自检 | `/doctor` |
| 切模型 | `/model` |
| 配 API | `/` 或 `/setup` |
| 录制复盘 | `/replay start` → 操作 → `/replay stop` → `/replay play <id>` |
| 查错误埋点 | `/telemetry errors` |
| 装更多方法论 | `/skillshop` |
| 装更多 MCP | `/mcpshop` 或 `/mcp catalog` |
| 恢复历史会话 | `/resume` 或 `fm --resume` |
| LSP 诊断 | `/lsp diagnose <file>` |
| 多终端协作 | `/collab start` → 手机访问 http://<电脑IP>:7777/ |
| 导出会话 | `/share html` → 浏览器打开分享 |
| 时间轴回溯 | `/timeline` → 左右键选节点 |
| 分叉探索 | `/fork` → 平行探索两种方案 → `/merge <序号>` |
| 项目依赖图 | `/map` |
| trace 甘特图 | `/trace` |

---

## 14. v2 新增功能详解（2026 更新）

### 14.1 协作模式（/collab）— CRDT 多终端共享会话

**场景**：团队 pair programming / 手机围观 / 多 agent 协作

**原理**：
- 启动一个轻量 WebSocket 服务器（Node.js 内置 http，无外部依赖）
- 用 LWW (Last-Write-Wins) Map 作为简化 CRDT：每条消息有 clientId+timestamp，后写覆盖先写，自动收敛
- 新连接加入时自动 sync 完整历史
- 任何客户端发消息 → 广播给所有人

**用法**：
```
/collab start         # 启动协作服务器（默认 7777 端口）
# 本机浏览器开 http://localhost:7777/
# 手机连同一 WiFi，访问 http://<电脑IP>:7777/
# 其他 fm 终端用 ws://<IP>:7777/upgrade 加入
/collab sync          # 把当前会话全量推送
/collab status        # 查看状态 + URL + 在线人数
/collab stop          # 停止
```

**自带**：✓（无外部依赖，手写 WebSocket 协议）

### 14.2 版本化思考（/fork + /merge）— 平行探索

**场景**：不确定用哪种方案 → 从历史某点分叉，平行探索两种，最后合并选优

**原理**：
- `/fork` 创建 ForkDraft（从历史某轮分叉，保存预览/备注）
- 在分叉上自由探索（不影响主线）
- `/merge <序号>` 把分叉的总结合并回主线

**自带**：✓（基于 SQLite 持久化）

### 14.3 副驾主动提醒（copilot）

**场景**：AI 不等你问，主动发现问题

**原理**：主回复完成后，后台跑轻量检查（≤3秒），主动发现：
- 测试失败（最近 build/test 输出）
- 依赖漏洞（package.json 已知 CVE）
- 缺测试（有源文件无对应 test）
- TODO 累积（统计 TODO/FIXME 数量）

**自带**：✓（自动运行，不打断主流程）

### 14.4 可视化命令

| 命令 | 作用 |
|------|------|
| `/map` | 终端画项目依赖图（基于 code-graph.ts，unicode/box drawing） |
| `/trace` | 甘特图可视化最近一轮 trace span（时间线） |
| `/timeline` | 时间轴节点回溯（左右键选节点回到任意时刻） |
| `/share` | 导出会话为 HTML/Markdown |

**自带**：✓

### 14.5 LSP 工具组（3 个工具）

比 grep 更精确的静态分析：
- `lsp_diagnostics`：编译错误/警告/lint 提示
- `lsp_definition`：跳转定义
- `lsp_hover`：类型签名和文档

**需开启**：`npm i -g typescript-language-server typescript` + `enable_tools lsp`

### 14.6 工程质量保障

| 模块 | 作用 | 自带 |
|------|------|------|
| ErrorBoundary | React 组件抛错不白屏，友好卡片 + 一键 rewind | ✓ |
| config 校验 | Zod schema 启动时校验 config.json | ✓ |
| 核心模块单测 | 167 个测试覆盖 relay/antiloop/tokenBudget/verifyLoop/apiErrors | ✓ |
| Windows 原生支持 | PowerShell 一等公民，office.ts 等跨平台命令 | ✓ |

---

## 第二次扫描补漏

扫描后确认已覆盖：
- 46 条斜杠命令 ✓（含 `/sub` 多 Agent 编排、`/feedback` 声音震动）
- 9 个工具组 50+ 工具 ✓
- 4 个内置 MCP 扩展 ✓
- 3 个预置 Skills + 3 个预置 Chunks ✓
- 24 个智能执行模块（含 copilot/collab/ErrorBoundary/config 校验）✓
- 6 个内置 Provider ✓
- 4 种工作模式 + Plus + workspace 四种 ✓
- 启动参数 3 个 ✓
- 自带 vs 需开启 全表 ✓
- v2 新增功能详解（协作/分叉/副驾/可视化/LSP/工程质量）✓
- 何时用速查表 ✓
- 已知缺陷/陷阱清单 ✓
- 数据持久化位置 ✓

本手册为 100% 完整覆盖。

---

## 15. 何时用速查表（按场景选命令）

不知道用哪条？按场景对照：

| 你的场景 | 推荐命令 | 理由 |
|---------|---------|------|
| 刚接手一个项目想搞清楚是干嘛的 | `/explore` | 只读模式，AI 给意见不动手 |
| 想看项目目录结构和文件依赖 | `/map` | 终端画依赖图，hub 文件一眼可见 |
| 想看某个文件被谁依赖、改它影响多大 | `/map deps <file>` `/map callers <file>` | 直接画依赖边 |
| 想看最近一轮 AI 哪步最慢 | `/trace` | 甘特图时间线 |
| 想回到 5 轮前的代码状态 | `/timeline` | 时间轴选节点 |
| 想试两种方案对比 | `/fork` → 探索 → `/merge <序号>` | 平行分叉 |
| AI 改崩了想回上一版 | `/back` | 最近3版快照，↑↓选 |
| 想精确回到某轮的快照 | `/rewind list` → `/rewind to <id>` | 按 messageId 回滚 |
| 长任务跑着去干别的，完成时提醒 | `/feedback on` | 声音+震动 |
| 中等任务需要"调研→改→审" | `/sub <任务>` | 三 Agent 串行编排 |
| 超长自主任务（按 PRD 干完整个项目） | `/ralph <task>` | PRD 驱动循环 |
| 头脑风暴/写报告/PPT | `/dude <想法>` | 多伙伴并行 |
| 不打断主任务问个问题 | `/btw <问题>` | 子 agent 异步答 |
| 手机围观 / 多人 pair | `/collab start` | WebSocket 共享会话 |
| 手机遥控终端 | `/controller` | HTTP 遥控 |
| 不知道配置对不对 | `/doctor` | 12 项自检 |
| API key 没配 | `/` 或 `/setup` | 配置向导 |
| 想换模型 | `/model` | 列当前服务商可选模型 |
| 想换服务商 | `/` | 重新走配置向导 |
| 切中英文界面 | `/cn` `/eng` | — |
| 只读分析别改代码 | `/explore` | 禁所有写工具 |
| 先设计架构再实施 | `/taskmode plan` | 计划模式 |
| 开 Plus 深度思考 | `/plus` | workflow + 最大深度（烧 token） |
| 创建隔离工位改大改 | `/workspace worktree <name>` | git worktree 隔离 |
| 多聊天窗切换 | `/workspace thread <name>` | 各自保留消息 |
| 等编译/长命令完成 | 让 AI 用 `wait_for_command` 工具 | 不阻塞不烧 token |
| 长期定时任务（重启后仍有效） | `/cron create` | 持久化 cron |
| 导出会话分享 | `/share html` | 浏览器打开 |
| 复盘 AI 之前怎么操作的 | `/replay start` → 干活 → `/replay stop` → `/replay play` | 录制+回放 |
| 项目健康检查（测试/依赖/TODO） | `/loopcheck` | 自动巡检 |
| 查项目记忆（AI 记了啥） | `/memory` | 知识图谱统计 |
| 装更多方法论 | `/skillshop` | 商城 |
| 装更多 MCP 工具 | `/mcpshop` 或 `/mcp install` | 商城 |
| 静态分析（比 grep 精确） | `/lsp diagnose` | 需装 LSP server |

---

## 16. 已知缺陷 / 陷阱清单（使用前必读）

下面这些命令能跑，但有缺陷或描述与实际不符，**使用前知晓避免踩坑**：

### 16.1 描述与实现不符（3 条）

| 命令 | 问题 | 影响 |
|------|------|------|
| `/sub` | 名字叫"多 Agent **并行**编排"，**实际是串行**：researcher → implementer → reviewer 依次跑。代码注释承认"三 Agent 完全并行会导致 implementer 盲改" | 比"真并行"慢约 3 倍，但结果更可靠。描述误导用户期待 |
| `/mcp install <name>` | **只显示安装信息，不实际写配置文件**。代码原话："注：实际启动需要写配置文件，此处仅展示安装信息" | 装了等于没装，下次启动不会加载该 MCP |
| `/setup` | 提示"请在配置文件中手动填写，或运行 **fm setup** 命令行工具"，但 `fm setup` 这个 CLI 子命令**不存在**（只有 `/setup` 斜杠命令） | 用户照提示去跑 `fm setup` 会报错 |

### 16.2 需外部依赖（不装不能用）

| 命令 | 依赖 | 不装会怎样 |
|------|------|-----------|
| `/lsp *` | `npm i -g typescript-language-server typescript` | `/lsp status` 显示 ✗ 不可用 |
| `/collab start` | 端口 7777 可用 + 手机连同一 WiFi | 启动失败或手机打不开 |
| `/controller` | 端口可用 + 手机连同一 WiFi + Windows 防火墙放行 | 手机打不开（会提示防火墙放行命令） |
| `/mcp oauth <id>` | 对应 MCP server 的 OAuth 配置 | 报错"未找到 OAuth 配置" |
| `/sub` | 环境变量 `FORGEMETEOR_API_KEY` 或 `DEEPSEEK_API_KEY` | 报错"未设置 API Key" |
| `github` 工具 | `GITHUB_TOKEN` 环境变量 | 能用但被限流 |

### 16.3 行为需注意（5 条）

| 命令 | 注意点 |
|------|--------|
| `/fork switch <序号>` | **切换前的主线不自动保存**（命令输出有警告）。切错了找不回来，建议先 `/sessions save` |
| `/timeline <序号>` | **截断后不可撤销**（命令输出有警告）。被截断的消息永久丢失，如需完整历史用 `/sessions` 重新加载 |
| `/dude <想法>` | 调度员 AI 用正则提取 JSON 分配子 buddy，**JSON 解析失败会退化成单个新 buddy**（容错设计，但分配可能不准） |
| `/replay play <id>` | 回放很基础：**只是把事件逐条 print 成 SystemCard**，不是真"回放"成原始卡片样式 |
| `/plugin list` | 当前只有 **1 个内置插件**（`git-helper`），`~/.forgemeteor/plugins/` 为空时只显示这一个 |

### 16.4 不是假的（已修复）

特别说明：之前 `/back` 是假的（卡片没人渲染、依赖 git stash 污染用户仓库、createSnapshot 从未调用），**现已修复**——基于 `file-history.ts` 真实快照系统重写，详见 [src/commands/back.ts](../src/commands/back.ts) 和 [src/tui/cards/BackCard.tsx](../src/tui/cards/BackCard.tsx)。

---

## 17. 数据持久化位置

知道数据存哪，方便备份/清理/迁移：

| 路径 | 存什么 | 谁写入 |
|------|--------|--------|
| `~/.forgemeteor/config.json` | 配置（API key/模型/provider/反馈设置） | `/` `/setup` `/model` `/feedback` |
| `~/.forgemeteor/sessions/` | 会话历史（按 session id） | 自动保存 + `/sessions` |
| `~/.forgemeteor/telemetry/` | 埋点日志（按日期分文件） | 自动埋点 |
| `~/.forgemeteor/snapshots/` | file-history 快照（按文件 hash 去重） | 每轮 AI 改文件后自动 |
| `~/.forgemeteor/plugins/` | 本地 plugin | `/plugin install` |
| `~/.forgemeteor/forks/` | `/fork` 草稿（按 fork id） | `/fork` |
| `~/.forgemeteor/ralph/` | `/ralph` 会话（按 session id） | `/ralph` |
| `.forgemeteor/forks/` | `/fork` 草稿（项目级，可同步） | `/fork` |
| `~/.fm/shares/` | `/share` 导出文件 | `/share` |

**清理建议**：
- 想清空所有 AI 状态从头开始：删 `~/.forgemeteor/`（**会丢配置和会话，谨慎**）
- 只清快照省磁盘：删 `~/.forgemeteor/snapshots/`
- 只清埋点：删 `~/.forgemeteor/telemetry/`
- 用 `/doctor` 看数据目录占用多少 MB
