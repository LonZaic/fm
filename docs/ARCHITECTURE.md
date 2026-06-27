# ForgeMeteor CLI — 项目架构与文件关系图

> 本文用一张图 + 一张关系图 + 每个文件说明，把 fm-cli 的全部代码组织讲清楚。
> 配合 [FULL_FEATURE_GUIDE.md](./FULL_FEATURE_GUIDE.md)（功能说明书）一起看。
> - 架构图：看「项目长什么样」
> - 关系图：看「谁调用谁」
> - 文件说明：看「这个文件干嘛的」

---

## 目录

1. [项目架构总览图](#1-项目架构总览图)
2. [目录与文件说明（全）](#2-目录与文件说明全)
3. [文件关系图（谁调用谁）](#3-文件关系图谁调用谁)
4. [命令健康度检查（哪些有问题）](#4-命令健康度检查哪些有问题)

---

## 1. 项目架构总览图

```
fm-cli/
├── bin/                        ← 入口：启动 TUI
│   └── fm.ts                   ← 解析 --model/--resume/--session，渲染 <App>
│
├── docs/                       ← 文档
│   ├── ARCHITECTURE.md         ← 本文（架构 + 关系图）
│   └── FULL_FEATURE_GUIDE.md   ← 功能说明书（每条命令/工具/模块）
│
├── src/
│   ├── commands/               ← 斜杠命令（46 条，每条一个文件）
│   │   ├── index.ts            ← 命令注册表（统一导出 commands 数组）
│   │   └── *.ts                ← 每个命令的实现
│   │
│   ├── core/                   ← 核心引擎（与 UI 无关）
│   │   ├── agent/              ← AI 大脑（22 个智能模块）
│   │   │   ├── main.ts         ← ⭐ 长任务循环（while 200 轮）
│   │   │   ├── triage.ts       ← 任务分流（trivial/simple/explore/complex）
│   │   │   ├── plan.ts         ← 计划生成
│   │   │   ├── relay.ts        ← 上下文接力（35%压缩/45%接力）
│   │   │   ├── antiloop.ts     ← 反死循环（同工具3次告警）
│   │   │   ├── tokenBudget.ts  ← token 预算（75%/90% 阈值）
│   │   │   ├── verifyLoop.ts   ← 自动验证（build/test 失败进修复循环）
│   │   │   ├── memory.ts       ← 项目记忆文档维护
│   │   │   ├── episodic.ts     ← 情节记忆归档
│   │   │   ├── embedding.ts    ← 向量检索
│   │   │   ├── matcher.ts      ← chunk/skill 自动匹配
│   │   │   ├── orchestrator.ts ← 多 Agent 编排
│   │   │   ├── blackboard.ts   ← 多 Agent 共享黑板
│   │   │   ├── structured-output.ts ← 可靠 JSON 解析
│   │   │   ├── tracer.ts       ← 全链路 trace span
│   │   │   ├── file-history.ts ← ⭐ 文件快照（/rewind /back 数据源）
│   │   │   ├── behaviorLearner.ts ← 行为学习（重复模式存为 skill）
│   │   │   ├── knowledgeGraph.ts ← 跨会话知识图谱
│   │   │   ├── dudeSession.ts  ← /dude 多伙伴会话
│   │   │   ├── btwAgent.ts     ← /btw 并行问问题
│   │   │   ├── loopcheck.ts    ← /loopcheck 巡检
│   │   │   ├── whisper.ts      ← 低声提示
│   │   │   └── imageInput.ts   ← 图片输入处理
│   │   │
│   │   ├── tools/              ← 工具系统（9 组 50+ 工具）
│   │   │   ├── index.ts        ← 工具注册表 + getAllToolDefs
│   │   │   ├── safety.ts       ← 危险命令检测
│   │   │   ├── bash.ts, file.ts, edit.ts, glob.ts, search.ts  ← core 组
│   │   │   ├── git.ts, github.ts                              ← git 组
│   │   │   ├── web.ts, web_search.ts, btw_lookup.ts          ← web 组
│   │   │   ├── office.ts, media.ts, pdf.ts                    ← office/media 组
│   │   │   ├── code_analyze.ts, weather.ts, time.ts, lsp.ts   ← power/lsp 组
│   │   │   ├── enable_tools.ts, spawn_agent.ts                ← 元工具
│   │   │   ├── agent/          ← agent 组（14 个：workflow/task_*/plan_mode/...）
│   │   │   └── wait/           ← wait 组（10 个：wait_for_*/cron_*/monitor_*）
│   │   │
│   │   ├── mcp/                ← MCP 协议扩展
│   │   │   ├── registry.ts     ← MCP 工具注册表
│   │   │   ├── marketplace.ts  ← MCP 市场
│   │   │   ├── oauth.ts        ← OAuth 授权
│   │   │   ├── reconnect.ts    ← 断线重连
│   │   │   ├── types.ts        ← 类型定义
│   │   │   └── extensions/     ← 4 个内置 MCP（calculator/base64/datetime/json）
│   │   │
│   │   ├── routes/             ← HTTP API 路由（core/server.ts 用）
│   │   │   ├── abort.ts, chat.ts, config.ts, permission.ts, sessions.ts
│   │   │
│   │   ├── chunks/             ← 代码模板（预置 3 个）
│   │   │   ├── _registry.json  ← 模板注册表
│   │   │   └── crud-fastapi/, auth-jwt/, react-component/
│   │   │
│   │   ├── skills/             ← 方法论（预置 tdd/debug/refactor）
│   │   │   └── _registry.json
│   │   │
│   │   ├── context/            ← 上下文计数
│   │   │   └── counter.ts
│   │   │
│   │   ├── api-client.ts       ← AI API 客户端（统一调用 DeepSeek/OpenAI/...）
│   │   ├── apiErrors.ts        ← API 错误分类
│   │   ├── config-store.ts     ← 配置存储（Zod 校验）
│   │   ├── config.ts           ← 配置加载
│   │   ├── server.ts           ← HTTP 服务器（routes 挂载点）
│   │   ├── session.ts          ← 会话持久化
│   │   ├── session-context.ts  ← 会话上下文
│   │   └── types.ts            ← 全局类型（Message/ToolDef/TraceSpan...）
│   │
│   ├── services/               ← 业务服务层（被 commands 和 agent 调用）
│   │   ├── agentService.ts     ← createInitialState（初始化 Agent 状态）
│   │   ├── sessionService.ts   ← 会话列表/加载/保存
│   │   ├── configService.ts    ← 内置 6 Provider + 模型列表
│   │   ├── costTracker.ts      ← 成本追踪
│   │   ├── code-graph.ts       ← ⭐ /map 数据源（依赖图谱）
│   │   ├── code-rag.ts         ← 代码语义检索
│   │   ├── embeddingIndex.ts   ← 向量索引
│   │   ├── collab.ts           ← ⭐ /collab 协作服务器（WebSocket）
│   │   ├── controllerService.ts← ⭐ /controller 遥控器（HTTP）
│   │   ├── prefrontend.ts      ← ⭐ /prefrontend 风格生成
│   │   ├── ralphService.ts     ← ⭐ /ralph PRD 生成 + 故事验证
│   │   ├── replayService.ts    ← ⭐ /replay 录制/回放
│   │   ├── modeService.ts      ← ⭐ /workspace 多模式（main/branch/worktree/thread）
│   │   ├── sleepService.ts     ← ⭐ /sleep /cron 等待/定时
│   │   ├── loopcheck.ts        ← /loopcheck 项目检测
│   │   ├── projectState.ts     ← /state 项目状态
│   │   ├── telemetry.ts        ← /telemetry 埋点
│   │   ├── feedback.ts         ← /feedback 声音/震动
│   │   ├── shopService.ts      ← /skillshop /mcpshop 商城
│   │   ├── mcpService.ts       ← MCP 子进程调用
│   │   ├── permissionStore.ts  ← 权限决策存储
│   │   ├── copilot.ts          ← 副驾提醒（后台轻量检查）
│   │   ├── predictiveSleep.ts  ← 预测性休眠建议
│   │   ├── prefix-cache.ts     ← Prompt 前缀缓存
│   │   ├── streamBatch.ts      ← 流式 token 批处理（每帧 dispatch 一次）
│   │   ├── tool-shrink.ts      ← 工具结果压缩
│   │   ├── toolRegistry.ts     ← 工具运行时注册
│   │   ├── context-fold.ts     ← 上下文折叠
│   │   ├── cache.ts            ← 通用缓存
│   │   ├── deepseek.ts         ← DeepSeek API 适配
│   │   ├── doc-agent.ts        ← 文档生成 agent
│   │   ├── storm-breaker.ts    ← 头脑风暴
│   │   ├── btw.ts              ← btw 服务
│   │   ├── fileSuggestions.ts  ← 文件名补全
│   │   ├── project-paths.ts    ← 项目路径
│   │   ├── sessionTitle.ts     ← 会话标题生成
│   │   ├── agentActivity.ts    ← agent 活动追踪
│   │   ├── lsp/                ← LSP 客户端
│   │   │   ├── lspClient.ts    ← tsserver 子进程管理
│   │   │   └── lspService.ts   ← 诊断/hover/定义
│   │   ├── plugins/            ← Plugin 系统
│   │   │   ├── pluginManager.ts ← 加载/启用/禁用/hook 触发
│   │   │   ├── types.ts
│   │   │   └── bundled/        ← 内置插件
│   │   │       └── git-helper/ ← 唯一内置插件（git-status 命令 + 系统提示）
│   │   └── tasks/              ← 任务系统
│   │       ├── taskStore.ts    ← 任务 CRUD
│   │       ├── taskRunner.ts   ← 任务执行
│   │       └── types.ts
│   │
│   ├── hooks/                  ← React hooks（TUI 用）
│   │   ├── useSession.ts       ← 会话管理 hook
│   │   ├── useTextInput.ts     ← 文本输入
│   │   ├── useInputBuffer.ts   ← 输入缓冲
│   │   ├── useHistoryNavigation.ts ← 历史导航（↑↓）
│   │   ├── usePasteHandler.ts  ← 粘贴处理
│   │   ├── useFileMention.ts   ← @文件 引用
│   │   └── useAbort.ts         ← Ctrl+C 中断
│   │
│   ├── tui/                    ← TUI 界面（Ink + React 19）
│   │   ├── App.tsx             ← ⭐ 根组件（输入框 + 消息流 + 状态栏）
│   │   ├── ErrorBoundary.tsx   ← React 错误边界（不白屏）
│   │   ├── cards/              ← 卡片组件（每种 Card 一个 tsx）
│   │   │   ├── CardRenderer.tsx ← ⭐ Card → React 元素分发
│   │   │   ├── UserCard.tsx, SystemCard.tsx, StreamingCard.tsx, ToolCard.tsx
│   │   │   ├── PermissionCard.tsx, BackCard.tsx, BtwCard.tsx
│   │   │   ├── DiffCard.tsx, ErrorCard.tsx, HelpCard.tsx
│   │   │   ├── MemoryCard.tsx, PlanCard.tsx, PrefrontendCard.tsx
│   │   │   ├── ReasoningCard.tsx, SessionsCard.tsx, UsageCard.tsx
│   │   │   └── ControllerCard.tsx
│   │   ├── layout/             ← 布局组件
│   │   │   ├── CardStream.tsx  ← 消息流（渲染所有卡片）
│   │   │   ├── Composer.tsx    ← 底部输入框
│   │   │   ├── StatusRow.tsx   ← 顶部状态栏
│   │   │   ├── Overlay.tsx     ← 浮层基类
│   │   │   ├── SessionPicker.tsx ← /resume 选择器
│   │   │   ├── SlashCommandMenu.tsx ← / 命令补全
│   │   │   ├── FileSuggestionMenu.tsx ← 文件补全
│   │   │   ├── AskUserOverlay.tsx ← ask_user 工具浮层
│   │   │   ├── PlanBox.tsx     ← 计划盒
│   │   │   ├── PromptBreadcrumb.tsx ← Prompt 面包屑
│   │   │   └── GlowOverlay.tsx ← 蓝光/红光动画
│   │   ├── primitives/         ← 基础视觉元素
│   │   │   ├── Card.tsx        ← 卡片容器（左侧竖条）
│   │   │   ├── CardHeader.tsx  ← 卡片头（图标+标题+meta）
│   │   │   ├── PandaLogo.tsx   ← logo
│   │   │   ├── Pill.tsx        ← 标签胶囊
│   │   │   └── Spinner.tsx     ← 加载动画
│   │   ├── renderer/           ← 渲染器
│   │   │   ├── AlignedCard.tsx ← 对齐卡片
│   │   │   ├── MessageArea.tsx ← 消息区
│   │   │   ├── index.ts, types.ts
│   │   ├── state/              ← TUI 状态管理
│   │   │   ├── store.tsx       ← ⭐ 全局 store（useReducer + Context）
│   │   │   └── cards.ts        ← Card 类型定义（含 BackCard）
│   │   ├── theme/              ← 主题
│   │   │   └── tokens.ts       ← 颜色/字形 token
│   │   └── utils/              ← TUI 工具
│   │       ├── cursorPosition.ts, highlight.ts, tokens.ts, wrap.ts
│   │
│   ├── i18n/                   ← 国际化
│   │   └── index.ts            ← /cn /eng 切换
│   │
│   └── constants/
│       └── config.ts           ← 常量配置
│
├── .github/workflows/ci.yml    ← CI
├── package.json                ← 脚本 + 依赖
├── tsconfig.json               ← TS 配置
├── biome.json                  ← Biome lint/format
├── vitest.config.ts            ← 测试配置
└── .gitignore
```

**图例**：
- ⭐ = 关键文件（改动这些要小心，影响面大）
- 每个目录的第一行注释说明该目录的职责

---

## 2. 目录与文件说明（全）

### `bin/` — 程序入口

| 文件 | 干嘛的 |
|------|--------|
| `fm.ts` | CLI 入口。校验配置 → 解析 `--model`/`--resume`/`--session` 参数 → 用 ink 渲染 `<App>`。`--resume` 进入会话选择器，否则直接进新会话。**关键设计**：`alternateScreen: false` 用主缓冲区（可滚动、不闪屏）。 |

### `src/commands/` — 斜杠命令（46 条）

每个文件一个命令，通过 `index.ts` 注册表统一导出。命令通过 `CommandContext` 拿到 `session`/`state`/`store`，**不直接渲染 UI**，而是往 store 加 Card。

| 文件 | 命令 | 干嘛的 |
|------|------|--------|
| `index.ts` | — | 命令注册表，导出 `commands` 数组、`findCommand`、`listCommandNames` |
| `help.ts` | `/help` | 列出所有命令（HelpCard） |
| `memory.ts` | `/memory` | 查看跨会话知识图谱（stats/search/nodes/clear/retrieve） |
| `plan.ts` | `/plan` | 查看当前执行计划（PlanCard） |
| `sessions.ts` | `/sessions` | 会话管理（list/load/delete） |
| `setup.ts` | `/setup` | 显示当前 API 配置 + 服务商列表 |
| `misc.ts` | `/clear` `/exit` `/taskmode` | 新会话 / 退出 / 切换任务模式 |
| `loopcheck.ts` | `/loopcheck` | toggle 项目监测 Agent（输入开启/再输入关闭） |
| `prefrontend.ts` | `/prefrontend` | 触发前端风格选择 overlay，确认后注入系统提示 |
| `resume.ts` | `/resume` | 列出历史会话 → SessionPicker overlay |
| `model.ts` | `/model` | 列出当前服务商可选模型 / 直接切换 |
| `config.ts` | `/`（空命令） | 配置向导 overlay（选服务商→模型→apiKey） |
| `chunk.ts` | `/chunk` | 查看/删除/手动调用代码模板 |
| `skill.ts` | `/skill` | 查看/调用方法论 + 行为学习管理（save/ignore/reset/behaviors） |
| `plus.ts` | `/plus` | toggle Plus 模式（蓝光动画 + workflow 系统提示） |
| `explore.ts` | `/explore` | 进入只读探索模式（注入禁写系统提示） |
| `lang.ts` | `/cn` `/eng` | 切换中英文界面 |
| `btw.ts` | `/btw` | 并行问问题（异步 spawnBtwAgent，不阻塞主任务） |
| `back.ts` | `/back` | ⭐ 代码回退（取最近3版快照，↑↓选择 Enter确认） |
| `dude.ts` | `/dude` | 并行子 agent 伙伴系统（头脑风暴/写报告/PPT） |
| `controller.ts` | `/controller` | Wi-Fi 遥控器（启动 HTTP 服务，手机访问网址遥控） |
| `shop.ts` | `/skillshop` `/mcpshop` | 触发商城 overlay / 列出已安装 |
| `ralph.ts` | `/ralph` | PRD 驱动自主循环（生成PRD→拆故事→迭代→机械验证） |
| `workspace.ts` | `/workspace` | 多模式（main/branch/worktree/thread） |
| `state.ts` | `/state` | 查看项目状态（目标/已完成/待办/资料/失败） |
| `sleep.ts` | `/sleep` `/cron` | 查看 AI 等待/监控/cron 状态 / 管理持久化定时任务 |
| `doctor.ts` | `/doctor` | 项目环境自检（12 项检查） |
| `rewind.ts` | `/rewind` | Checkpoint 回滚（status/list/back/to） |
| `lsp.ts` | `/lsp` | LSP 集成（status/diagnose/hover） |
| `task.ts` | `/task` | 子 Agent 任务系统（create/list/status/cancel/delete/stats） |
| `plugin.ts` | `/plugin` | Plugin 系统（list/reload/enable/disable/info/commands/tools） |
| `replay.ts` | `/replay` | 会话录制+回放（start/stop/list/play/delete） |
| `mcp.ts` | `/mcp` | MCP 管理（list/catalog/search/install/uninstall/oauth/...） |
| `telemetry.ts` | `/telemetry` | 错误监控+埋点查看（stats/recent/errors/dates/track） |
| `trace.ts` | `/trace` | 可视化 trace 甘特图（哪步最慢一眼可见） |
| `map.ts` | `/map` | 可视化代码图谱（hub/deps/callers/changes） |
| `timeline.ts` | `/timeline` | 会话时间轴（把对话当视频回到任意一轮） |
| `fork.ts` | `/fork` `/merge` | 版本化思考（从历史某点分叉平行探索） |
| `collab.ts` | `/collab` | 协作模式（多终端共享会话，手机实时查看） |
| `share.ts` | `/share` | 导出会话为 HTML/Markdown |
| `sub.ts` | `/sub` | 多 Agent 编排（researcher→implementer→reviewer） |
| `feedback.ts` | `/feedback` | 声音/震动反馈开关 |

### `src/core/agent/` — AI 大脑（22 个智能模块）

**这一层是 fm-cli 的护城河**，全自动运行用户无感。所有模块被 `main.ts` 编排。

| 文件 | 干嘛的 | 何时触发 |
|------|--------|---------|
| `main.ts` | ⭐ 长任务循环。`while(true)` 最多 200 轮，调 LLM → 解析工具调用 → 执行 → 接力。每轮结束 `makeSnapshot` 存快照 | 每次用户发消息 |
| `triage.ts` | 启发式分流。trivial（闲聊不烧工具）/ simple / explore / complex | 每轮 LLM 调用前 |
| `plan.ts` | 复杂任务先出结构化计划 | complex 任务 |
| `relay.ts` | 上下文接力。35% 压缩 / 45% 接力（AI 写 9 段摘要交给新实例） | 上下文快满时 |
| `antiloop.ts` | 反死循环。同工具3次告警，卡住强制退出 | 每次工具调用前 |
| `tokenBudget.ts` | token 预算。75% 提醒专注 / 90% 强制总结 / 收益递减检测 | 每轮 LLM 调用后 |
| `verifyLoop.ts` | 自动验证回路。写操作后 build/test，失败进修复循环（软上限30轮） | 写操作后 |
| `memory.ts` | 项目记忆文档维护（目标/技术栈/偏好/约定/警告/错误） | 会话结束 + 关键事件 |
| `episodic.ts` | 情节记忆归档 | 会话结束 |
| `embedding.ts` | 向量检索相关记忆 | 新会话启动 |
| `matcher.ts` | 自动匹配 chunk/skill（用户说"做个用户接口"→命中 crud-fastapi） | 每轮 LLM 调用前 |
| `orchestrator.ts` | 多 Agent 协调骨架（spawnSubAgent） | workflow 工具 / /sub |
| `blackboard.ts` | 多 Agent 共享黑板 | 多 Agent 场景 |
| `structured-output.ts` | 可靠 JSON 解析（带修复） | LLM 输出 JSON 时 |
| `tracer.ts` | 全链路 trace span（/trace 数据源） | 每个 LLM/工具调用 |
| `file-history.ts` | ⭐ 文件快照系统。每轮 AI 改文件后自动拍快照，支持 rewind/back | 每轮工具执行后 |
| `behaviorLearner.ts` | 行为学习（检测重复模式 → 提示存为 skill） | 用户写代码时 |
| `knowledgeGraph.ts` | 跨会话知识图谱（/memory 数据源） | 持续维护 |
| `dudeSession.ts` | /dude 多伙伴会话（调度员 AI 分配子 buddy） | /dude 命令 |
| `btwAgent.ts` | /btw 并行问问题子 agent | /btw 命令 |
| `loopcheck.ts` | /loopcheck 项目检测 | /loopcheck 命令 |
| `whisper.ts` | 低声提示 | 适时 |
| `imageInput.ts` | 图片输入处理 | 用户贴图 |

### `src/core/tools/` — 工具系统（9 组 50+ 工具）

AI 通过这些工具操作外部世界。默认加载 `core`+`web`+项目自动检测组，`wait`/`agent`/`power`/`lsp` 默认软禁用（AI 用 `enable_tools` 按需启用省 token）。

| 文件/目录 | 工具 | 干嘛的 |
|----------|------|--------|
| `index.ts` | — | 工具注册表 + `getAllToolDefs` |
| `safety.ts` | — | 危险命令检测（rm -rf / git push --force 等） |
| `bash.ts` | `bash` | 执行 Shell 命令 |
| `file.ts` | `file_read` `file_write` | 读/写文件 |
| `edit.ts` | `replace_in_file` | 精确字符串替换 |
| `glob.ts` | `glob` | 文件名 glob 匹配 |
| `search.ts` | `search` | 代码搜索（底层 ripgrep） |
| `git.ts` | `git` | Git 操作（status/diff/log/commit/...） |
| `github.ts` | `github` | GitHub API（Issue/PR/搜索） |
| `web.ts` | `web` | HTTP 请求/抓网页 |
| `web_search.ts` | `web_search` | 网络搜索（Bing） |
| `btw_lookup.ts` | `btw_lookup` | 派子 agent 查不确定的事实 |
| `office.ts` | `ppt_create` `word_create` | 生成 PPT/Word |
| `media.ts` | `video_merge` `image_process` | 视频/图片处理 |
| `pdf.ts` | `pdf_convert` | 转 PDF |
| `code_analyze.ts` | `code_analyze` | 代码结构/依赖/逻辑分析 |
| `weather.ts` | `weather` | 天气查询 |
| `time.ts` | `time` | 时区/时间计算 |
| `lsp.ts` | `lsp_diagnostics` `lsp_definition` `lsp_hover` | LSP 静态分析 |
| `enable_tools.ts` | `enable_tools` | 按需启用其他工具组 |
| `spawn_agent.ts` | `spawn_agent` | 派生子 Agent |
| `agent/` | 14 个 | workflow/skill_call/plan_mode/worktree/task_*/ask_user/push_notification |
| `wait/` | 10 个 | wait_for_duration/command/file, schedule_wakeup, cron_*, monitor_* |

### `src/core/mcp/` — MCP 协议扩展

| 文件 | 干嘛的 |
|------|--------|
| `registry.ts` | MCP 工具注册表（`getMcpCatalog`/`installMcpTool`/`uninstallMcpTool`） |
| `marketplace.ts` | MCP 市场目录 |
| `oauth.ts` | OAuth 授权流程 |
| `reconnect.ts` | 断线重连状态机 |
| `types.ts` | 类型定义 |
| `extensions/calculator.ts` | 内置 MCP：安全数学计算器 |
| `extensions/base64.ts` | 内置 MCP：Base64 编解码 |
| `extensions/datetime.ts` | 内置 MCP：日期时间 |
| `extensions/json-formatter.ts` | 内置 MCP：JSON 格式化/压缩/校验 |

### `src/core/` 其他 — 核心引擎

| 文件 | 干嘛的 |
|------|--------|
| `api-client.ts` | AI API 客户端，统一调 6 个 Provider |
| `apiErrors.ts` | API 错误分类（限流/超时/认证/...） |
| `config-store.ts` | 配置存储 + Zod schema 启动校验 |
| `config.ts` | 配置加载 |
| `server.ts` | HTTP 服务器（routes 挂载点，给 /controller /collab 用） |
| `session.ts` | 会话持久化（保存/加载/列出） |
| `session-context.ts` | 会话上下文 |
| `types.ts` | 全局类型（Message/ToolDef/TraceSpan/...） |
| `routes/abort.ts` | 中断任务接口 |
| `routes/chat.ts` | 聊天接口 |
| `routes/config.ts` | 配置接口 |
| `routes/permission.ts` | 权限决策接口 |
| `routes/sessions.ts` | 会话接口 |
| `chunks/_registry.json` | 3 个预置代码模板（crud-fastapi/auth-jwt/react-component） |
| `skills/_registry.json` | 3 个预置方法论（tdd/debug/refactor） |
| `context/counter.ts` | 上下文 token 计数 |

### `src/services/` — 业务服务层

被 commands 和 agent 调用的具体业务实现。**这一层是 commands 的"手脚"**。

| 文件 | 服务于命令 | 干嘛的 |
|------|----------|--------|
| `agentService.ts` | — | `createInitialState` 初始化 Agent 状态 |
| `sessionService.ts` | `/sessions` `/resume` | 会话列表/加载/保存 |
| `configService.ts` | `/` `/setup` `/model` | 内置 6 Provider + 模型列表 |
| `costTracker.ts` | `/doctor` | 成本追踪 |
| `code-graph.ts` | `/map` | ⭐ 项目依赖图谱构建 |
| `code-rag.ts` | — | 代码语义检索 |
| `embeddingIndex.ts` | — | 向量索引 |
| `collab.ts` | `/collab` | ⭐ 协作服务器（CollabServer 类 + WebSocket） |
| `controllerService.ts` | `/controller` | ⭐ 遥控器服务器（ControllerServer 类 + HTTP） |
| `prefrontend.ts` | `/prefrontend` | ⭐ 风格问题生成 + HTML 预览 prompt |
| `ralphService.ts` | `/ralph` | ⭐ PRD 生成 + 故事验证 + 会话持久化 |
| `replayService.ts` | `/replay` | ⭐ 录制/回放（事件流存储） |
| `modeService.ts` | `/workspace` | ⭐ main/branch/worktree/thread 切换 |
| `sleepService.ts` | `/sleep` `/cron` | ⭐ 等待/监控/cron 持久化 |
| `loopcheck.ts` | `/loopcheck` | 项目类型检测（package.json/pyproject/...） |
| `projectState.ts` | `/state` | 项目状态存储 |
| `telemetry.ts` | `/telemetry` | 本地埋点日志 |
| `feedback.ts` | `/feedback` | 声音播放（ANSI/系统）+ 震动 |
| `shopService.ts` | `/skillshop` `/mcpshop` | 商城已安装列表 |
| `mcpService.ts` | `/mcp` | MCP 子进程调用（spawn + stdio 通信） |
| `permissionStore.ts` | — | 权限决策记忆（永久允许的存这里） |
| `copilot.ts` | — | 副驾提醒（后台轻量检查测试/依赖/TODO） |
| `predictiveSleep.ts` | — | 预测性休眠建议（AI 说"等编译"时建议用 wait_for_command） |
| `prefix-cache.ts` | — | Prompt 前缀缓存 |
| `streamBatch.ts` | — | 流式 token 批处理（每帧只 dispatch 一次，防卡顿） |
| `tool-shrink.ts` | — | 工具结果压缩（省 token） |
| `toolRegistry.ts` | — | 工具运行时注册 |
| `context-fold.ts` | — | 上下文折叠 |
| `cache.ts` | — | 通用缓存 |
| `deepseek.ts` | — | DeepSeek API 适配 |
| `doc-agent.ts` | — | 文档生成 agent |
| `storm-breaker.ts` | — | 头脑风暴 |
| `btw.ts` | `/btw` | btw 服务 |
| `fileSuggestions.ts` | — | 文件名补全 |
| `project-paths.ts` | — | 项目路径解析 |
| `sessionTitle.ts` | — | 会话标题生成 |
| `agentActivity.ts` | — | agent 活动追踪 |
| `lsp/lspClient.ts` | `/lsp` | tsserver 子进程管理 |
| `lsp/lspService.ts` | `/lsp` | 诊断/hover/定义 |
| `plugins/pluginManager.ts` | `/plugin` | 加载/启用/禁用/hook 触发 |
| `plugins/bundled/git-helper/` | — | 唯一内置插件（git-status 命令 + 系统提示） |
| `tasks/taskStore.ts` | `/task` | 任务 CRUD |
| `tasks/taskRunner.ts` | `/task` | 任务执行 |
| `tasks/types.ts` | `/task` | 任务类型 |

### `src/hooks/` — React hooks

| 文件 | 干嘛的 |
|------|--------|
| `useSession.ts` | 会话管理 hook（save/load/list/newSession） |
| `useTextInput.ts` | 文本输入核心 hook |
| `useInputBuffer.ts` | 输入缓冲 |
| `useHistoryNavigation.ts` | ↑↓ 历史导航 |
| `usePasteHandler.ts` | 粘贴检测（多行粘贴特殊处理） |
| `useFileMention.ts` | @文件 引用补全 |
| `useAbort.ts` | Ctrl+C 中断 |

### `src/tui/` — TUI 界面（Ink + React 19）

| 文件 | 干嘛的 |
|------|--------|
| `App.tsx` | ⭐ 根组件。输入框 + 消息流 + 状态栏 + overlay。处理用户提交 → 调 agent → 流式更新 |
| `ErrorBoundary.tsx` | React 错误边界。组件抛错不白屏，显示友好卡片 + 一键 rewind |
| `cards/CardRenderer.tsx` | ⭐ Card → React 元素分发（switch case kind） |
| `cards/*.tsx` | 每种 Card 一个组件（UserCard/SystemCard/StreamingCard/ToolCard/PermissionCard/BackCard/BtwCard/DiffCard/ErrorCard/HelpCard/MemoryCard/PlanCard/PrefrontendCard/ReasoningCard/SessionsCard/UsageCard/ControllerCard） |
| `layout/CardStream.tsx` | 消息流（渲染所有卡片，处理流式追加） |
| `layout/Composer.tsx` | 底部输入框 |
| `layout/StatusRow.tsx` | 顶部状态栏（模型/成本/模式） |
| `layout/Overlay.tsx` | 浮层基类 |
| `layout/SessionPicker.tsx` | /resume 选择器 |
| `layout/SlashCommandMenu.tsx` | / 命令补全菜单 |
| `layout/FileSuggestionMenu.tsx` | 文件补全菜单 |
| `layout/AskUserOverlay.tsx` | ask_user 工具浮层 |
| `layout/PlanBox.tsx` | 计划盒 |
| `layout/PromptBreadcrumb.tsx` | Prompt 面包屑 |
| `layout/GlowOverlay.tsx` | 蓝光/红光动画（Plus/loopcheck 触发） |
| `primitives/Card.tsx` | 卡片容器（左侧竖条，active 用 tone 色） |
| `primitives/CardHeader.tsx` | 卡片头（图标+标题+meta） |
| `primitives/PandaLogo.tsx` | logo |
| `primitives/Pill.tsx` | 标签胶囊 |
| `primitives/Spinner.tsx` | 加载动画 |
| `renderer/AlignedCard.tsx` | 对齐卡片 |
| `renderer/MessageArea.tsx` | 消息区 |
| `state/store.tsx` | ⭐ 全局 store（useReducer + Context）。`addCard`/`updateCard`/`finishCard`/`appendText` |
| `state/cards.ts` | Card 类型定义（含 BackCard） |
| `theme/tokens.ts` | 颜色/字形 token（FG/TONE/GLYPH） |
| `utils/cursorPosition.ts` | 光标位置计算 |
| `utils/highlight.ts` | 语法高亮 |
| `utils/tokens.ts` | token 工具 |
| `utils/wrap.ts` | 文本换行 |

### `src/i18n/` — 国际化

| 文件 | 干嘛的 |
|------|--------|
| `index.ts` | `/cn` `/eng` 切换，`t()` 翻译函数 |

### 根目录

| 文件 | 干嘛的 |
|------|--------|
| `package.json` | 脚本（dev/build/test/lint/format）+ 依赖 |
| `tsconfig.json` | TypeScript 配置 |
| `biome.json` | Biome lint/format 配置 |
| `vitest.config.ts` | 测试配置 |
| `.gitignore` | git 忽略规则 |
| `.github/workflows/ci.yml` | CI 流程 |

---

## 3. 文件关系图（谁调用谁）

### 3.1 启动流程

```
bin/fm.ts
  │
  ├─→ core/config-store.ts (validateConfigAtStartup)
  │
  ├─→ services/sessionService.ts (listAllSessions/loadSessionById) [仅 --resume]
  │
  └─→ tui/App.tsx (render)
        │
        ├─→ services/agentService.ts (createInitialState)
        ├─→ hooks/useSession.ts
        ├─→ tui/state/store.tsx (全局状态)
        ├─→ tui/layout/StatusRow.tsx
        ├─→ tui/layout/CardStream.tsx
        │     └─→ tui/cards/CardRenderer.tsx
        │           └─→ tui/cards/*.tsx (按 kind 分发)
        ├─→ tui/layout/Composer.tsx
        │     ├─→ hooks/useTextInput.ts
        │     ├─→ hooks/useHistoryNavigation.ts
        │     ├─→ hooks/usePasteHandler.ts
        │     ├─→ hooks/useFileMention.ts
        │     ├─→ tui/layout/SlashCommandMenu.tsx
        │     └─→ tui/layout/FileSuggestionMenu.tsx
        └─→ tui/layout/Overlay.tsx (各种 picker)
              ├─→ SessionPicker.tsx
              ├─→ AskUserOverlay.tsx
              └─→ ...
```

### 3.2 用户发消息 → AI 回复 流程

```
用户输入 → Composer.tsx
  │
  ├─[斜杠命令]→ commands/index.ts (findCommand)
  │             │
  │             └─→ commands/<cmd>.ts (handler)
  │                   │
  │                   └─→ store.addCard() / store.addSystemCard()
  │                         │
  │                         └─→ tui/cards/*.tsx 渲染
  │
  └─[普通消息]→ App.tsx (handleSubmit)
                │
                └─→ core/agent/main.ts (长任务循环)
                      │
                      ├─→ core/agent/triage.ts (分流)
                      ├─→ core/agent/plan.ts (计划)
                      ├─→ core/api-client.ts (调 LLM)
                      ├─→ core/agent/matcher.ts (匹配 chunk/skill)
                      ├─→ core/agent/antiloop.ts (反循环)
                      ├─→ core/agent/tokenBudget.ts (预算)
                      │
                      ├─[工具调用]→ core/tools/*.ts
                      │             │
                      │             ├─→ tools/bash.ts (执行命令)
                      │             ├─→ tools/file.ts (读写文件)
                      │             ├─→ tools/git.ts (git 操作)
                      │             ├─→ tools/spawn_agent.ts
                      │             │     └─→ core/agent/orchestrator.ts
                      │             └─→ ... (其他工具)
                      │
                      ├─→ core/agent/file-history.ts (makeSnapshot 存快照)
                      │
                      ├─→ core/agent/verifyLoop.ts (写操作后验证)
                      │
                      ├─→ core/agent/tracer.ts (记录 span)
                      │
                      ├─→ core/agent/relay.ts (上下文接力)
                      │
                      └─→ store.appendText() (流式更新 StreamingCard)
```

### 3.3 命令依赖关系（命令 → service）

```
/back            → core/agent/file-history.ts (listSnapshots/rewindToSnapshot)
/rewind          → core/agent/file-history.ts
/timeline        → (直接操作 session.getMessages)
/fork /merge     → (.forgemeteor/forks/ 文件)
/map             → services/code-graph.ts
/trace           → core/agent/tracer.ts
/share           → core/session.ts
/collab          → services/collab.ts (CollabServer)
/controller      → services/controllerService.ts (ControllerServer)
/prefrontend     → services/prefrontend.ts
/ralph           → services/ralphService.ts
/replay          → services/replayService.ts
/workspace       → services/modeService.ts
/sleep /cron     → services/sleepService.ts
/loopcheck       → services/loopcheck.ts + core/agent/loopcheck.ts
/dude            → core/agent/dudeSession.ts
/btw             → core/agent/btwAgent.ts
/sub             → core/agent/orchestrator.ts (spawnSubAgent)
/task            → services/tasks/taskStore.ts
/lsp             → services/lsp/lspService.ts + services/lsp/lspClient.ts
/plugin          → services/plugins/pluginManager.ts
/mcp             → services/mcpService.ts + core/mcp/registry.ts
/skillshop       → services/shopService.ts
/mcpshop         → services/shopService.ts
/skill           → core/agent/matcher.ts + core/agent/behaviorLearner.ts
/chunk           → core/agent/matcher.ts
/memory          → core/agent/knowledgeGraph.ts
/state           → services/projectState.ts
/telemetry       → services/telemetry.ts
/feedback        → services/feedback.ts
/doctor          → (多个 service 聚合检查)
/sessions        → hooks/useSession.ts (session 对象)
/resume          → services/sessionService.ts
/model /config   → services/configService.ts
/setup           → services/configService.ts
/cn /eng         → i18n/index.ts
/explore         → (注入 system prompt)
/plus            → (store.setMeta)
/taskmode        → (ctx.setMode)
/clear /exit     → hooks/useSession.ts
/help /plan      → (读 store/commands 注册表)
```

### 3.4 核心模块依赖（agent 内部）

```
main.ts (循环核心)
  ├─→ triage.ts        (分流)
  ├─→ plan.ts          (计划)
  ├─→ api-client.ts    (LLM)
  ├─→ matcher.ts       (chunk/skill)
  │     └─→ core/chunks/_registry.json
  │     └─→ core/skills/_registry.json
  ├─→ antiloop.ts      (反循环)
  ├─→ tokenBudget.ts   (预算)
  ├─→ tools/*          (执行工具)
  ├─→ file-history.ts  (快照) ──→ /back /rewind 数据源
  ├─→ verifyLoop.ts    (验证)
  ├─→ tracer.ts        (trace) ──→ /trace 数据源
  ├─→ relay.ts         (接力)
  ├─→ memory.ts        (记忆)
  ├─→ episodic.ts      (情节归档)
  └─→ embedding.ts     (向量检索)
        └─→ services/embeddingIndex.ts
```

### 3.5 数据持久化位置

```
~/.forgemeteor/
  ├── config.json              ← 配置（API key/模型/provider）
  ├── sessions/                ← 会话历史
  ├── telemetry/               ← 埋点日志（按日期）
  ├── snapshots/               ← file-history 快照（按文件 hash 去重）
  ├── plugins/                 ← 本地 plugin
  ├── forks/                   ← /fork 草稿（按 fork id）
  └── ralph/                   ← /ralph 会话（按 session id）

.forgemeteor/  (项目本地)
  └── forks/                  ← /fork 草稿（项目级，可同步）

~/.fm/
  └── shares/                 ← /share 导出文件

项目工作目录:
  ├── .git/                   ← git 仓库（/map /workspace 依赖）
  └── (源码文件)
```

---

## 4. 命令健康度检查（哪些有问题）

**审查方法**：逐个读 46 个命令文件 + 它们依赖的 service 文件，看 handler 是否真实执行、service 函数是否存在、是否有 TODO/未实现标记。

### 4.1 ✅ 完全可用（44 条）

以下命令 handler 真实、service 真实、无 stub：

`/help` `/memory` `/plan` `/sessions` `/setup` `/clear` `/exit` `/taskmode` `/loopcheck` `/prefrontend` `/resume` `/model` `/`（config）`/chunk` `/skill` `/plus` `/explore` `/cn` `/eng` `/btw` `/back` `/dude` `/controller` `/skillshop` `/mcpshop` `/ralph` `/workspace` `/state` `/sleep` `/cron` `/doctor` `/rewind` `/task` `/plugin` `/replay` `/mcp` `/telemetry` `/trace` `/map` `/timeline` `/fork` `/merge` `/collab` `/share` `/sub` `/feedback`

### 4.2 ⚠️ 可用但有缺陷/限制（3 条）

以下命令能跑，但实现有缺陷或描述与实际不符，**使用前需知晓**：

| 命令 | 问题 | 影响 |
|------|------|------|
| `/mcp install <name>` | **只显示安装信息，不实际写配置文件**。代码原话："注：实际启动需要写配置文件，此处仅展示安装信息" | 装了等于没装，下次启动不会加载 |
| `/sub <任务>` | **描述说"三 Agent 并行"，实际是串行**：researcher → implementer → reviewer 依次跑（代码注释承认"三 Agent 完全并行会导致 implementer 盲改"） | 比"真并行"慢 3 倍，但结果更可靠。描述误导 |
| `/setup` | 提示"请在配置文件中手动填写，或运行 **fm setup** 命令行工具"，但 `fm setup` 这个 CLI 子命令**不存在**（只有 `/setup` 斜杠命令） | 用户照提示去跑 `fm setup` 会报错 |

### 4.3 ⚠️ 可用但需外部依赖（4 条）

| 命令 | 依赖 | 不装会怎样 |
|------|------|-----------|
| `/lsp *` | `npm i -g typescript-language-server typescript` | `/lsp status` 显示 ✗ 不可用 |
| `/collab start` | 端口 7777 可用 + 手机连同一 WiFi | 启动失败或手机打不开 |
| `/controller` | 端口可用 + 手机连同一 WiFi + Windows 防火墙放行 | 手机打不开（提示防火墙命令） |
| `/mcp oauth <id>` | 对应 MCP server 的 OAuth 配置 | 报错"未找到 OAuth 配置" |

### 4.4 ⚠️ 可用但行为需注意（5 条）

| 命令 | 注意点 |
|------|--------|
| `/fork switch <序号>` | **切换前的主线不自动保存**（命令输出有警告）。切错了找不回来，建议先 `/sessions save` |
| `/timeline <序号>` | **截断后不可撤销**（命令输出有警告）。被截断的消息永久丢失，如需完整历史用 `/sessions` 重新加载 |
| `/dude <想法>` | 调度员 AI 用正则提取 JSON 分配子 buddy，**JSON 解析失败会退化成单个新 buddy**（容错设计，但分配可能不准） |
| `/replay play <id>` | 回放很基础：**只是把事件逐条 print 成 SystemCard**，不是真"回放"成原始卡片样式 |
| `/plugin` | 当前只有 **1 个内置插件**（`git-helper`），`~/.forgemeteor/plugins/` 为空时 `/plugin list` 只显示这一个 |

### 4.5 ✅ 不是假的

特别说明：之前 `/back` 是假的（卡片没人渲染、依赖 git stash 污染用户仓库、createSnapshot 从未调用），**现已修复**——基于 `file-history.ts` 真实快照系统重写，详见 [src/commands/back.ts](../src/commands/back.ts) 和 [src/tui/cards/BackCard.tsx](../src/tui/cards/BackCard.tsx)。

---

## 总结

- **架构层次清晰**：`bin`（入口）→ `tui`（界面）→ `commands`（命令）→ `core/agent`（大脑）+ `services`（服务）+ `core/tools`（工具）
- **命令层薄**：46 个命令文件只做参数解析和卡片创建，**真正的活在 services 和 core/agent**
- **AI 大脑在 core/agent/main.ts**：长任务循环是核心，其他 21 个模块都是它的"器官"
- **快照系统是回退基石**：`file-history.ts` 给 `/back` `/rewind` 提供数据，每轮 AI 改文件后自动拍快照
- **问题命令少**：46 条里只有 3 条有实质缺陷（`/mcp install` 假装安装、`/sub` 假装并行、`/setup` 提示不存在的 CLI），其余都能用
