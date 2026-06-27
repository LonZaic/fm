# Jam House 设计文档 + 压缩/接力冲突解决方案

> 配合 [ARCHITECTURE.md](./ARCHITECTURE.md) 和 [FULL_FEATURE_GUIDE.md](./FULL_FEATURE_GUIDE.md) 一起看。
> 本文讲两件事：
> 1. **压缩（compact）与接力（relay）冲突的根因和解决方案**（参考 CC 的 microcompact + autocompact 设计）
> 2. **Jam House** —— 虚拟代码社区功能的设计与实现

---

## 一、压缩 vs 接力：冲突根因与解决

### 1.1 现状（冲突点）

```
compactThreshold = 35%   ← 到 35% 触发本地 compressMessages（切片，无 AI）
relayThreshold   = 60%   ← 到 60% 触发 createHandoffPackage（AI 生成 9 段摘要 + 新实例接力）
```

**冲突表现**：
- 上下文从 35% → 60% 这段区间，每 30 轮或超阈值就会触发**本地切片压缩**，把旧消息裁剪成 150 字符摘要
- 到 60% 接力时，`createHandoffPackage` 又调用 `compressMessages` 再压一遍，然后让 AI 写摘要
- 结果：接力包基于"已经被切片破坏过的消息"生成摘要，**关键细节丢失**，新实例接不上
- 用户体感：压缩是为"聊天/探索"设计的（轻量、保最近、丢历史），接力是为"写代码"设计的（重、保技术细节、跨实例）。两者**用同一套阈值阶梯**，但服务对象不同 → 冲突

### 1.2 CC（Claude Code）的做法（参考 ccm2 源码）

CC **没有"接力"概念**，只有一套 autocompact，但分了**四道防线**，各司其职、不冲突：

| 防线 | 触发 | 动作 | AI 参与 | 代价 |
|------|------|------|---------|------|
| **microcompact** | 每轮 API 调用前 | 清掉旧工具结果（保留最近 N 条），不动对话文本 | 无 | 极低，不破缓存 |
| **time-based MC** | 距上次 assistant > N 分钟 | 清掉旧工具结果（缓存已冷，清了不亏） | 无 | 极低 |
| **autocompact** | 上下文 ≈ 92%（effective window − 13K buffer） | AI 生成 9 段摘要，替换旧消息为 summary + recent | 有 | 高，但很少触发 |
| **reactive compact** | API 返回 prompt_too_long | 紧急再压一次（tail-peel retry） | 有 | 救命用 |

CC 还有：
- **circuit breaker**：连续 3 次压缩失败 → 停止重试（避免雪崩）
- **PTL retry**：压缩请求本身超长 → 砍掉最旧的 API-round group 重试
- **partial compact**：只压中段，保留前缀（缓存命中）+ 后缀（最近对话）
- **NO_TOOLS_PREAMBLE**：压缩 prompt 前置"禁止调用工具"硬约束，防止 forked agent 浪费 turn

### 1.3 fm-cli 的解决方案：**任务模式路由 + 三道防线**

借鉴 CC，但保留 fm-cli 的"接力"特色（用户明确要）。核心思想：

> **压缩和接力不是同一条阈值的两个台阶，而是两条互斥的路径。**
> **走哪条路径，由任务模式决定，不由阈值高低决定。**

#### 任务模式检测

```typescript
type ContextMode = 'chat' | 'code'

function detectContextMode(memoryDoc, triage): ContextMode {
  // 1. memoryDoc.projectGoal 非空 → 在做项目 → code 模式
  if (memoryDoc.projectGoal?.trim()) return 'code'
  // 2. triage 判定为 complex/explore（涉及工具调用） → code 模式
  if (triage?.level === 'complex' || triage?.level === 'explore') return 'code'
  // 3. 其余（trivial/simple 闲聊问答） → chat 模式
  return 'chat'
}
```

#### 三道防线（按代价从低到高）

```
┌─────────────────────────────────────────────────────────────┐
│ 防线 1: microcompact（始终开启，每轮）                       │
│   触发: 每轮 API 调用前                                      │
│   动作: 清掉旧工具结果，保留最近 8 条                        │
│   AI: 无                                                     │
│   代价: 极低，不破 prefix cache                              │
└─────────────────────────────────────────────────────────────┘
                          ↓ 上下文继续涨
┌─────────────────────────────────────────────────────────────┐
│ 防线 2: 任务模式路由（阈值 = 70%）                           │
│   chat 模式 → 走 compact（AI 摘要，同实例继续）              │
│   code 模式 → 走 relay（AI 接力包，新实例接管）              │
│   互斥：一次只走一条                                        │
└─────────────────────────────────────────────────────────────┘
                          ↓ 压缩/接力失败
┌─────────────────────────────────────────────────────────────┐
│ 防线 3: circuit breaker + 降级                              │
│   连续 3 次失败 → 停止重试                                   │
│   降级: microcompact 加倍清（保留最近 3 条）                │
└─────────────────────────────────────────────────────────────┘
```

#### 阈值调整

```typescript
// 旧
compactThreshold: 35,   // 太低，频繁触发
relayThreshold: 60,     // 和 compact 区间重叠

// 新
microCompactKeepRecent: 8,           // microcompact 保留最近 8 条工具结果
contextActionThreshold: 70,          // 统一行动阈值（compact 或 relay）
contextActionMaxFailures: 3,         // 熔断
```

#### 路由逻辑（main.ts 改造）

```typescript
// 旧：35% 压缩 + 60% 接力，两个独立检查
if (round % 30 === 0 || usage >= 35) compressMessages(...)  // 破坏接力
if (usage >= 60) createHandoffPackage(...)                   // 基于被破坏的消息

// 新：统一行动点 + 模式路由
if (usage >= 70 && !actionTaken) {
  actionTaken = true
  const mode = detectContextMode(memoryDoc, triage)
  if (mode === 'code') {
    // relay 路径：AI 生成接力包，新实例接管
    await createHandoffPackage(...)
  } else {
    // compact 路径：AI 生成摘要，同实例继续
    await generateCompactSummary(...)
  }
}
```

#### 为什么这样不冲突

1. **microcompact 先兜底**：清工具结果通常能让上下文降下来，根本到不了 70%
2. **70% 是统一行动点**：不再有"35% 压缩完又被 60% 接力再压一遍"的链式破坏
3. **模式互斥**：同一时刻只走 compact 或 relay，不会叠加
4. **熔断保护**：失败 3 次停手，不再雪崩

#### 保留什么

- `compressMessages`（本地切片）保留，作为 microcompact 的实现工具
- `createHandoffPackage` 保留，作为 relay 路径的核心
- `/compact` 手动命令保留，强制走 compact 路径（不论模式）
- 接力的 9 段摘要结构保留（抄 CC，已验证有效）

#### 删除什么

- main.ts 里 `round % 30 === 0 || usage >= 35` 的本地切片压缩（破坏接力的元凶）
- compactThreshold / relayThreshold 两个分开阈值（合并为 contextActionThreshold）

---

## 二、Jam House：虚拟代码社区

### 2.1 核心概念

Jam House 是 fm-cli 内的"虚拟 GitHub"。用户做好项目后 `/post 项目名` 发布，底层派 N 个 AI agent 像人一样体验项目（扫 bug、写测试、点界面、提意见、骂、期待功能），评论显示在红色框里。用户 `/jam` 进入主页浏览自己的仓库，挑选评论 `/submit` 让 AI 修，修完 `/update` 再让 agent 玩一遍。

### 2.2 数据模型

```
~/.forgemeteor/jamhouse/
├── repos.json                    # 仓库注册表（所有发布的项目索引）
├── <repoKey>/
│   ├── meta.json                 # 项目元数据（名称/路径/大小/发布时间/更新时间）
│   ├── memory.json               # 项目专属记忆文档（与全局记忆隔离）
│   ├── embeddings.db             # 项目专属向量库（语义检索隔离）
│   ├── comments.json             # agent 评论列表
│   └── staging.json              # 待存区（用户挑选的评论）
```

**关键隔离**：每个仓库有独立的 `memory.json` 和 `embeddings.db`，不同项目的记忆**物理隔离**，绝不混入全局对话或被其他项目污染。

### 2.3 命令

| 命令 | 作用 |
|------|------|
| `/post <项目名>` | 发布当前项目到 jam house，派 agent 体验生成评论 |
| `/jam` | 打开 jam house 主页 overlay |
| `/submit <项目名>` | 把该项目所有评论（或待存区里的）交给 AI 修 |
| `/update <项目名>` | 项目改完后重新派 agent 玩一遍，刷新评论 |

### 2.4 Overlay UI（高级红主题）

```
┌─ JAM HOUSE · 代码社区 ─────────────────────────┐
│ 搜索: 无敌项目_                              │  ← 输入即过滤
│ ↑↓ 选择 · Enter 进入 · d 删除 · r 重命名 · Esc 返回 │
│                                                │
│ › 无敌项目        12 评论   2分钟前            │  ← 选中行（红框）
│   学习平台         8 评论   1小时前            │
│   todo-app        5 评论   昨天                │
└────────────────────────────────────────────────┘
```

**主题色**：`#c8534a`（高级淡红，舒适不刺眼），边框 `#a63a32`，选中行底色 `rgba(200,83,74,0.15)`

**主页按键**：
- `↑↓` 选择仓库
- `Enter` 进入仓库评论页
- `/` 进入搜索模式
- `d` 删除模式（选仓库 → 按 3 下 Enter 确认，防误触）
- `r` 重命名模式（选仓库 → Enter → 输入新名 → Enter 确认）
- `Esc` 返回/退出

**仓库内（评论页）**：
```
┌─ 无敌项目 · 评论 ──────────────────────────────┐
│ c 挑选 · s 提交 · d 删评论 · Esc 返回          │
│                                                │
│ bug_hunter_007                                 │  ← 名字（小字）
│ 这个 login 函数没处理空密码，会崩              │  ← 评论内容
│                                                │
│ 摸鱼用户老王                                   │
│ 点了三次才反应过来按钮在哪，UX 有点反人类      │
│                                                │
│ › 期待怪Alice                                  │  ← 选中（红框）
│ 希望加个暗黑模式，晚上用眼睛疼                 │
│                                                │
│ 待存区: 2 条 · 按 s 提交                       │
└────────────────────────────────────────────────┘
```

**评论页按键**：
- `↑↓` 选择评论
- `c` 进入挑选模式（再按 ↑↓ 选中，Enter 加入待存区）
- `s` 提交（有待存区就提交待存区，没有就提交全部）
- `d` 删除当前评论（Enter 确认）
- `Esc` 返回主页

**待存区**：挑选模式下按 Enter 的评论进入待存区，底部显示"待存区: N 条"。按 `s` 一次性提交所有待存评论。

### 2.5 Agent 模拟器（jamHouseAgents.ts）

发布/更新时，根据项目大小派 N 个 agent：

| 项目规模 | 文件数 | Agent 数 |
|---------|--------|----------|
| 小型 | <50 | 3 |
| 中型 | 50-500 | 5 |
| 大型 | 500+ | 8 |

每个 agent 一个 persona，生成 1-3 条评论：

| Persona | 中文名 | 行为 | 评论风格 |
|---------|--------|------|---------|
| bug_scanner | 扫bug的杠精 | glob+search 找潜在 bug | 挑剔，引用文件:行号 |
| test_writer | 测试狂魔 | 看有没有测试，写测试文件 | 报告覆盖率缺口 |
| user_simulator | 摸鱼用户 | 模拟点击流程 | 报 UX 问题 |
| opinion_giver | 键盘侠 | 评架构 | 给意见，有时偏激 |
| feature_wisher | 期待怪 | 想新功能 | 许愿 |
| complainer | 喷子 | 找茬 | 骂（但点出真问题）|
| doc_reader | 文档控 | 看 README | 报文档问题 |
| perf_checker | 性能控 | 看循环/N+1 | 报性能隐患 |

**名字生成**：中英文混合，有趣搞笑，字体偏小。例如 `bug_hunter_007`、`摸鱼用户老王`、`期待怪Alice`、`键盘侠Tom`。

**实现**：用 `createClient` 并行调 N 个 API，每个 agent 拿项目文件列表 + 部分 文件内容，按 persona 生成评论。评论结构：
```typescript
interface JamComment {
  id: string
  agentName: string        // AI 自取的有趣名字
  persona: string          // persona 类型
  content: string          // 评论内容
  fileRef?: string         // 引用的文件:行号
  createdAt: number
  severity: 'bug' | 'ux' | 'feature' | 'opinion' | 'complaint' | 'doc' | 'perf'
}
```

### 2.6 /submit 流程（多项目不干扰）

```
用户: /submit 无敌项目
   ↓
1. AI 收到: "请处理 [无敌项目] 的以下评论: [...]"
2. jamHouse 服务查 repos.json → 找到无敌项目的 repoKey + 项目路径
3. 加载 jamhouse/<repoKey>/memory.json 作为本次工作的 memoryDoc
4. switchProjectContext(项目路径) → 切到该项目的 embedding DB
5. AI 通读项目（glob + file_read 关键文件）
6. AI 修评论里的问题（file_write / replace_in_file）
7. AI 验证（bash 跑测试/编译）
8. 保存更新后的 memoryDoc 回 jamhouse/<repoKey>/memory.json
9. 完成提示用户: "改好了，可 /update 无敌项目 刷新评论"
```

**关键设计：记忆隔离**：
- `jamhouse/<repoKey>/memory.json` 是项目专属，**只在 /submit 时加载**
- 新对话/恢复历史对话时**绝不自动加载** jam house 记忆（避免污染）
- 同一对话内 submit 项目 A → 完成后 submit 项目 B：每次 submit 都重新加载目标项目的 memory，互不干扰
- 对话级短期记忆（agentStateRef）记录"刚做了什么"，但不持久化到 jam house

**实现方式**：在 `agentService.ts` 的 `runAgent` 入口加一个 `jamHouseProject?: { repoKey, projectPath }` 参数，当通过 /submit 触发时传入，runAgent 用它覆盖默认的 memoryDoc 加载逻辑。

### 2.7 /update 流程

```
用户: /update 无敌项目
   ↓
1. 查 repos.json → 找到无敌项目
2. 重新扫描项目大小（可能用户改过了）
3. 派 N 个 agent 重新玩（同 /post 的 agent 模拟器）
4. 新评论追加到 comments.json（保留旧评论，用户可手动删）
5. 提示: "已刷新，新增 X 条评论，/jam 查看"
```

### 2.8 文件结构（跟随项目架构，易维护）

```
src/
├── services/
│   ├── jamHouse.ts            # 数据层：仓库/评论/待存区 CRUD + 记忆隔离
│   └── jamHouseAgents.ts      # Agent 模拟器：派 N 个 persona 生成评论
├── commands/
│   ├── post.ts                # /post
│   ├── jam.ts                 # /jam
│   ├── submit.ts              # /submit
│   └── update.ts              # /update（jam house 专用）
├── tui/
│   └── layout/
│       └── JamHouseOverlay.tsx # 独立文件，主页+评论页+待存区+删除/重命名
└── core/
    └── agent/
        └── main.ts            # 改造：microcompact + 模式路由（压缩/接力不冲突）
```

### 2.9 边界情况处理

| 场景 | 处理 |
|------|------|
| `/post` 时 cwd 不是项目 | 提示"当前目录不是项目，请 cd 到项目根" |
| `/post` 同名项目已存在 | 提示"已存在，用 /update 刷新，或先 /jam 删除再 post" |
| `/submit` 项目不存在 | 提示"未找到项目 X，用 /jam 查看" |
| `/submit` 时项目没评论 | 提示"暂无评论，先 /update X 让 agent 玩一遍" |
| `/update` 时项目路径已不存在 | 提示"项目路径失效，请确认项目还在原位置" |
| 新对话 | 不加载任何 jam house 记忆（隔离） |
| 恢复历史对话 | 不加载任何 jam house 记忆（隔离） |
| 同对话 submit 多个项目 | 每次 submit 重载目标项目 memory，互不干扰 |
| 删除仓库 | 3 次 Enter 确认，删整个 `<repoKey>/` 目录 |
| 重命名 | 只改 meta.json 的 name，不动 repoKey（保持路径稳定） |

### 2.10 主题色 token

新增到 `theme/tokens.ts`：
```typescript
jam: {
  primary: '#c8534a',    // 高级淡红（主色）
  border: '#a63a32',     // 边框深红
  selectedBg: '',        // 选中行用反色而非底色（终端兼容）
  selectedFg: '#ffd6d2', // 选中行文字浅红
  faint: '#8a3a35',      // 次要红
}
```

---

## 三、实施清单

1. [x] 写设计文档（本文）
2. [ ] 改 `core/config.ts`：调整阈值，加 `contextActionThreshold` / `microCompactKeepRecent` / `contextActionMaxFailures`
3. [ ] 改 `core/agent/main.ts`：加 microcompact 每轮调用 + 模式路由（删掉旧的 35%/60% 双阈值逻辑）
4. [ ] 改 `commands/compact.ts`：手动 /compact 仍走 AI 摘要路径（保留）
5. [ ] 写 `services/jamHouse.ts`：数据层
6. [ ] 写 `services/jamHouseAgents.ts`：agent 模拟器
7. [ ] 写 `commands/post.ts` / `jam.ts` / `submit.ts` / `update.ts`
8. [ ] 写 `tui/layout/JamHouseOverlay.tsx`：overlay UI
9. [ ] 改 `tui/theme/tokens.ts`：加 jam 主题色
10. [ ] 改 `commands/index.ts`：注册 4 个新命令
11. [ ] 改 `tui/App.tsx` 或 `tui/layout/Overlay.tsx`：挂载 JamHouseOverlay
12. [ ] 改 `services/agentService.ts`：runAgent 支持 jamHouseProject 参数（记忆隔离入口）
