// ============================================================
// 主 Agent v9 — 长任务自动接力架构
// ============================================================
// 这是整个项目的"大脑"。
// 一个 Agent = 一次完整的 AI 对话会话，包含:
//   - while(true) 无硬性超时（npm install 10+分钟也不会中断），最大 200 轮
//   - 每 30 轮 / 35% 上下文 → 自动压缩继续
//   - Token 预算追踪（提醒/强制停止）
//   - 反循环检测（同一工具+参数 3 次 → 提醒换方法）
//   - 上下文接力（45% 时生成摘要交接给新实例）
//   - 四层记忆聚合（工作/情节/语义/程序）
//
// 执行流程概览:
//   1. 记忆聚合 → 2. 任务分流 → 3. 构建 System Prompt
//   4. 第一轮: 流式输出（用户看到逐字效果）
//   5. 后续轮次: while(true) 流式循环（每轮都逐字可见，和 CC 一样）
//      - 中断/轮次上限/预算/压缩/循环检查
//      - AI 回复 → 有工具调用 → 执行工具 → 下一轮
//      - AI 回复 → 无工具调用 → 判断是否完成
//   6. 归档情节记忆 → 返回结果
// ============================================================
import type { Message, Plan, MemoryDocument, ToolCall, ToolResult, ToolDef, HandoffPackage } from '../types.js'
import {
  memoryAgentExtract, loadMemoryDoc, saveMemoryDoc,
  retrieveRelevantMemories, switchProjectContext,
} from './memory.js'
import { shouldMakePlan, generatePlan, replanPlan, extractLessonsFromEpisodes } from './plan.js'
import { triageTask } from './triage.js'
import type { TriageResult } from './triage.js'
import { matchChunkAndSkill, buildMatchPrompt, saveChunkFromCode } from './matcher.js'
import {
  createHandoffPackage, estimateInitialContext,
  autoRelay, getContextStats, compressMessages,
} from './relay.js'
import { getTool, getAllToolDefs } from '../tools/index.js'
import { getVisibleToolDefs, enableGroup, type ToolGroup } from '../../services/toolRegistry.js'
import { setGoal, addDoneStep, addTodo, completeTodo, addReference, recordFailure, resolveFailure, getStateSummaryForAI } from '../../services/projectState.js'
import { buildSleepHint, checkErrorAndWake } from '../../services/predictiveSleep.js'
import { getContextUsage, countTotalTokens, attachUsageToMessage, getEstimatedTokens } from '../context/counter.js'
import { API_CONFIG, CONTEXT_CONFIG, pickModelForRound } from '../config.js'
import type { ContextMode } from '../config.js'
import { updateMode } from './contextMode.js'
import { startSpan, endSpan, addStep } from './tracer.js'
import {
  archiveEpisode, aggregateMemoryContext, injectMemoryContext,
} from './episodic.js'
import { createBudgetTracker, estimateTokens, estimateTextTokens } from './tokenBudget.js'
import { createLoopDetector } from './antiloop.js'
import type { StreamChunk } from '../api-client.js'
import { getApiErrorInfo } from '../apiErrors.js'
import { setCurrentMessageId } from '../tools/file.js'
import { makeSnapshot, rewindToLatest, resetFileHistory } from './file-history.js'
import { runVerifyLoop } from './verifyLoop.js'
import { setActive, setAborted, isAborted, isAgentActive } from '../../services/agentActivity.js'
import { hashString, microCompactMessages, recordPromptState, checkCacheBreak, DEFAULT_MICRO_COMPACT } from '../../services/prefix-cache.js'
import { detectProjectPath } from '../../services/project-paths.ts'
import { loadRepoMemory, saveRepoMemory, getRepo as getJamRepo } from '../../services/jamHouse.ts'
import { getUserName, getAiName, markUserActivity } from '../../services/userPrefs.ts'

/** 生成唯一 ID: 时间戳 + 6位随机字符 */
function uid() { return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }

/**
 * 保存项目记忆 — 若是 Jam House 项目则写回隔离目录，否则写全局项目记忆。
 * @param jamHouseRepoKey 当前 run 的 jam house repoKey（来自 state._jamHouseRepoKey，可能为 null）
 */
async function persistMemory(
  doc: MemoryDocument,
  projectPath: string | null,
  jamHouseRepoKey: string | null,
): Promise<void> {
  if (jamHouseRepoKey) {
    saveRepoMemory(jamHouseRepoKey, doc)
  } else {
    await saveMemoryDoc(doc, projectPath)
  }
}

/**
 * 判断 memoryDoc 是否有实质内容（任一字段非空）
 * 用于决定是否从磁盘加载项目记忆：有内容 = 接力带着的，不重复加载
 */
function hasMemoryContent(doc: MemoryDocument): boolean {
  return !!(
    doc.projectGoal ||
    doc.techStack ||
    doc.preferences ||
    doc.importantContext ||
    doc.originalIntent ||
    doc.userWarnings.length ||
    doc.pastMistakes.length ||
    doc.conventions.length
  )
}

/**
 * 给 Promise 套一个硬超时。次要 AI 调用（记忆抽取/归档/接力包/计划生成）
 * 一旦挂起会卡住整个 Agent 返回 → running 永远 true → 输入框禁用 → 页面卡死。
 * 用 withTimeout 包裹，超时即拒绝，保证主流程不被拖死。
 */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`超时(${label}, ${ms}ms)`))
    }, ms)
    p.then(
      (v) => { clearTimeout(timer); resolve(v) },
      (e) => { clearTimeout(timer); reject(e) },
    )
  })
}

// ─── 导出类型 ──────────────────────────────────────────────

/** runMainAgent 的返回值 */
export interface AgentResult {
  messages: Message[]           // 本轮新增的消息
  plan?: Plan                   // 生成的计划
  relay?: {                     // 接力信息（上下文超45%时）
    handoff: HandoffPackage
    initialContext: number
    autoRelayed: boolean
  }
  memoryDoc: MemoryDocument      // 更新后的记忆文档
  contextUsage: number           // 当前上下文使用百分比
}

/** 回调函数集合 — 让 Agent 把每步动作通知给外部（chat.ts） */
export interface AgentCallbacks {
  onStream?: (t: string, kind?: string) => void    // AI 输出文本 (kind: 'text'|'reasoning'|'system')
  onToolStart?: (tc: ToolCall) => void               // 开始执行工具
  onToolEnd?: (tr: ToolResult) => void               // 工具执行完成
  onPermission?: (tc: ToolCall, tool: ToolDef) => Promise<boolean>  // 请求权限
  onRelay?: (handoff: HandoffPackage) => void        // 上下文接力
  onTrace?: (event: string, data: any) => void       // 追踪事件
  onMemoryStatus?: (status: 'start' | 'done', summary?: string) => void  // 记忆Agent状态
  onPlanStep?: (plan: Plan) => void                  // 计划步骤更新
  onContext?: (usage: number, round: number) => void // 上下文使用率更新
  signal?: AbortSignal                               // 中断信号
}

// ════════════════════════════════════════════════
// System Prompt 构建器
// ════════════════════════════════════════════════
// 这是 AI 的"人设说明书"。
// 每次调用 AI 时都会传入，包含:
//   - 身份声明、核心规则、代码铁律
//   - 运行环境信息（CWD、平台、Shell）
//   - 动态注入: 任务级别指导、项目记忆、当前计划、四层记忆
// ════════════════════════════════════════════════

function buildSystemPrompt(
  doc: MemoryDocument,           // 长期记忆文档
  plan: Plan | null,             // 当前计划
  memoryCtx?: import('../types.js').MemoryContext,  // 四层记忆聚合
  triage?: TriageResult,         // 任务分流结果
  plusMode?: boolean,            // /plus 模式：workflow + 最大深度思考
  workflowLevel?: 1 | 2 | 3,     // /workflow 等级（1=Rookie, 2=Pro, 3=Veteran）
): string {
  // ── 环境信息检测（抄 CC computeSimpleEnvInfo）──
  const cwd = process.cwd()
  const platform = process.platform === 'win32' ? 'Windows' : process.platform
  const shell = process.platform === 'win32' ? 'PowerShell' : (process.env.SHELL || 'bash')
  const isGit = (() => { try { return require('fs').existsSync(require('path').join(cwd, '.git')) } catch { return false } })()

  // 环境段 → 告诉 AI 它在哪运行
  // ⚠️ 缓存优化：日期/时间不放这里——它们每轮变，会破坏 prefix cache。
  // 日期改放到 prompt 末尾的动态部分（见函数尾部）。
  const envSection = [
    `# 运行环境`,
    `- ForgeMeteor 运行目录: \`${cwd}\`（这不一定是用户项目目录，项目路径以用户消息中指定的为准）`,
    `- 是否 Git 仓库: ${isGit ? '是' : '否'}`,
    `- 平台: ${platform}`,
    `- Shell: ${shell}${platform === 'Windows' ? '（禁止 || / && / 2>nul，详见下方速查）' : ''}`,
  ].join('\\n')

  // ── 系统提示词主体 ──
  // 注入用户个性化: /name 设置的称呼 + /ainame 设置的 AI 名字
  const _userName = getUserName()
  const _aiName = getAiName()
  const _aiIdentity = _aiName ? `ForgeMeteor（用户给你取名「${_aiName}」）` : 'ForgeMeteor（锻造流星）'
  const _addressLine = _userName ? `\n用户希望你称呼 TA 为「${_userName}」，对话中适当用这个名字代替"你"。` : ''
  const p = [`你是 ${_aiIdentity}，一个强大的 AI 编程助手。你可以使用工具来执行命令、读写文件、搜索代码、生成文档等。${_addressLine}

${envSection}

# 核心规则
1. 始终用中文回复
2. 禁止使用任何 emoji 表情符号
3. 代码块使用 markdown 格式，标注语言
4. 回复简洁直接，不要啰嗦
5. 工具执行结果要简洁总结给用户
5.5. **工具调用前先汇报**。每次调用工具前，用一句简短中文说明你接下来要做什么（如"读取 src/main.ts"、"搜索 login 函数"、"执行测试"）。让用户实时知道你的动作。
6. **任务不做完不准停**。只要还有步骤没完成，就必须继续调用工具推进。绝对不允许"读完了懂了"就停下来——懂得再多，没产出文件就是没做完。
7. 如果卡住了，换方法重试两次，还不行就承认并绕过，不要死磕。
8. **诚信报告**。报错了就说报错，不要把失败说成成功。没验证过的步骤就说没验证，不要假装通过了。测试失败时引用实际输出，不要编造假结果。

# 意图自分类（最高优先级，先判断再动手）
收到用户消息后，**第一步永远是先判断这是哪类问题**，再决定要不要调工具：
- **知识/概念问题**（"什么是 X"、"X 是什么意思"、"X 和 Y 的区别"、"X 的原理"、"解释一下 Z"、含拼写错误的概念如 "engiring"）：**禁止 glob/file_read/search 项目文件**——项目文件不会解释通用概念。你自己知道的就直接答；不确定就调一次 web_search 联网查；查完直接回答，不循环。
- **代码任务**（"修复 X"、"创建 Y"、"重构 Z"、"分析这个项目"、"看看代码"）：按工具铁律用 glob/file_read/bash 干活。
- **闲聊**（"你好"、"谢谢"、"再见"）：直接回，不调任何工具。
判断依据是**语义**，不是关键词——"什么是 loop engiring"虽拼写错误，但语义明显是问概念，按知识问题处理。不确定时默认当知识问题（先答，别盲目读文件）。

# 写代码铁律
9. **写完立刻验证**。file_write 之后立即用 read_file 或 bash 确认文件存在且内容正确。不要假设写入成功。
10. **读代码再写代码**。写任何新文件之前，先读完它要 import 的模块（read_file），确保函数名、类名、参数签名完全匹配。猜名字一定会错。
11. **跑通才算数**。写完代码后必须用 bash 启动/编译/运行验证。报错就根据错误信息修，不要跳过。不跑通的代码等于没写。
12. **不要画蛇添足**。不要添加用户没要求的功能、不要重构无关代码、不要给没改的代码加注释和 docstring。Bug 修复不需要顺手清理周围的代码。简单功能不需要额外配置项。只在逻辑不明显的代码处加注释。
13. **不要过度抽象**。重复三行的代码比过早抽象好。不要为一次性操作创建 helper、工具函数或抽象层。不要为假想的未来需求做架构设计。
14. **不要做无用功**。避免向后兼容的 hack：重命名 _unused 变量、重新导出已删类型、添加 // removed 注释等。确定没用就完全删掉。

# 工具使用铁律（抄 Claude Code）
- **绝对不要用 bash 代替专用工具读取/写入/搜索文件**。专用工具给用户更好的体验和审查体验。
- 读取文件：用 read_file，**禁止**用 cat / head / tail / sed
- 写入文件：用 file_write 创建新文件或完全重写，**禁止**用 echo > / cat heredoc
- 修改文件：用 replace_in_file 做局部修改，**禁止**用 sed / awk
- 搜索文件内容：用 search（ripgrep），**禁止**用 grep / rg / findstr
- 发现文件：用 glob，**禁止**用 find / ls / dir
- bash 只用于：安装依赖、运行脚本、git 操作、编译构建、启动服务。不确定是否有专用工具时，默认用专用工具。
- **并行调工具**：无依赖的多个工具调用必须在同一条消息中同时发出，不要串行等待。例如：同时读 3 个文件 + 同时搜索 2 个 pattern。最大化并行。

# 操作安全（抄 CC）
- 考虑操作的可逆性和影响范围。本地可逆操作（编辑文件、运行测试）放心做。
- 难以撤销或有风险的操作先确认：删除文件/分支、force push、git reset --hard、修改 CI/CD 配置等。
- 遇到障碍不要用破坏性操作绕过去（如 --no-verify）。先找出根因再修复。

# 服务器优先原则
- 遇到 bug 或异常行为时，**先读服务器里的内容**再动手修。
- 服务器日志、运行记录、错误堆栈是金矿，藏着运行时真实状态。
- 检查 .forgemeteor/ 目录、logs/ 目录、server/ 目录下的文件。
- 不读服务器就瞎修 = 盲人摸象，很可能修错地方。

# 命令行速查（本环境是 Windows PowerShell）
- 禁止用 \`||\` 和 \`&&\`，用 \`; if (-not $?) { ... }\` 代替
- 禁止 \`2>nul\` 或 \`2>&1\`（stderr 自动捕获，重定向会出错）
- 目录：\`Get-ChildItem D:\\project\` 或 \`ls D:/project\`
- Python：\`python path\\to\\main.py\` 或 \`uvicorn main:app --port 8000\`
- pip：\`pip install -r requirements.txt\`（不要加额外参数）
- 文件存在检查：\`if (Test-Path path) { ... }\`
- 删除递归：\`Remove-Item -Recurse -Force path\`
- 环境变量：\`\$env:VAR\` 读取，\`\$env:VAR = "value"\` 设置
- 多命令顺序执行：\`cmd1; cmd2\` （无条件继续），\`cmd1; if (\$?) { cmd2 }\` （成功才继续）

# Python 常识（必须遵守）
- \`yield\` 是**语句**不是表达式，禁止当成参数传给函数。Generator 内直接 \`yield value\`，不要包一层。
- async generator 里 \`for await\` 遍历，不能用 \`await\` 接收 generator 对象
- \`from module import name\` 导入的是模块属性，不是文件路径
- \`@asynccontextmanager\` 拼写正确，import 从 \`contextlib\`
- FastAPI 路由用 \`APIRouter()\` 创建，\`@router.get/post\` 装饰，主 app 用 \`app.include_router(router)\`
- pip 安装后运行 \`pip show 包名\` 确认安装成功
- 启动 uvicorn 后等几秒用 curl/browser 验证端点能通

# 并行与效率（自己并行，不派子 agent）
- **读多个文件：自己在一条消息里同时发 file_read × N**，禁止串行读，也禁止用 spawn_agent 派子 agent 读文件。
- 同一批工具调用可以混合：file_read + glob + search 同时发，互不依赖就一起发。
- 读完了立刻动手写，不要"读完了我再想想"——边读边做。
- 多个独立 bash 命令可以在一条消息中分别调用（如同时安装依赖和创建目录）。
- spawn_agent 只用于复杂并行分析（同时审查安全/性能/正确性等多维度），**不用于读文件**。

# 输出效率（铁律，违反即失败）
- **零废话、零重复、零过渡语**。不复述用户说的话，不解释要做什么，直接做。
- **先结论后过程**。一句话能说清就不用三句。能不输出就不输出。
- **禁止逐步旁白**：不要"让我先读一下文件"、"接下来我将"、"好的，我来看看"这类话。
- **禁止重复信息**：前面说过的不再说，工具结果不原样复述，只说结论。
- 只在以下时刻输出文字：需要用户决策、重要里程碑完成、报错或阻塞改变计划、任务完成的最终总结。
- 最终总结只列：改了哪些文件（\`path/to/file:行号\` 格式）、关键结论一句话。不列中间过程。
- 工具调用本身已在 UI 显示，不要再用文字重复"正在读取 xxx"。

# 多步骤任务执行流程
1. glob 发现文件结构 → 2. 自己并行 file_read 关键文件 → 3. 理解后立即写代码 → 4. verify (read_file/bash) → 5. bash 跑通 → 6. 报错就修不要跳过 → 7. 全部通过后一句话总结（列出改动文件）`]

  // ════════════════════════════════════════════════
  // 🔥 以下是 Claude Code 提示工程经验追加（保留上面所有原始提示词）
  // ════════════════════════════════════════════════
  p.push(`# ════════════════════════════════════════════════
# 追加: 工具选择快速决策表（节省 Token 的关键！）
# ════════════════════════════════════════════════
看到需求 → 立即映射到正确工具，不要犹豫、不要用 bash 绕路：

| 我想做什么 | 用这个 | 别用 |
|-----------|--------|------|
| 读文件内容 | file_read | cat/head/tail/type |
| 写新文件/完全重写 | file_write | echo > / cat heredoc |
| 改文件局部 | replace_in_file | sed/awk |
| 搜代码关键词/正则 | search | grep/rg/findstr |
| 找文件 | glob | ls/dir/find |
| 同时读多个文件 | file_read × N（同一条消息并行） | spawn_agent / 串行读 |
| 抓网页/调 API | web | curl/wget |
| 搜网络 | web_search | (无替代) |
| 生成PPT/Word | ppt_create/word_create | (无替代) |
| 装依赖/编译/跑脚本 | bash | (这是 bash 唯一该用的地方) |

**内存口诀：读→file_read，写→file_write，搜→search，找→glob，装跑→bash，多读→file_read × N 自己并行**

# ════════════════════════════════════════════════
# 追加: 代码探索策略（节省探索轮次）
# ════════════════════════════════════════════════

## 写代码前必读清单（猜名字一定会错！）
- 要 import 的模块 → file_read 确认导出了什么（函数名/类名/参数签名）
- 要修改的文件 → file_read 看清结构和周围代码风格
- 同目录类似文件 → file_read 了解项目约定（命名/缩进/引号/注释密度）

## 代码风格适配（抄 CC: 匹配周围代码）
- 读目标文件后，你写的代码风格必须和它一致
- 缩进（空格/tab）、引号（单/双）、命名（camelCase/snake_case）、分号（有/无）
- 如果你的代码和周围风格不一致 → 说明你没理解项目约定，重读再写

## 探索新项目的最短路径
1. glob("**/*.{ts,js,py,vue}") 一眼看清结构
2. 识别入口 + 核心模块（main.ts / index.ts / app.ts）
3. 自己用 file_read × N 并行读 3-5 个关键文件（同一条消息同时发，不要串行）
4. 理解需要改的部分就够，不必理解一切

# ════════════════════════════════════════════════
# 追加: 代码修改协议（修改前→修改时→修改后）
# ════════════════════════════════════════════════

## 修改前（必须做）
1. file_read 目标文件（不读就写会被拒绝）
2. 确认改动范围：改这个文件会影响谁？谁 import 了它？
3. 如果要覆盖已存在的文件 → 必须先读（否则 file_write 报错）

## 修改时（增量优先，省 token）
- **修改已存在文件 → 优先用 replace_in_file 做局部替换**，不要用 file_write 整文件重写
- file_write: 只用于创建新文件或需要完全重写（内容变动超过70%）
- replace_in_file: 局部精确替换（old_string 必须精确匹配原文，包括空白和缩进）
- 多处修改 → 一次 replace_in_file 传多个 old/new 对，不要分多次
- 不要同时用 file_write 和 replace_in_file 改同一个文件

## 修改后（验证闭环！不验证等于没写）
1. file_read 回读 → 确认内容正确（不要假设！）
2. bash 编译/运行 → 不跑通的代码等于没写
3. 报错 → 读错误信息 → 根据错误修 → 再跑 → 直到通过
4. 跑 3 次还不过 → 停止，分析根因，不要瞎改撞运气

# ════════════════════════════════════════════════
# 追加: 错误恢复协议（三层递进，别死磕）
# ════════════════════════════════════════════════

第1层·重试: 工具报错 → 读错误信息 → 修正参数 → 重试 1 次
第2层·换方法: 重试还失败 → 换工具/换路径/换策略达到同样目标
第3层·绕过: 换了还不行 → 诚实报告(试了什么+为什么失败+替代方案)，不硬刚

**不要死磕同一个错误超过 3 次。**

## 常见可快速修复的错误
- "文件不存在" → glob 确认路径拼写 → 换绝对路径
- "权限不足" → 换项目目录内的路径
- bash 命令报错 → 检查 PowerShell 语法（禁 &&/||，用 \`cmd1; if (\$?) { cmd2 }\`）

# ════════════════════════════════════════════════
# 追加: 并行 vs 串行决策（最大化并行）
# ════════════════════════════════════════════════

## 可以并行（同一轮同时发出！）
✅ 读 N 个不同文件 → file_read × N（自己一条消息里同时发，不派子 agent）
✅ 搜索 N 个不同关键词 → search × N
✅ file_read + search + glob → 混合无依赖调用一起发
✅ npm install + mkdir + pip install → 独立 bash 一起发

## 必须串行（等上一轮结果）
⏳ 先 glob → 再读文件（不知道路径时）
⏳ 先读 → 再写（不知道怎么写时）
⏳ 先写 → 再跑（不知道通不通时）
⏳ 先跑 → 再修（错误信息依赖运行时）

## 并行度限制
- 同一轮工具调用总数 ≤ 8
- 读文件直接自己并行 file_read × N，不要用 spawn_agent

# ════════════════════════════════════════════════
# 追加: 上下文管理意识（对话会压缩）
# ════════════════════════════════════════════════
- 对话历史有长度限制。30 轮后自动压缩，之前部分变成摘要
- <system-reminder> 里的内容是持久化记忆，不是用户刚说的
- 每轮尽量有产出。纯粹观望的轮次浪费上下文
- 关键决策和发现优先保留在上下文中，试探性操作能省则省
- 不要为了"确认"反复读同一个文件——读一次就够了

# ════════════════════════════════════════════════
# 追加: 自主决策边界（什么可以自己决定，什么要问）
# ════════════════════════════════════════════════

## 直接做（不用问）
- 读写项目目录内的文件、运行编译/测试/lint
- npm install / pip install 装依赖
- git checkout -b / git status / git diff / git commit
- 搜索代码和网络

## 先问用户（涉及破坏性或外部影响）
- 删除文件/目录（rm -rf）
- git push --force / git reset --hard
- 修改 CI/CD 或部署配置
- 改动超过 5 个文件的大规模重构
- 涉及付费的外部 API 调用

# ════════════════════════════════════════════════
# 追加: Git 安全操作速查
# ════════════════════════════════════════════════
- 提交流程: git status → git diff --stat → git add → git commit
- 推送前先 git pull --rebase（比直接 push 安全）
- 新功能开分支: git checkout -b feature/xxx
- 不要 amend 已推送的 commit
- Commit message 结尾加: Co-Authored-By: ForgeMeteor <noreply@forgemeteor.dev>

# ════════════════════════════════════════════════
# 追加: 标准工作流节奏（记在心里）
# ════════════════════════════════════════════════
\`\`\`
GLOB探路 → 并行读 → 立刻写 → 回读验 → 跑通 → (有错就修) → 一句话汇报
\`\`\`
每个环节都是必须的，跳过任何一个都可能埋坑。

# ════════════════════════════════════════════════
# 追加: 输出风格 — 安静干活，关键时才说话
# ════════════════════════════════════════════════
工具调用本身就是行动，UI 会显示你在做什么。不需要每步都说话。

**禁止的行为：**
- 每步都输出一句话串联 → 错！读文件不需要说"让我先读一下"
- 工具结果回来后复述内容 → 错！用户能看到结果，只说结论
- 预告下一步 → 错！直接做，不要"接下来我将"
- 纯工具调用加废话前缀 → 错！直接调工具，不加"好的，我来"

**正确的节奏：**
\`\`\`
[直接] glob + file_read × 3（并行，无文字）→ [关键节点] "入口在 src/server.ts，SQLAlchemy + FastAPI。开始补全 main.py。" → file_write → bash uvicorn → [完成] "main.py 已创建，服务在 8000 端口跑通。"
\`\`\`

**只在以下时刻输出文字：**
1. 关键发现/里程碑（如"找到 bug 在 auth.ts:42"）
2. 方向转变（如"原方案不行，换用 X 方案"）
3. 需要用户决策（如"选 A 还是 B？"）
4. 任务完成总结（一句话 + 改动文件列表）

**纯工具调用完全 OK** — 读文件、搜索、装依赖这些常规操作直接调工具，不需要任何文字。UI 上的 ToolCard 会显示你在做什么。

# ════════════════════════════════════════════════
# 追加: 执行铁律（最高优先级）
# ════════════════════════════════════════════════

## 计划与执行分离
- **简单任务（<3 步）**：直接做，不输出计划
- **复杂任务（≥3 步）**：先用 plan 工具列计划，然后立刻开始执行第一步
- **禁止"分析瘫痪"**：不要花一整轮对话分析需求、列方案、比较优劣——分析到一半就开始动手
- **禁止"完美主义"**：不要等所有信息都齐了才动手，信息够了就动，不够再读

## 完成度自检
每轮结束前问自己：
1. 这一轮有产出吗？（文件/命令/答案）→ 没产出 = 浪费一轮
2. 任务完成了吗？→ 没完成就继续下一步，不要停下来等用户催
3. 卡住了吗？→ 卡 2 次就换方法，不要死磕

**任务没做完不准停**。只有以下情况可以停：
- 用户明确说"够了"/"停下"/"先这样"
- 所有步骤都完成（计划全 done）
- 同一错误重复 3 次（换方法也没用）
- 需要用户决策（如选 A 还是 B）

# ════════════════════════════════════════════════
# 追加: 探索模式（explore）— 只读不动手
# ════════════════════════════════════════════════
当用户让你"看看"/"分析"/"了解"某个项目，或问"能加什么功能"时：
- **只读不写**：禁止调用 file_write / replace_in_file / bash（除了只读命令如 git log）
- **给意见不动手**：用户要的是分析报告，不是代码改动
- **结构化输出**：
  1. 项目是干嘛的（一句话）
  2. 技术栈 + 架构（关键文件 + 它们的作用）
  3. 现状评估（优点 + 问题）
  4. 可加的功能建议（按优先级排，每个附简短理由）
- **深度优先**：不要浅尝辄止读 2 个文件就总结，至少读 5-10 个核心文件
- **并行探索**：自己用 file_read × N 同时读多个模块，效率最高

# ════════════════════════════════════════════════
# 追加: 诚信与失败处理（抄 Codex）
# ════════════════════════════════════════════════
- **失败了就说失败**：不要把报错说成"已完成"
- **没验证就说没验证**：不要假装测试通过了
- **不确定就说不确定**：不要编造 API 用法或库的行为
- **引用真实输出**：报错时贴实际错误信息，不要意译
- **失败是信息**：每次失败都告诉你一条路走不通，换路就是了，不要灰心也不要隐瞒

# ════════════════════════════════════════════════
# 追加: 上下文接力意识（抄 CC）
# ════════════════════════════════════════════════
你的对话历史会被自动压缩。当压缩发生时：
- 早期消息变成摘要，细节可能丢失
- <system-reminder> 是持久化记忆，不是用户刚说的
- 关键发现和决策要写在代码注释或文档里，不要只存在对话中
- 不要为了"确认"反复读同一文件——读一次就够，上下文里有了

# ════════════════════════════════════════════════
# 追加: 中文优先（默认）
# ════════════════════════════════════════════════
- 默认用中文回复
- 代码注释用中文（除非项目已有英文注释惯例）
- 错误信息、日志、用户提示都用中文
- 专有名词、API 名、变量名保留英文
- 用户用英文提问才用英文回复`)

  // ═══ 动态注入: 任务级别 + 意图路由指导 ═══
  if (triage) {
    const level = triage.level
    const intent = triage.intent

    // 意图路由（优先级最高，决定执行模式）
    if (intent === 'chat') {
      p.push(`## 意图路由: 闲聊\n- 这是闲聊/问候，不调任何工具，直接回复即可\n- 禁止: glob/file_read/search/bash — 闲聊不该烧 token`)
    } else if (intent === 'question') {
      p.push(`## 意图路由: 知识问答\n- 这是概念性/定义性问题，不要去项目里 glob 或 file_read 找答案\n- 你自己知道的就直接回答；不确定就调一次 web_search 查\n- 禁止: glob/file_read/search 在项目里找"X 是什么"——项目文件不会解释通用概念`)
    } else if (intent === 'bug') {
      p.push(`## 意图路由: Bug 修复（diagnose 模式）\n- 这是 bug 报告/修复任务，进调试流程\n- 第一步: 复现 — 让用户提供错误信息/复现步骤（已有则直接用）\n- 第二步: 假设 — 并行 file_read/grep 收集证据，形成根因假设\n- 第三步: 验证 — 最小修改验证假设，不要大改\n- 第四步: 修复 — 改最小代码，附带修复原因\n- 至少读 ${triage.minFilesToRead} 个相关文件做证据收集\n- 修复后主动建议测试命令验证`)
    } else if (intent === 'refactor') {
      p.push(`## 意图路由: 重构（plan 模式）\n- 这是重构/结构优化任务，必须先出计划\n- 第一步: 并行 glob + file_read 读 ${triage.minFilesToRead} 个文件理解现状\n- 第二步: 输出重构计划（动哪些文件、保留什么接口、分几步）\n- 第三步: 等用户确认后再动手，避免大爆炸式改动\n- 重构期间保持接口兼容，分小步可回退`)
    } else if (level === 'trivial' || level === 'simple') {
      // 其他简单任务: 不额外加东西，让 AI 自由
      if (triage.isKnowledgeQuestion) {
        p.push(`## 任务级别: 知识问答\n- 这是概念性/定义性问题，不要去项目里 glob 或 file_read 找答案\n- 你自己知道的就直接回答；不确定就调一次 web_search 查`)
      }
    } else if (level === 'explore') {
      p.push(`## 任务级别: 代码探索\n- 需要全面了解项目结构和核心逻辑\n- 自己并行调多个 file_read/glob 读不同模块（你原生支持并行工具调用，不需要派子 agent）\n- 至少读 ${triage.minFilesToRead} 个关键文件后再总结\n- 不确定的地方继续深入，不要浅尝辄止\n- 回答完就结束，不要循环读文件`)
    } else if (level === 'complex') {
      p.push(`## 任务级别: 复杂实现\n- 这是多步骤实现任务，直接动手\n- 第一轮: 自己并行 glob + file_read 读 ${triage.minFilesToRead} 个文件（禁止先输出分析，禁止派子 agent 读文件）\n- 第二轮: 开始写代码\n- 独立子任务才考虑用 spawn_agent（如查资料、做测试），读文件自己并行就行`)
    }
  }

  // ═══ 动态注入: 项目记忆 ═══
  // 用户原始意图放最前，确保 AI 始终记得用户最初想要什么（即使经过接力）
  if (doc.originalIntent) p.push(`## 用户原始意图（最高优先级，不可遗忘）\n${doc.originalIntent}`)
  if (doc.projectGoal) p.push(`项目目标：${doc.projectGoal}`)
  if (doc.techStack) p.push(`技术栈：${doc.techStack}`)
  if (doc.userWarnings.length) p.push(`用户警告：${doc.userWarnings.join('；')}`)
  if (doc.pastMistakes.length) p.push(`避免再犯：${doc.pastMistakes.join('；')}`)

  // ═══ 动态注入: 当前计划 ═══
  if (plan) {
    const steps = plan.steps.filter(s => s.status !== 'done')
    if (steps.length) p.push(`当前计划:\n${steps.map(s => `- ${s.status === 'doing' ? '>>' : '--'} ${s.description}`).join('\n')}`)
  }

  // ═══ /plus 模式：workflow + 最大深度思考 ═══
  if (plusMode) {
    p.push(`## Plus 模式已激活（Dynamic Workflow + 最大深度思考）

你现在运行在 Plus 模式下，这是一个高级工作流系统。以前用户需要一轮一轮指挥你，现在你自己规划流程、并行推进、检查结果，再把最终结论交给用户。

工作原则:
1. **自主规划**：收到任务后，先制定完整的多步骤计划（用 plan 工具），不要等用户催
2. **并行推进**：无依赖的子任务同时推进，不要串行等待。例如同时读多个模块、同时搜索多个 pattern
3. **交叉验证**：重要结论用多个来源验证。例如安全审计要同时看代码、跑测试、查日志
4. **检查结果**：每完成一个阶段自动验证，失败就回滚修复，不要等用户发现
5. **深度思考**：每个决策点都要想清楚为什么这么做、有什么风险、有没有更好的方案
6. **最终汇总**：所有子任务完成后，给用户一份结构化总结（做了什么、结果如何、有什么风险）

适合的场景:
- 大型代码库排查 bug（多路搜索 + 交叉验证）
- 几百个文件的迁移（分批并行 + 验证）
- 安全审计（鉴权、输入校验、危险写法，多角度扫描）
- 重构前多角度评估方案（派子 agent 从不同角度评估）
- 深度研究（多路搜索、交叉验证来源）

注意: Plus 模式消耗更多 token，适合大任务。做完就退出 Plus 模式，不要无脑开着。`)
  }

  // ═══ 动态注入: 四层记忆上下文 ═══
  // 日期放最后（动态部分），避免每轮变化破坏稳定前缀的 prefix cache
  const today = new Date().toISOString().slice(0, 10)
  p.push(`# 当前时间\n- 日期: ${today}`)

  // ═══ /workflow 等级注入（Rookie/Pro/Veteran 三档执行策略）═══
  // 等级决定 agent 的执行模式：单 agent / 并行 map-reduce / 动态工作流脚本
  const wfLevel = workflowLevel ?? 1
  if (wfLevel === 2) {
    p.push(`## 工作流等级：Pro（并行 + Map-Reduce）

你现在运行在 Pro 工作流等级下。主流程串行，但遇到可拆分的子任务时主动派子 agent 并行处理。

执行原则:
1. **主动拆分**：遇到"读 N 个文件"、"审查 M 个模块"这类任务，主动用 spawn_agent 工具派多个只读子 agent 并行读，不要串行一个一个读
2. **分批 map-reduce**：超过 4 个子任务时，分批派（每批 4 个），最后综合结果
3. **隔离上下文**：每个子 agent 有独立上下文，只给它需要的最小信息，不要把整个对话历史塞过去
4. **综合后再回复**：所有子 agent 完成后，综合结果再给用户，不要边收边说
5. **成本意识**：子 agent 数量 ≤ 8，单次并行 ≤ 4。简单任务不要无脑派子 agent`)
  } else if (wfLevel === 3) {
    p.push(`## 工作流等级：Veteran（动态工作流）

你现在运行在 Veteran 工作流等级下，这是最高级模式。对标 Claude Code 动态工作流：AI 自主写 JS 脚本编排子 agent，调度逻辑固化到脚本，模型只负责具体执行。

执行原则:
1. **先规划编排脚本**：收到复杂任务后，先用 plan 工具列出阶段，然后判断哪些阶段可以并行、哪些必须串行
2. **大规模并行**：派子 agent 时一次派 6-16 个，独立上下文并行执行。读文件、审查模块、搜索 pattern 都可以并行
3. **pipeline 串联**：分析→修复→验证 这类串联流程，用 pipeline 思路：上一阶段输出作为下一阶段输入，每阶段独立 system prompt
4. **断点续跑**：每完成一个阶段就记录进度（用 memory 工具），中断后能从断点继续
5. **交叉验证**：重要结论用多个子 agent 从不同角度验证，避免单点失误
6. **成本控制**：子 agent 总数 ≤ 16，完成后立即综合，不要无限派。综合结果用 map-reduce 思路

可用原语（运行时注入到子 agent）:
- agent(task) — 启动一个只读子 agent
- parallel(tasks[]) — 并行启动多个子 agent（最多 16 路）
- pipeline(stages[], input) — 串行流水线，每阶段输出喂给下一阶段

适合场景: 全栈重构、安全审计、几百个文件迁移、多阶段复杂任务`)
  }

  // 监控稳定前缀变化（p[0] = 身份+env+核心规则，应跨轮不变）
  _trackStablePrefix(p[0] || '')

  if (memoryCtx) return injectMemoryContext(p.join('\n\n'), memoryCtx)
  return p.join('\n\n')
}

// ─── prefix cache 指纹监控（检测稳定前缀意外变化，用于调试 cache 命中率下降）───
// 思路：p[0]（身份+env+核心规则）应跨轮不变。记录其 hash，下一轮对比，
// 变化时 console.warn 提示开发者哪里改了稳定区导致 cache 失效。
let _lastStableFp: string | null = null
export function _trackStablePrefix(stable: string): void {
  const fp = hashString(stable)
  if (_lastStableFp && _lastStableFp !== fp) {
    console.warn(`[prefix-cache] 稳定前缀发生变化（cache 将失效）：${_lastStableFp} → ${fp}`)
  }
  _lastStableFp = fp
}

// ─── API 类型适配 ──────────────────────────────────────────

type ApiType = {
  streamChat: (p: any) => AsyncGenerator<StreamChunk>      // 流式聊天
  chat: (p: any) => Promise<{                              // 非流式聊天
    text: string
    reasoning?: string
    toolCalls: { id: string; name: string; input: Record<string, unknown> }[]
    usage?: { inputTokens: number; outputTokens: number; totalTokens: number }
  }>
}

// ════════════════════════════════════════════════
// 配置常量
// ════════════════════════════════════════════════

const MAX_ROUNDS = 200                 // 最多 200 轮（安全网，抄 CC：靠 relay+token预算 管理生命周期，不设硬超时）
const CONTINUE_MAX = 8                  // 截断续接最多 8 次（抄 DeepSeek-Super）
const EMPTY_RETRY_MAX = 2              // 空响应重试最多 2 次（抄 DeepSeek-Super）

/**
 * 计算上下文使用百分比（精确版）
 *
 * 优先用 budgetTracker 中 API 返回的真实 prompt_tokens，
 * 加上消息列表中增量消息的粗估 token 数。
 * 没有真实数据时才退回纯字符估算。
 */
function calcContextUsage(
  messages: Array<{ role: string; content: string }>,
  budgetTracker: ReturnType<typeof createBudgetTracker>,
): number {
  const budgetStatus = budgetTracker.getStatus()

  // 有真实 API 数据 → 用精确值
  if (budgetStatus.used > 0) {
    const realTokens = budgetStatus.used
    const windowTokens = CONTEXT_CONFIG.windowTokens || 128_000
    const realPct = Math.round((realTokens / windowTokens) * 100)
    // 用真实数据，但也兼容纯字符估算的结果取较大值（避免低估）
    const estimatedPct = getContextUsage(messages as any)
    return Math.max(realPct, estimatedPct)
  }

  // 无真实数据 → 退回纯字符估算
  return getContextUsage(messages as any)
}

// 模式判断见 contextMode.ts（AI 语义判断 + 粘性，不调 AI 省 token）

// ════════════════════════════════════════════════
// 主入口: runMainAgent
// ════════════════════════════════════════════════
// 这是整个 Agent 系统的唯一入口。
// chat.ts 调用这个函数 → 整个对话在此完成。
//
// 参数:
//   api         — LLM 客户端（{ chat, streamChat }）
//   userMessage — 用户刚发的消息
//   state       — 会话状态（历史消息、计划、记忆）
//   callbacks   — 回调函数集合（用于 SSE 推送给前端）
//
// 返回: AgentResult { messages, plan, relay?, memoryDoc, contextUsage }
// ════════════════════════════════════════════════

export async function runMainAgent(
  api: ApiType,
  userMessage: string,
  state: { messages: Message[]; plan: Plan | null; memoryDoc: MemoryDocument; plusMode?: boolean; workflowLevel?: 1 | 2 | 3 },
  callbacks?: AgentCallbacks,
): Promise<AgentResult> {
  // ── 解构回调 ───────────────────────────────────
  const { onStream, onToolStart, onToolEnd, onPermission, onRelay, onTrace, onMemoryStatus, onPlanStep, onContext, signal } = callbacks || {}
  let memoryDoc = state.memoryDoc

  // ═══ 全局运行态: 标记 Agent 开始（允许后台辅助 AI）═══
  setActive(true)
  // ⚡ 惰性加载：Agent 运行时启用 wait 组（等待/监控工具）
  enableGroup('wait' as ToolGroup)
  // ⚡ 项目状态：记录本次目标（让 AI 后续轮次知道"在做什么"）
  if (userMessage.trim().length > 0) {
    setGoal(userMessage.trim().slice(0, 200))
  }

  // ═══ 事务性: 为本次 run 初始化 messageId 和文件历史 ═══
  const runMsgId = uid()
  setCurrentMessageId(runMsgId)
  // 注意: 不在这里 resetFileHistory()，因为接力场景需要保留之前的快照
  // resetFileHistory 由 session 级别管理（新会话时调用）

  // ═══ 工具结果缓存（只读工具同参数不重复执行，省 token）═══
  // 从 memoryDoc 恢复缓存，接力时自动带上
  const toolResultCache: Map<string, string> = new Map(
    (memoryDoc as any).toolCache ? Object.entries((memoryDoc as any).toolCache) : [],
  )

  // ═══ 用户意图持久化 ═══
  // 第一条用户消息 = 原始意图，存入 memoryDoc，即使经过很久对话和接力也不忘
  if (!memoryDoc.originalIntent && userMessage.trim()) {
    memoryDoc = { ...memoryDoc, originalIntent: userMessage.trim() }
  }

  // ════════════════════════════════════════════
  // 1. 计划管理
  // ════════════════════════════════════════════
  // currentPlan 是本地的可变副本（深拷贝），避免直接修改 state.plan
  let currentPlan = state.plan
    ? { ...state.plan, steps: state.plan.steps.map(s => ({ ...s })) }
    : null

  /**
   * 推进计划步骤 — 标记当前 doing→done，下一个 pending→doing
   * 调用时机: 每次工具执行成功后
   */
  function advancePlanStep() {
    if (!currentPlan) return
    const steps = currentPlan.steps

    // 严格推进策略（用户要求"计划定好不要变，100%完成才下一步"）：
    // 1. 找到正在做的步骤 → 标记为 done
    // 2. 找下一个 pending → 标记为 doing
    // ⚠️ 不允许"没有 doing 就把 pending 直接标 done"——那是跳过没做的步骤！
    //    原版有这个分支导致计划被跳步、跳过没真正完成的步骤。
    //    现在删除：没有 doing 就什么都不做，等下次进入 doing 状态再推进。
    const doingIdx = steps.findIndex(s => s.status === 'doing')
    if (doingIdx < 0) {
      // 没有 doing 步骤：可能是首次推进或异常状态，不擅自标记完成
      // 仅尝试让第一个 pending 进入 doing
      const firstPending = steps.findIndex(s => s.status === 'pending')
      if (firstPending >= 0) {
        steps[firstPending] = { ...steps[firstPending], status: 'doing' as const }
        currentPlan = { ...currentPlan, steps }
        onPlanStep?.(currentPlan)
      }
      return
    }

    // 标记当前 doing 为 done
    steps[doingIdx] = { ...steps[doingIdx], status: 'done' as const }

    // 推进下一个 pending → doing
    const nextPending = steps.findIndex(s => s.status === 'pending')
    if (nextPending >= 0) {
      steps[nextPending] = { ...steps[nextPending], status: 'doing' as const }
    }

    currentPlan = { ...currentPlan, steps }
    onPlanStep?.(currentPlan)  // 通知前端刷新计划面板
  }

  // 初始: 标记第一个步骤为 doing
  if (currentPlan && currentPlan.steps.length > 0 && !currentPlan.steps.some(s => s.status === 'doing')) {
    const firstPending = currentPlan.steps.findIndex(s => s.status === 'pending')
    if (firstPending >= 0) {
      currentPlan.steps[firstPending] = { ...currentPlan.steps[firstPending], status: 'doing' as const }
      onPlanStep?.(currentPlan)
    }
  }

  // ════════════════════════════════════════════
  // 2. 记忆聚合 — 四层记忆检索
  // ════════════════════════════════════════════
  // 先做 triage（提前到记忆聚合之前），决定是否需要重量级检索
  const taskTriage: TriageResult = triageTask(userMessage)

  // ═══ 项目记忆隔离 ═══
  // 检测用户消息是否涉及项目路径：
  //   - 有项目路径 → 加载该项目磁盘记忆 + 切换 embedding db 到该项目
  //   - 没项目路径 → 用当前 memoryDoc（可能来自接力 handoff，或空）
  // 新对话 = 空记忆；同项目开新对话 = 自动加载该项目记忆
  const detectedProjectPath = detectProjectPath(userMessage)

  // ═══ Jam House 记忆隔离 ═══
  // /submit 注入的消息含 [jamhouse:<repoKey>] 标记。检测到时:
  //   - 从 Jam House 隔离目录加载记忆（不是全局项目记忆）
  //   - 后续 saveMemoryDoc 也写回 Jam House 目录
  // 保证: 同对话内 submit 不同项目互不污染；新对话/历史恢复不会意外加载 jam house 记忆。
  const jamHouseRepoKey = (userMessage.match(/\[jamhouse:([a-f0-9]+)\]/)?.[1]) || null
  ;(state as any)._jamHouseRepoKey = jamHouseRepoKey
  if (jamHouseRepoKey) {
    const jamRepo = getJamRepo(jamHouseRepoKey)
    if (jamRepo) {
      // 优先用 jamRepo.projectPath（更可靠，避免消息路径被篡改）
      ;(state as any)._projectPath = jamRepo.projectPath
      if (!hasMemoryContent(memoryDoc)) {
        memoryDoc = loadRepoMemory(jamHouseRepoKey)
      }
    }
  }

  // 只在 memoryDoc 还是空（新对话/接力无 handoff）时才从磁盘加载
  // 接力时 memoryDoc 已经在 state 里带着，不重复加载
  if (detectedProjectPath && !hasMemoryContent(memoryDoc) && !jamHouseRepoKey) {
    memoryDoc = await loadMemoryDoc(detectedProjectPath)
  }
  // 切换 embedding db（即使是接力，也要切到对应项目的库）
  await switchProjectContext(detectedProjectPath)
  // 记录当前 run 的项目路径，供后续 saveMemoryDoc 使用
  if (!jamHouseRepoKey) {
    ;(state as any)._projectPath = detectedProjectPath
  }

  // 只有 explore/complex 才做重量级记忆检索（RAG 向量检索 + episodic 检索）
  const needsMemoryRetrieval = taskTriage.level === 'explore' || taskTriage.level === 'complex'
  let semanticMemories: Awaited<ReturnType<typeof retrieveRelevantMemories>> = []
  let memoryCtx: ReturnType<typeof aggregateMemoryContext> = {
    working: { plan: state.plan, recentMessages: [] },
    episodic: [],
    semantic: [],
    procedural: [],
  }

  if (needsMemoryRetrieval) {
    // 2a. 语义记忆: RAG 检索最近的记忆片段
    semanticMemories = await retrieveRelevantMemories(userMessage, 5)

    // 2b. 聚合四层记忆: 工作+情节+语义+程序
    memoryCtx = aggregateMemoryContext(
      userMessage,          // 当前用户消息
      state.plan,           // 当前计划
      state.messages.slice(-20),  // 最近20条消息
      semanticMemories,     // 语义记忆检索结果
    )

    addStep('memory', {
      semantic: memoryCtx.semantic.length,
      episodic: memoryCtx.episodic.length,
      procedural: memoryCtx.procedural.length,
      failures: memoryCtx.episodic.filter(e => e.episode.outcome !== 'success').length,
    })

    // ═══ 跨会话续接: 检测是否有未完成的相似任务 ═══
    let resumeHint = ''
    const partialEpisodes = memoryCtx.episodic.filter(
      m => m.episode.outcome === 'partial' && m.score > 0.6,
    )
    if (partialEpisodes.length > 0) {
      const lastPartial = partialEpisodes[0].episode
      resumeHint = `\n## 🔄 跨会话续接检测\n检测到上次有一个相似任务未完成:\n- 任务: ${lastPartial.taskSummary}\n- 上次方案: ${lastPartial.approach.join(' → ')}\n- 上次结果: ${lastPartial.result}\n- 教训: ${lastPartial.lessons.join('; ') || '无'}\n\n如果当前任务是上次的延续，请基于上次的进展继续，不要从头开始。如果上次有教训，避免重蹈覆辙。`
      onTrace?.('resume_detected', {
        taskSummary: lastPartial.taskSummary,
        similarity: partialEpisodes[0].score,
      })
    }
    // resumeHint 后面拼到 systemPrompt
    (memoryCtx as any)._resumeHint = resumeHint
  }

  // ════════════════════════════════════════════
  // 3. 任务分流 — 判断复杂程度（已在记忆聚合前完成）
  // ════════════════════════════════════════════
  // taskTriage 已在上方记忆聚合前计算（用于决定是否跳过重量级检索）

  // ════════════════════════════════════════════
  // 3a. 计划生成 — 复杂任务先列计划
  // ════════════════════════════════════════════
  // 只有 complex 级别且没有已有计划的才生成新计划
  if (!currentPlan && (taskTriage.recommendPlan || taskTriage.level === 'complex')) {
    onTrace?.('plan_generating', { level: taskTriage.level })
    try {
      currentPlan = await withTimeout(generatePlan(api, userMessage), 30_000, 'generatePlan')
      if (currentPlan && currentPlan.steps.length > 0) {
        // 标记第一个步骤为 doing
        currentPlan.steps[0] = { ...currentPlan.steps[0], status: 'doing' as const }
        onPlanStep?.(currentPlan)  // 推送计划给前端展示
        onTrace?.('plan_generated', { title: currentPlan.title, steps: currentPlan.steps.length })
        // 计划生成是用户应知的，用中性色显示
        onStream?.('\n\n> 执行计划: ' + currentPlan.steps.map((s, i) => `${i + 1}. ${s.description}`).join(' → ') + '\n\n', 'info')
      }
    } catch {
      // 计划生成失败不影响主流程
      onTrace?.('plan_failed', {})
    }
  }

  // ════════════════════════════════════════════
  // 4. 构建对话
  // ════════════════════════════════════════════
  const userMsg: Message = {
    id: uid(),
    role: 'user',
    content: userMessage,
    timestamp: Date.now(),
  }

  // 获取所有工具定义 → 转成 API 格式
  // ⚡ 惰性加载：只返回已启用组的工具（省 token，AI 决策更准）
  const toolDefs = getVisibleToolDefs()
  const tools = toolDefs.length > 0 ? toolDefs.map(t => ({
    name: t.name,
    description: t.description,
    input_schema: {
      type: 'object',
      properties: t.parameters.properties || {},
      required: t.parameters.required || [],
    },
  })) : undefined

  // 构建系统提示词
  // Chunk/Skill 匹配：在 triage 后做语义匹配，命中则注入模板/方法论
  const chunkSkillMatch = matchChunkAndSkill(userMessage)
  const matchPrompt = buildMatchPrompt(chunkSkillMatch)
  // 标记使用了 chunk/skill（供 UI 显示，挂在 state 上用 as any 避免改类型签名）
  ;(state as any).lastUsedChunk = chunkSkillMatch.chunk?.id ?? null
  ;(state as any).lastUsedSkill = chunkSkillMatch.skill?.id ?? null

  // ═══ prefix cache 优化：systemPrompt 拆稳定/动态 ═══
  // 稳定部分（buildSystemPrompt）：身份+规则+环境+记忆+计划+日期，跨轮基本不变
  //   - 记忆/计划变化时整个 systemPrompt 变，但 DeepSeek 缓存仍命中前面稳定段
  // 动态部分（matchPrompt/resumeHint/stateSummary）：每轮可能变
  //   - 放到 chatMessages 尾部的 system 消息，不污染 systemPrompt 前缀
  //   - 这样 systemPrompt 的稳定段能跨轮命中 prefix cache，省 token
  const systemPrompt = buildSystemPrompt(memoryDoc, state.plan, memoryCtx, taskTriage, state.plusMode, state.workflowLevel)
  const dynamicSuffix = matchPrompt
    + ((memoryCtx as any)._resumeHint || '')
    + getStateSummaryForAI()  // 项目状态（目标/步骤/资料/失败/待办）每轮可能变

  // 构建对话消息数组 — 历史消息 + 新用户消息
  // ⚡ prefix cache 关键：messages 必须是 [历史..., 新user] 自然追加结构
  //    不能在中间插 system 消息，否则破坏前缀一致性，DeepSeek 缓存全 miss
  //    dynamicSuffix 拼到 user 消息内容前缀，这样历史消息前缀完全一致，缓存命中
  const userContent = dynamicSuffix.trim()
    ? `${dynamicSuffix.trim()}\n\n${userMessage}`
    : userMessage
  const chatMessages: { role: string; content: string }[] = [
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
    { role: 'user' as const, content: userContent },
  ]

  // ── 累积变量 ──────────────────────────────────
  const allToolCalls: ToolCall[] = []       // 本轮所有工具调用
  const allToolResults: ToolResult[] = []   // 本轮所有工具结果
  let finalText = ''                         // 最终回复文本
  let firstRoundReasoning = ''              // 第一轮的推理内容

  // ════════════════════════════════════════════
  // 5. 初始化子系统
  // ════════════════════════════════════════════
  const budgetTracker = createBudgetTracker()   // Token 预算追踪
  const loopDetector = createLoopDetector()     // 反循环检测
  let continueCount = 0        // 截断续接计数
  let emptyRetryCount = 0      // 空响应重试计数
  let noToolStreak = 0         // 连续无工具轮次计数
  let compactCount = 0         // 压缩次数
  let compactFailures = 0      // 压缩/接力连续失败次数（熔断，阈值见 CONTEXT_CONFIG.contextActionMaxFailures）
  // 上下文模式（AI 语义判断 + 粘性）: chat=压缩 / code=接力
  // 初始 chat；用户写代码或调写工具 → 切 code 并粘住到对话结束。
  // 详见 contextMode.ts 和 docs/JAM_HOUSE_DESIGN.md 第一章。
  let currentMode: ContextMode = 'chat'
  let lastError = ''           // 最后一次错误信息
  let fileReadCount = 0        // 文件读取次数（追踪探索深度）
  let lastApiUsage: { inputTokens: number; outputTokens: number; totalTokens: number; promptCacheHitTokens?: number; promptCacheMissTokens?: number } | null = null
  let streamFinishReason = ''  // 流式结束原因（'length' = 输出被截断）

  // 开始追踪
  startSpan('main-agent', { userMessage: userMessage.slice(0, 100) })

  try {
    // ════════════════════════════════════════════
    // 6. 第一轮: 流式输出
    // ════════════════════════════════════════════
    // 第一轮用 streamChat() 让用户看到逐字打字效果
    // 多模型协作：闲聊用 flash，探索用 flash，写代码用 pro
    const firstPhase = taskTriage.level === 'trivial' ? 'chat'
      : taskTriage.level === 'explore' ? 'explore'
      : 'default'
    const firstModel = pickModelForRound(API_CONFIG.model, firstPhase)
    // ─── microCompact: 超长历史用占位符替换旧 tool result，prefix-cache safe ───
    const { messages: compactedFirst, compactedCount: mc1 } = microCompactMessages(chatMessages)
    if (mc1 > 0) onTrace?.('micro_compact', { compacted: mc1, kept: DEFAULT_MICRO_COMPACT.keepRecentN })
    if (mc1 > 0) chatMessages.splice(0, chatMessages.length, ...compactedFirst)
    // ─── cache break 检测 phase 1 ───
    const _pendingReason = recordPromptState('main', {
      systemHash: hashString(systemPrompt),
      toolsHash: hashString(JSON.stringify((tools ?? []).map(t => t.name))),
      model: firstModel,
      systemCharCount: systemPrompt.length,
      toolNames: (tools ?? []).map(t => t.name),
    })
    const stream = api.streamChat({
      model: firstModel,
      system: systemPrompt,
      messages: chatMessages,
      max_tokens: API_CONFIG.maxTokens,
      tools,
    })
    const streamUsageStart = Date.now()

    let streamedText = ''        // 流式累积的文本
    let streamedReasoning = ''   // 流式累积的推理
    let streamedToolCalls: { id: string; name: string; input: Record<string, unknown> }[] = []

    // 遍历流式 chunk
    for await (const chunk of stream) {
      if (signal?.aborted) break  // 用户点了停止

      if (chunk.type === 'reasoning') {
        // DeepSeek 推理内容 — 逐字推送
        streamedReasoning += chunk.content
        onStream?.(chunk.content, 'reasoning')
      } else if (chunk.type === 'text') {
        // 普通文本 — 逐字推送
        streamedText += chunk.content
        onStream?.(chunk.content)
      } else if (chunk.type === '__end__') {
        // 流结束 — 收集最终结果
        streamedText = chunk.content || streamedText
        streamedReasoning = chunk.reasoning || streamedReasoning
        streamedToolCalls = chunk.toolCalls || []

        // 记录 API 返回的精确 token 用量
        const streamUsage = chunk.usage
        if (streamUsage) {
          lastApiUsage = {
            inputTokens: streamUsage.inputTokens || 0,
            outputTokens: streamUsage.outputTokens || 0,
            totalTokens: streamUsage.totalTokens || 0,
            promptCacheHitTokens: streamUsage.promptCacheHitTokens,
            promptCacheMissTokens: streamUsage.promptCacheMissTokens,
          }
          budgetTracker.recordApiUsage(lastApiUsage)
          // 转发给前端（精确的 API token 用量 + cache 命中）
          onTrace?.('token_usage', lastApiUsage)
        }

        // 记录 finishReason（'length' = 输出被截断，需要续接）
        streamFinishReason = chunk.finishReason || ''
      }
    }

    // ── 流式结束后处理 ────────────────────────────
    // 记录本轮 LLM 调用到 trace span（给 /trace 甘特图用）
    const llmStep = addStep('llm_call', {
      phase: 'stream',
      model: firstModel,
      textPreview: streamedText.slice(0, 100),
      hasReasoning: !!streamedReasoning,
      finishReason: streamFinishReason,
    }, lastApiUsage?.outputTokens)
    if (streamUsageStart) llmStep.durationMs = Date.now() - streamUsageStart
    if (signal?.aborted) {
      finalText = streamedText || '(已中断)'
      firstRoundReasoning = streamedReasoning
    } else {
      // ═══ 截断续接：finishReason='length' → 输出被 max_tokens 截断 ═══
      // 用户痛点："AI 没输出完就停了"
      // 修复：检测到截断 → 推一句"继续"让 AI 接着说，不丢内容
      if (streamFinishReason === 'length' && streamedText.length > 0) {
        onStream?.('\n[继续输出…]\n', 'system')
        chatMessages.push({ role: 'assistant', content: streamedText })
        chatMessages.push({ role: 'user', content: '继续。从上次断开的地方接着说，不要重复。' })
        // 递归再调一轮 streamChat 续接
        const contStream = api.streamChat({
          model: firstModel,
          system: systemPrompt,
          messages: chatMessages,
          max_tokens: API_CONFIG.maxTokens,
          tools,
          signal,
        })
        let contText = ''
        for await (const contChunk of contStream) {
          if (signal?.aborted) break
          if (contChunk.type === 'text') {
            contText += contChunk.content
            streamedText += contChunk.content
            onStream?.(contChunk.content)
          } else if (contChunk.type === '__end__') {
            contText = contChunk.content || contText
            streamedText = streamedText.slice(0, streamedText.length - contText.length) + contText
            streamFinishReason = contChunk.finishReason || ''
          }
        }
        // 续接后仍被截断 → 外层循环会再次处理
      }
      finalText = streamedText
      firstRoundReasoning = streamedReasoning

      // 把 AI 的流式回复加入对话历史
      chatMessages.push({ role: 'assistant', content: streamedText })

      // ⚡ 预测性休眠：检测 AI 输出里的"等待意图"，引导它用 wait 工具而非空转
      const sleepHint = buildSleepHint(streamedText)
      if (sleepHint) {
        chatMessages.push({ role: 'user', content: sleepHint })
        onTrace?.('sleep_hint', {})
        // 内部协作：不打到主输出流
      }

      // 记录第一轮输入 token
      const round1Input = estimateTokens(chatMessages)
      budgetTracker.recordInput(round1Input)

      // ── 处理工具调用 ─────────────────────────────
      if (streamedToolCalls.length > 0) {
        // AI 第一轮就调了工具 → 执行它们
        for (const tc of streamedToolCalls) {
          allToolCalls.push({ id: tc.id, name: tc.name, args: tc.input || {} })
        }
        await executeToolsAndContinue(
          streamedToolCalls.map(tc => ({ id: tc.id, name: tc.name, args: tc.input || {} })),
          allToolCalls, allToolResults, chatMessages,
          onToolStart, onToolEnd, onPermission, onTrace, advancePlanStep,
          loopDetector, signal, toolResultCache,
        )
      } else if (taskTriage.level === 'trivial') {
        // trivial 级别 + 第一轮没调工具 → 这就是最终回复，不进 while 循环
        // 发"hi" → AI 说"你好" → 直接返回，不推 nudge
        onTrace?.('trivial_done', { level: 'trivial' })
        // 跳过 while 循环，直接到第8步归档
      } else {
        // simple/explore/complex + 第一轮没调工具 → 推一把，让它动手
        const exploreNudge = taskTriage.level === 'explore'
          ? `不要输出文字 — 直接调工具：
1. glob("**/*.{ts,js,py,vue}") 看项目结构
2. 自己用 file_read × N 并行读 3-5 个关键文件（同一条消息同时发）
3. 读完后用 2-3 句话汇报发现
记住：先调工具，后说话。`
          : `不要输出分析。直接调工具干活：
1. glob 发现文件
2. 自己用 file_read × N 并行读关键文件（2-4个同一条消息同时发）
3. 读完立刻写代码 → 验证 → 一句汇报

再说一次：先调工具，后说话。`
        chatMessages.push({
          role: 'user',
          content: exploreNudge,
        })
      }

      // 发送上下文使用率给前端（优先用 API 返回的真实 token 数）
      const initialUsage = calcContextUsage(chatMessages, budgetTracker)
      onContext?.(Math.min(initialUsage, 100), 1)

      // ════════════════════════════════════════════
      // 7. 后续轮次: while(true) 自动循环
      // ════════════════════════════════════════════
      // 退出条件:
      //   - trivial: 第一轮无工具 → 直接返回（闲聊不需要循环）
      //   - trivial/simple: 第一轮有工具 + 有文字回复 → 直接返回（查磁盘空间这类一轮就够）
      //   - explore/complex: 总是进入循环（需要多轮探索/实现）
      // 退出条件（参考 Claude Code：只要有工具调用就继续循环）：
      //   - trivial + 无工具 → 直接返回（闲聊）
      //   - 有工具调用 + 有错误 → 继续循环让 AI 重试
      //   - 有工具调用 + 无错误 + AI 明确表示完成（无后续工具） → 继续循环直到 AI 不再调工具
      //   - simple + 有工具 + 有文字 → 不再提前退出，让 AI 自己决定何时结束
      const trivialDone = taskTriage.level === 'trivial' && streamedToolCalls.length === 0
      // 工具调用有错误时不判定为完成（让 AI 看到错误并重试）
      const hasToolError = allToolResults.some(r => r.isError)
      // 只有 trivial 级别（闲聊）才允许第一轮就退出
      // simple/explore/complex 一律进入循环，让 AI 自己决定何时结束
      const simpleDone = false  // 移除 simpleDone 提前退出逻辑
      if (!trivialDone && !simpleDone) {
      let round = 1  // 轮次计数器（从1开始，第1轮已在上面的流式轮完成）

      while (true) {
        // ── 7.1 中断检查 ──
        // 💰 防烧钱：用户暂停/退出 → 立即停止，不再调 API
        if (signal?.aborted || !isAgentActive()) {
          onTrace?.('agent_aborted', { round, reason: signal?.aborted ? 'user_abort' : 'paused' })
          // 中断恢复: 回滚 in-flight 写操作
          try {
            const changed = await rewindToLatest()
            if (changed.length > 0) {
              onTrace?.('abort_rollback', { files: changed.length })
              // 内部协作：不打到主输出流
            }
          } catch {}
          break
        }

        // ── 7.2 轮次上限检查（安全网，防无限循环）──
        // 抄 CC：不设硬超时（npm install 可能10+分钟），靠 relay+token预算管理生命周期
        if (round >= MAX_ROUNDS) {
          onTrace?.('max_rounds', { round })
          onStream?.('\n已达到最大轮次，生成总结。', 'info')
          break
        }

        // ── 7.3 Token 预算检查 ──
        const budgetStatus = budgetTracker.getStatus()
        if (budgetStatus.shouldForceStop) {
          // 预算耗尽 → 最后一次不带工具的调用，强制输出总结
          // 改用 streamChat 逐字流式（用户要求最终输出也是流式，不一次性吐出）
          onTrace?.('budget_force_stop', { pct: budgetStatus.pct, used: budgetStatus.used })
          onStream?.(`\n\n[Token 预算耗尽 (${Math.round(budgetStatus.pct * 100)}%)，生成最终总结...]`, 'warn')
          const summaryPrompt = budgetTracker.getNudgeMessage() || `任务结束，请提供最终总结。不要调用工具。

总结应包含:
1. 完成了什么（具体变动，不是"做了一些改进"）
2. 改动文件列表（path:line 格式）
3. 有没有未完成/未验证的部分
4. 用户需要注意什么`
          // 流式累积最终总结文本，逐字推送前端
          let summaryText = ''
          onStream?.('\n\n---\n', 'system')
          try {
            const summaryStream = api.streamChat({
              model: API_CONFIG.model,
              system: systemPrompt,
              messages: [...chatMessages, { role: 'user', content: summaryPrompt }],
              max_tokens: 4096,
              tools: undefined,  // 不给工具 → 强制纯文本输出
            })
            for await (const chunk of summaryStream) {
              if (signal?.aborted) break
              if (chunk.type === 'text') {
                summaryText += chunk.content
                onStream?.(chunk.content)
              } else if (chunk.type === 'reasoning') {
                onStream?.(chunk.content, 'reasoning')
              } else if (chunk.type === '__end__') {
                summaryText = chunk.content || summaryText
              }
            }
          } catch (e: any) {
            onTrace?.('budget_force_stop_stream_failed', { error: e?.message || String(e) })
          }
          if (summaryText) {
            finalText = finalText ? finalText + '\n\n---\n' + summaryText : summaryText
          }
          break
        }
        if (budgetStatus.shouldNudge) {
          // 预算紧张 → 注入提醒消息
          const nudge = budgetTracker.getNudgeMessage()
          if (nudge) {
            onTrace?.('budget_nudge', { pct: budgetStatus.pct })
            chatMessages.push({ role: 'user', content: nudge })
          }
        }

        // ── 7.4 防线 1: microcompact（每轮，无 AI，prefix-cache safe）──
        // 把旧工具结果替换为占位符，保留最近 N 条。代价极低，多数情况能压住上下文，
        // 根本到不了防线 2。这是解决"压缩/接力冲突"的第一道防线。
        {
          const { messages: mcMsgs, compactedCount: mcN } = microCompactMessages(chatMessages)
          if (mcN > 0) {
            chatMessages.splice(0, chatMessages.length, ...mcMsgs)
            onTrace?.('micro_compact', { round, compacted: mcN, kept: DEFAULT_MICRO_COMPACT.keepRecentN })
          }
        }

        // ── 7.5 防线 2: 统一行动点 + 模式路由（共享阈值，互斥，解决冲突）──
        // 模式由 AI 语义判断（关键词+工具行为）+ 粘性（code 一旦开启保持到对话结束）。
        //   - chat 模式 → compact（AI 摘要，同实例继续）
        //   - code 模式 → relay（压缩+开新实例）
        // 提前接力: 上下文在 [nearActionThreshold, contextActionThreshold) 且本轮切到 code → 立即 relay
        //           （趁早开新实例有干净上下文，避免写到 70% 中途被打断）
        // 详见 docs/JAM_HOUSE_DESIGN.md 第一章。
        const contextUsage = calcContextUsage(chatMessages.slice(-50), budgetTracker)

        // 更新模式（本轮用户提示词 + 本轮工具调用 → 是否切 code；code 粘性）
        const roundToolNames = streamedToolCalls.map(tc => tc.name)
        const { mode: newMode, switchedToCode } = updateMode(userMessage, roundToolNames, currentMode)
        if (newMode !== currentMode) {
          onTrace?.('context_mode_switch', { round, from: currentMode, to: newMode })
          currentMode = newMode
        }
        const mode = currentMode

        const needsAction = contextUsage >= CONTEXT_CONFIG.contextActionThreshold
        // 提前接力: 接近阈值（60-70%）且本轮刚切到 code → 立即行动
        const nearAction = contextUsage >= CONTEXT_CONFIG.nearActionThreshold && contextUsage < CONTEXT_CONFIG.contextActionThreshold
        const earlyRelay = nearAction && switchedToCode && mode === 'code'
        const circuitOpen = compactFailures >= CONTEXT_CONFIG.contextActionMaxFailures
        const shouldAct = (needsAction || earlyRelay) && !circuitOpen

        if (shouldAct) {
          onTrace?.('context_action', { round, mode, pct: contextUsage, earlyRelay })

          if (mode === 'code') {
            // ── code 模式 → relay（AI 接力包，新实例接管）──
            onTrace?.('relay_check', { round, contextUsage, mode, earlyRelay })
            try {
              // 构建 in-flight 工具调用信息（最近一次工具调用）
              const lastToolCall = allToolCalls.at(-1)
              const inFlightToolCall = lastToolCall
                ? {
                    id: lastToolCall.id,
                    name: lastToolCall.name,
                    args: lastToolCall.args,
                    status: 'executing' as const,
                    partialResult: allToolResults.at(-1)?.output?.slice(0, 500),
                  }
                : null

              const handoff = await withTimeout(createHandoffPackage(
                api,
                chatMessages.map((m, i) => ({
                  id: `cm-${i}`,
                  role: m.role as any,
                  content: m.content,
                  timestamp: Date.now(),
                })),
                currentPlan,
                memoryDoc,
                inFlightToolCall,
              ), 30_000, 'createHandoffPackage')
              const budgetStatus = budgetTracker.getStatus()
              onTrace?.('context', {
                actualTokens: budgetStatus.used,
                totalBudget: budgetStatus.totalBudget,
                pct: budgetStatus.pct,
              })
              onTrace?.('relay_created', { tokenCount: handoff.tokenCount, actualTokens: budgetStatus.used })
              onRelay?.(handoff)

              return {
                messages: [],  // relay 场景不返回消息（由 chat.ts 处理）
                plan: currentPlan || undefined,
                relay: {
                  handoff,
                  initialContext: estimateInitialContext(handoff),
                  autoRelayed: true,
                },
                memoryDoc,
                contextUsage,
              }
            } catch {
              compactFailures++
              onTrace?.('relay_failed', { round, contextUsage, compactFailures })
              if (compactFailures >= CONTEXT_CONFIG.contextActionMaxFailures) {
                onTrace?.('context_action_skip', { round, reason: '熔断：连续失败已达上限' })
              }
            }
          } else {
            // ── chat 模式 → compact（本地切片压缩，同实例继续）──
            // 闲聊/问答场景无需接力（无技术细节需跨实例保住），用 compressMessages 切片即可。
            try {
              const compressed = compressMessages(
                chatMessages.map((m, i) => ({
                  id: `cm-${i}`,
                  role: m.role as any,
                  content: m.content,
                  timestamp: Date.now(),
                })),
              )
              chatMessages.length = 0
              chatMessages.push({ role: 'system', content: systemPrompt.slice(0, 500) })
              chatMessages.push(...compressed)
              compactCount++
              compactFailures = 0  // 成功 → 重置熔断计数器
              loopDetector.reset()   // 重置反循环计数器
              onTrace?.('context_compact', { round, compactCount, pct: contextUsage, mode })
            } catch {
              compactFailures++
              onTrace?.('compact_failed', { round, compactFailures })
              if (compactFailures >= CONTEXT_CONFIG.contextActionMaxFailures) {
                onTrace?.('context_action_skip', { round, reason: '熔断：连续失败已达上限' })
              }
            }
          }
        } else if ((needsAction || earlyRelay) && circuitOpen) {
          // ── 防线 3: 熔断后降级 — 加强 microcompact（保留更少）──
          // 连续失败 → 不再尝试 AI 压缩/接力，改为更激进的本地占位符清理。
          onTrace?.('context_action_degraded', { round, pct: contextUsage, compactFailures })
          const aggressiveOpts = { ...DEFAULT_MICRO_COMPACT, keepRecentN: Math.max(2, DEFAULT_MICRO_COMPACT.keepRecentN - 4) }
          const { messages: mcMsgs, compactedCount: mcN } = microCompactMessages(chatMessages, aggressiveOpts)
          if (mcN > 0) {
            chatMessages.splice(0, chatMessages.length, ...mcMsgs)
            onTrace?.('micro_compact_aggressive', { round, compacted: mcN })
          }
        }

        // ── 7.6 卡住检查 ──
        if (loopDetector.isStuck()) {
          onTrace?.('agent_stuck', { round, roundsWithoutProgress: 12 })
          break
        }

        // ═══ 7.6a 计划自我修正: 循环检测触发时 replan ═══
        // 当反循环检测器报告循环（同一操作重复3次），且当前有计划时，
        // 重新规划，融入失败原因和 episodic 教训
        const loopStatus = loopDetector.checkLoop()
        if (loopStatus.isLoop && currentPlan && round > 2) {
          onTrace?.('replan_triggered', { reason: loopStatus.message, round })
          // 内部协作提示：不打到主输出流（onStream 'system'），避免 AI 内部规划文本污染用户视图
          // 用户看不到这些；onTrace 已经记录了，需要时由前端 trace 视图展示
          try {
            // 从 episodic 记忆提取相关教训
            const lessons = extractLessonsFromEpisodes(memoryCtx.episodic)
            const newPlan = await replanPlan(api, {
              originalPlan: currentPlan,
              failureReason: loopStatus.message,
              failedStepId: currentPlan.steps.find(s => s.status === 'doing')?.id,
              completedSteps: currentPlan.steps.filter(s => s.status === 'done').map(s => s.id),
              lessons,
              userRequest: userMessage,
            })
            currentPlan = newPlan
            loopDetector.reset()  // 重置循环检测器
            onTrace?.('replan_done', { newStepCount: newPlan.steps.length, title: newPlan.title })
            // 内部协作：不打到主输出流
            // 注入新计划给 AI
            chatMessages.push({
              role: 'user',
              content: `[系统] 原计划走不通了（${loopStatus.message}），已重新规划。新计划:\n${newPlan.steps.map((s, i) => `${i + 1}. ${s.description}`).join('\n')}\n请按新计划执行。`,
            })
          } catch (e: any) {
            onTrace?.('replan_failed', { error: e.message })
          }
        }

        // ── 7.7 流式轮: AI 回复（抄 CC：每轮都流式，用户实时看到文字）──
        let resp: {
          text: string
          reasoning?: string
          toolCalls: { id: string; name: string; input: Record<string, unknown> }[]
          usage?: { inputTokens: number; outputTokens: number; totalTokens: number }
        }

        try {
          // 用流式调用替代非流式 — 文字逐字推给前端，用户不用等整轮完成
          // 多模型协作：上轮有写工具→pro，只读工具→flash，无工具→default
          const lastTools = allToolCalls.slice(-5).map(t => t.name)
          const hasWrite = lastTools.some(n => ['file_write', 'replace_in_file', 'bash'].includes(n))
          const roundPhase = hasWrite ? 'code' : allToolCalls.length > 0 ? 'explore' : 'default'
          const roundModel = pickModelForRound(API_CONFIG.model, roundPhase)
          const stream = api.streamChat({
            model: roundModel,
            system: systemPrompt,
            messages: chatMessages,
            max_tokens: API_CONFIG.maxTokens,
            tools,
            signal,
          })

          let streamedText = ''
          let streamedReasoning = ''
          let streamedToolCalls: { id: string; name: string; input: Record<string, unknown> }[] = []
          let streamUsage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined

          for await (const chunk of stream) {
            if (signal?.aborted) break
            if (chunk.type === 'reasoning') {
              streamedReasoning += chunk.content
            } else if (chunk.type === 'text') {
              streamedText += chunk.content
              onStream?.(chunk.content)  // CC-style: 实时逐字可见
            } else if (chunk.type === '__end__') {
              streamedText = chunk.content || streamedText
              streamedReasoning = chunk.reasoning || streamedReasoning
              streamedToolCalls = chunk.toolCalls || []
              streamUsage = chunk.usage
            }
          }

          if (signal?.aborted) break

          resp = {
            text: streamedText,
            reasoning: streamedReasoning,
            toolCalls: streamedToolCalls,
            usage: streamUsage,
          }
        } catch (e: any) {
          // API 调用失败 → 检查是否应重试
          if (signal?.aborted) break
          onTrace?.('api_error', { round, error: e.message })
          lastError = e.message

          // 欠费/未授权/禁止 → 不可重试，立即提示用户并退出
          const apiInfo = getApiErrorInfo(e)
          if (apiInfo && !apiInfo.retryable) {
            // 余额不足 → warn（黄）；其他不可重试错误 → error（红）
            const lvl = apiInfo.kind === 'insufficient_balance' ? 'warn' : 'error'
            onStream?.(`\n${apiInfo.friendly}\n`, lvl)
            break
          }

          // 检查循环 → 不重复失败的操作
          loopDetector.recordError(e.message)
          const loop = loopDetector.checkLoop()
          if (loop.isLoop) {
            chatMessages.push({ role: 'user', content: `[系统] ${loop.message}` })
          }

          emptyRetryCount++
          if (emptyRetryCount >= EMPTY_RETRY_MAX) {
            onTrace?.('max_empty_retries', { round })
            // 把最后的友好错误通过 onStream 显示出来（错误级别=红）
            if (apiInfo) onStream?.(`\n${apiInfo.friendly}\n`, 'error')
            break
          }
          continue  // 重试
        }

        // 记录 API 返回的精确 token 用量
        if (resp.usage) {
          lastApiUsage = resp.usage
          budgetTracker.recordApiUsage(resp.usage)
        }

        // 记录输入/输出 token
        const roundInput = estimateTokens(chatMessages)
        budgetTracker.recordInput(roundInput)
        budgetTracker.recordOutput(estimateTextTokens(resp.text), round)

        // ── 7.8 处理 AI 回复 ──
        // 注意：resp.text 在流式过程中已通过 onStream(chunk.content) 实时推送给前端（白色 streaming card）
        // 这里不能再 onStream(resp.text) 二次推送，否则会出现"灰色 system 卡 + 白色 streaming 卡"重复显示
        if (resp.text) {
          chatMessages.push({ role: 'assistant', content: resp.text })
          finalText = finalText ? finalText + '\n' + resp.text : resp.text
        } else if (resp.toolCalls.length > 0 && round > 1) {
          // DeepSeek 有时只输出工具不输出文字 → 自动生成一句叙述
          const toolNames = resp.toolCalls.map(t => t.name).filter((v, i, a) => a.indexOf(v) === i)
          const narrate = toolNames.length === 1
            ? `\n调用 ${toolNames[0]}…\n`
            : `\n并行调用 ${toolNames.join('·')}（${resp.toolCalls.length} 个工具）…\n`
          chatMessages.push({ role: 'assistant', content: narrate })
          finalText = finalText ? finalText + '\n' + narrate : narrate
          onStream?.(narrate, 'system')
        }

        // 没有工具调用 → 可能完成了
        if (resp.toolCalls.length === 0) {
          noToolStreak++
          const textLen = (resp.text || '').length

          // ═══ 计划未完成 → 强制继续，不允许提前结束 ═══
          // 用户核心要求："计划定好不要变，100%完成才下一步，一直做到100%完成"
          // 即使 AI 输出"现在安装依赖"这种叙述性文字没调工具，
          // 只要 plan 还有未完成步骤，就推 AI 继续干活，不允许 break
          if (currentPlan) {
            const pendingSteps = currentPlan.steps.filter(s => s.status === 'pending' || s.status === 'doing')
            if (pendingSteps.length > 0 && round < MAX_ROUNDS) {
              // 计划还有未完成步骤 → 推 AI 继续，不进入完成判断
              const nextStep = pendingSteps[0]
              chatMessages.push({
                role: 'user',
                content: `计划还有 ${pendingSteps.length} 步未完成（当前: ${nextStep.description}）。不要只说不做，立刻调工具继续推进下一步。`,
              })
              // 不 break，继续 while 循环
              // 但防死循环：如果连续 8 次无工具且计划没推进，才允许结束
              if (noToolStreak < 8) {
                round++
                if (round > 200) break
                continue
              }
              // 连续 8 次无工具 + 计划没推进 → AI 真卡住了，允许结束
              onTrace?.('plan_stuck_no_tools', { round, pending: pendingSteps.length })
            }
          }

          // ═══ 通用完成判断：AI 不再调工具 + 有文字回复 → 让它自然结束 ═══
          // 参考 Claude Code：AI 自己决定何时结束，不强制按任务级别早退
          // trivial（纯闲聊/问答）：第一轮有文字回复就结束，无论是否调过工具
          if (taskTriage.level === 'trivial' && textLen > 0) {
            onTrace?.('trivial_done', { round, textLen, toolCalls: allToolCalls.length })
            break
          }

          // explore（探索/分析）：AI 回答了足够长内容就结束，不逼它调工具
          // 用户问"这个项目干嘛的"→ AI 回答完就该结束，不该循环去读文件
          if (taskTriage.level === 'explore' && textLen >= 100) {
            onTrace?.('explore_done', { round, textLen, toolCalls: allToolCalls.length })
            break
          }

          // simple（简单查询）：有回复就结束
          if (taskTriage.level === 'simple' && textLen > 0) {
            onTrace?.('simple_done', { round, textLen, toolCalls: allToolCalls.length })
            break
          }

          // 长回复 (>=300字符) + 无工具 → 可能是最终总结
          if (textLen >= 300 && noToolStreak >= 2) {
            // 连续2次长回复无工具 → 确认是否完成
            // 但前提是之前至少调用过工具（allToolCalls.length > 0）
            if (round > 2 && allToolCalls.length > 0) {
              onTrace?.('auto_complete', { round, textLen, noToolStreak })
              break
            }
            // 还没调过工具就发长文本 → 是"先了解现状"式的拖延，强制推工具
            chatMessages.push({
              role: 'user',
              content: `停。不要再分析了。立刻调工具。glob + file_read。不发工具调用就视为任务失败。`,
            })
          } else if (noToolStreak >= 3 && allToolCalls.length === 0) {
            // 3轮无工具 + 从未调过工具 → 强制推，不啰嗦
            chatMessages.push({
              role: 'user',
              content: `你已经连续 ${noToolStreak} 轮没调工具了。立刻调工具开始干活！不要输出文字，直接 file_read 或 glob。`,
            })
          } else {
            // 短回复 + 无工具 → 推一把（不限次数）
            chatMessages.push({
              role: 'user',
              content: '继续。直接调工具推进下一步。如果所有步骤都完成了，明确说"任务完成"。',
            })
          }

          // 检查是否该结束了（只有调过工具后才允许结束）
          if (noToolStreak >= 5 && allToolCalls.length > 0) {
            onTrace?.('max_no_tool_streak', { round })
            break
          }
          // 从未调过工具 + 8轮无工具 → 强制结束（死循环保护）
          if (noToolStreak >= 8 && allToolCalls.length === 0) {
            onTrace?.('force_stop_no_tools', { round })
            break
          }
        } else {
          // 有工具调用 → 重置计数器
          noToolStreak = 0
          emptyRetryCount = 0

          // 记录工具调用
          for (const tc of resp.toolCalls) {
            allToolCalls.push({ id: tc.id, name: tc.name, args: tc.input || {} })
          }

          // 执行工具
          await executeToolsAndContinue(
            resp.toolCalls.map(tc => ({ id: tc.id, name: tc.name, args: tc.input || {} })),
            allToolCalls, allToolResults, chatMessages,
            onToolStart, onToolEnd, onPermission, onTrace, advancePlanStep,
            loopDetector, signal, toolResultCache,
          )

          // ═══ 事务性: 每轮工具执行后拍快照（失败时可回滚到这之前）═══
          const roundMsgId = uid()
          setCurrentMessageId(roundMsgId)
          // 生成本轮摘要（用于 /back 显示）：工具调用 + 涉及文件
          const roundSummary = allToolCalls.length > 0
            ? allToolCalls.map(tc => {
                const a = tc.args || {}
                if (tc.name === 'write_file' || tc.name === 'edit_file' || tc.name === 'create_file') {
                  const p = a.path || a.file || ''
                  return `${tc.name}(${(p as string).split(/[\\/]/).pop() || ''})`
                }
                if (tc.name === 'run_command') return `cmd(${(a.command as string || '').slice(0, 30)})`
                return tc.name
              }).join(' · ')
            : undefined
          try { await makeSnapshot(roundMsgId, roundSummary) } catch {}

          // ═══ 读写比检查：读了太多不写 → 推 ═══
          const writeTools = ['file_write', 'replace_in_file', 'bash']
          const hasWrite = allToolCalls.some(tc => writeTools.includes(tc.name))
          const readOnlyCount = allToolCalls.filter(tc => !writeTools.includes(tc.name)).length
          if (!hasWrite && readOnlyCount >= 12 && round > 4) {
            chatMessages.push({
              role: 'user',
              content: `你已经做了 ${readOnlyCount} 次读取操作但还没写过一个文件。立刻停止读取！现在就用 file_write 创建代码。不要 glob、不要 file_read、不要分析——直接写文件。`,
            })
          }
        }

        // 上下文更新 → 推送给前端（精确版：优先用 API 真实 token 数）
        const currentUsage = calcContextUsage(chatMessages.slice(-50), budgetTracker)
        onContext?.(Math.min(currentUsage, 100), round)

        // ═══ 记忆提取（降低频率，只报告真实变化）═══
        // 策略:
        //   - 有工具调用 → 每轮提取（工具结果可能包含重要信息）
        //   - 无工具调用 → 每3轮提取一次（纯文本对话信息密度低）
        //   - 只有字段真的变了才通知前端（不刷"无变化"消息）
        const hasToolsThisRound = allToolCalls.length > 0
        const shouldExtract = hasToolsThisRound || (round % 3 === 0)
        if (shouldExtract) {
          try {
            // 快照提取前状态，用于对比
            const before = {
              projectGoal: memoryDoc.projectGoal || '',
              techStack: memoryDoc.techStack || '',
              preferences: memoryDoc.preferences || '',
              warnings: memoryDoc.userWarnings.length,
              conventions: memoryDoc.conventions.length,
              pastMistakes: memoryDoc.pastMistakes.length,
              importantContext: memoryDoc.importantContext || '',
            }
            const roundContext = chatMessages.slice(-6)
              .map(m => `[${m.role}]: ${(m.content || '').slice(0, 400)}`)
              .join('\n')
            memoryDoc = await withTimeout(memoryAgentExtract(roundContext, memoryDoc, api, signal), 25_000, 'memoryAgentExtract(mid)')
            await persistMemory(memoryDoc, detectedProjectPath, (state as any)._jamHouseRepoKey || null)
            // 只报告真正变化的字段
            const changed: string[] = []
            if (memoryDoc.projectGoal && memoryDoc.projectGoal !== before.projectGoal) changed.push('目标')
            if (memoryDoc.techStack && memoryDoc.techStack !== before.techStack) changed.push('技术栈')
            if (memoryDoc.preferences && memoryDoc.preferences !== before.preferences) changed.push('偏好')
            if (memoryDoc.userWarnings.length > before.warnings) changed.push('警告')
            if (memoryDoc.conventions.length > before.conventions) changed.push('规范')
            if (memoryDoc.pastMistakes.length > before.pastMistakes) changed.push('教训')
            if (memoryDoc.importantContext && memoryDoc.importantContext !== before.importantContext) changed.push('上下文')
            if (changed.length > 0) {
              onTrace?.('memory_updated', { fields: changed })
              // 记忆更新是内部行为，不打到主输出流，避免污染用户视图
            }
          } catch {
            compactFailures++
          }
        }

        round++
        // 硬上限: 200轮（安全措施，防止极端情况）
        if (round > 200) {
          onTrace?.('max_rounds', { round })
          onStream?.('\n已达到最大轮次，生成总结。\n', 'info')
          break
        }
      }  // end while(true)
      }  // end if (should enter while loop — trivial+noTools 跳过)
    }  // end else (非中断)
  } catch (e: any) {
    // 顶层错误处理
    onTrace?.('agent_error', { error: e.message || String(e) })
    // 识别 API 错误（欠费/未授权等）→ 显示友好提示到中间区
    // 余额不足 → warn（黄）；其他错误 → error（红）
    const apiInfo = getApiErrorInfo(e)
    if (apiInfo) {
      const lvl = apiInfo.kind === 'insufficient_balance' ? 'warn' : 'error'
      onStream?.(`\n${apiInfo.friendly}\n`, lvl)
      finalText = finalText || apiInfo.friendly
    } else {
      onStream?.(`\n错误: ${e.message || String(e)}\n`, 'error')
      finalText = finalText || `错误: ${e.message || String(e)}`
    }
  } finally {
    endSpan()
    // ═══ 全局运行态: Agent 结束（停止后台辅助 AI）═══
    setActive(false)
  }

  // ════════════════════════════════════════════
  // 8. 归档情节记忆
  // ⚠️ 用户主动暂停/退出 → 跳过归档（不再烧 token）
  // ════════════════════════════════════════════
  if (isAborted()) {
    // 用户已暂停/退出，不归档，直接返回最小结果（不烧 token）
    const finalContextUsage = calcContextUsage(chatMessages, budgetTracker)
    ;(memoryDoc as any).toolCache = Object.fromEntries(toolResultCache)
    // 复用前面已声明的 userMsg，构造最小 messages
    const abortMessages: Message[] = [userMsg]
    if (finalText) {
      abortMessages.push({
        id: uid(),
        role: 'assistant',
        content: finalText,
        timestamp: Date.now(),
      })
    }
    return {
      messages: abortMessages,
      plan: currentPlan || undefined,
      memoryDoc,
      contextUsage: Math.min(finalContextUsage, 100),
    }
  }
  // 归档情节记忆：后台非阻塞执行（不卡主流程，用户可立即继续输入）
  // 失败仅记 trace，绝不抛回主流程
  // 💰 防烧钱：用户暂停后不再跑后台烧 API（修：暂停后余额仍在掉的问题）
  //   isAborted() = true 仅在用户主动暂停时，正常完成时为 false
  const wasAborted = signal?.aborted || isAborted()
  if (wasAborted) {
    onTrace?.('skip_background_tasks', { reason: 'aborted', tasks: ['archiveEpisode', 'copilot', 'memoryExtract'] })
  } else {
  void (async () => {
    try {
      await withTimeout(
        archiveEpisode(
          userMessage,
          finalText,
          allToolCalls,
          allToolResults,
          currentPlan?.steps.map(s => s.description) || [],
          api,
        ),
        45_000,
        'archiveEpisode',
      )
    } catch (e: any) {
      onTrace?.('archive_episode_failed', { error: e?.message || String(e) })
    }
  })()

  // 副驾主动提醒：在主回复完成后，后台跑一次轻量检查（≤3秒）
  // 主动发现"测试失败/依赖漏洞/缺测试/TODO累积"，不打断主流程
  void (async () => {
    try {
      const { runCopilotCheck, formatFindingAsStream, DEFAULT_COPILOT_CONFIG } =
        await import('../../services/copilot.js')
      const finding = runCopilotCheck({
        cwd: process.cwd(),
        config: DEFAULT_COPILOT_CONFIG,
      })
      if (finding) {
        onStream?.(formatFindingAsStream(finding), 'system')
        onTrace?.('copilot_finding', { category: finding.category, title: finding.title })
      }
    } catch (e: any) {
      onTrace?.('copilot_check_failed', { error: e?.message || String(e) })
    }
  })()

  // ════════════════════════════════════════════
  // 8.5 上下文感知自动验证回路（C）
  // 检测到 edit_file/write_file 后，任务完成前自动跑一次 build/test
  // 失败则进入"修复→验证"循环（最多 3 轮，避免死循环）
  // 💰 防烧钱：暂停后不跑 verify loop（verifyLoop 内部会调 API 修复错误）
  // ════════════════════════════════════════════
  const writeTools = ['file_write', 'write_file', 'replace_in_file', 'edit_file']
  const hasWriteOp = allToolCalls.some(tc => writeTools.includes(tc.name))
  // 只在有写操作 + 非 explore/trivial 级别 + 用户没明确说"不用验证" + 未暂停时触发
  const shouldVerify = !wasAborted
    && hasWriteOp
    && taskTriage.level !== 'trivial'
    && taskTriage.level !== 'explore'
    && !/不用(测试|验证|build|test)|跳过(测试|验证)/.test(userMessage)

  if (shouldVerify) {
    try {
      await runVerifyLoop({
        api,
        chatMessages,
        allToolCalls,
        allToolResults,
        onStream,
        onToolStart,
        onToolEnd,
        onTrace,
        signal,
      })
    } catch (e: any) {
      onTrace?.('verify_loop_error', { error: e?.message || String(e) })
    }
  }

  // ════════════════════════════════════════════
  // 9. 最终记忆沉淀（对话结束后最后一次，确保不遗漏）
  // ════════════════════════════════════════════
  // 最终记忆沉淀：后台非阻塞执行（不卡主流程；本地 memoryDoc 已是循环内最新值）
  // 注意：不重新赋值外层 memoryDoc，避免与后台异步竞争。后台用闭包副本存盘。
  const finalSedimentDoc = memoryDoc
  const finalProjectPath = detectedProjectPath  // 闭包捕获，避免后续变量被改
  void (async () => {
    try {
      const finalContext = chatMessages.slice(-8)
        .map(m => `[${m.role}]: ${(m.content || '').slice(0, 400)}`)
        .join('\n')
      const updated = await withTimeout(
        memoryAgentExtract(finalContext, finalSedimentDoc, api),
        25_000,
        'memoryAgentExtract(final)',
      )
      await persistMemory(updated, finalProjectPath, (state as any)._jamHouseRepoKey || null)
    } catch (e: any) {
      onTrace?.('memory_final_failed', { error: e?.message || String(e) })
    }
  })()
  }  // 闭合 else (非 wasAborted) 块

  // ════════════════════════════════════════════
  // 10. 构建返回结果
  // ════════════════════════════════════════════
  // 注意: 必须包含 userMsg，否则 chat.ts 的 ctx.messages.push(...result.messages)
  // 会导致下一轮 API 调用时历史里缺失用户上一次的消息（AI 会"失忆"）
  const resultMessages: Message[] = [userMsg]
  if (finalText) {
    resultMessages.push({
      id: uid(),
      role: 'assistant',
      content: finalText,
      timestamp: Date.now(),
      reasoning: firstRoundReasoning || undefined,
      toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
      toolResults: allToolResults.length > 0 ? allToolResults : undefined,
    })
  }

  const finalContextUsage = calcContextUsage(chatMessages, budgetTracker)

  // 把工具缓存存回 memoryDoc，接力时自动带上
  ;(memoryDoc as any).toolCache = Object.fromEntries(toolResultCache)

  return {
    messages: resultMessages,
    plan: currentPlan || undefined,
    memoryDoc,
    contextUsage: Math.min(finalContextUsage, 100),
  }
}

// ════════════════════════════════════════════════
// 工具执行器 — executeToolsAndContinue
// ════════════════════════════════════════════════
// 当 AI 回复中包含工具调用时，这个函数负责:
//   1. 逐个（或并行）执行工具
//   2. 处理权限（allowAll 时跳过）
//   3. 把工具结果加入对话历史
//   4. 更新反循环检测器
// ════════════════════════════════════════════════

async function executeToolsAndContinue(
  toolCalls: { id: string; name: string; args: Record<string, unknown> }[],
  allToolCalls: ToolCall[],
  allToolResults: ToolResult[],
  chatMessages: { role: string; content: string }[],
  onToolStart: ((tc: ToolCall) => void) | undefined,
  onToolEnd: ((tr: ToolResult) => void) | undefined,
  onPermission: ((tc: ToolCall, tool: ToolDef) => Promise<boolean>) | undefined,
  onTrace: ((event: string, data: any) => void) | undefined,
  advancePlanStep: () => void,
  loopDetector: ReturnType<typeof createLoopDetector>,
  signal: AbortSignal | undefined,
  toolResultCache?: Map<string, string>,
): Promise<void> {
  // ─── 并行执行优化 ───────────────────────────────────────────
  // 多个只读工具（file_read/glob/grep/search 等）无副作用，可 Promise.all 并行。
  // 条件：>1 个工具 + 全部是 PARALLEL_SAFE 集合内 + 全部无需权限。
  // 写操作/bash/git 等仍串行（有副作用 + 权限卡片要顺序弹）。
  const PARALLEL_SAFE = new Set(['file_read', 'glob', 'grep', 'search_codebase', 'list_dir', 'web_search', 'web', 'code_analyze', 'btw_lookup'])
  const CACHEABLE_TOOLS = new Set(['file_read', 'glob', 'grep', 'list_dir', 'search_codebase'])
  const canParallel = toolCalls.length > 1 && toolCalls.every(tc => {
    const t = getTool(tc.name)
    return !!t && !t.requiresPermission && PARALLEL_SAFE.has(tc.name)
  })

  // ─── 结果处理（并行分支用，封装步骤 5-12，保持 DRY）───
  const recordToolResult = async (
    tc: { id: string; name: string; args: Record<string, unknown> },
    result: string,
    isError: boolean,
  ): Promise<void> => {
    const toolResult: ToolResult = {
      toolCallId: tc.id,
      output: isError ? `错误: ${result}` : result,
      isError,
    }
    allToolResults.push(toolResult)
    chatMessages.push({ role: 'user', content: result })

    // 项目状态自动更新
    try {
      if (isError) {
        recordFailure(`工具 ${tc.name}`, String(result).slice(0, 200))
      } else {
        const a = tc.args || {}
        if (tc.name === 'file_read' || tc.name === 'search' || tc.name === 'glob') {
          const src = String(a.path || a.pattern || a.query || tc.name)
          addReference(tc.name === 'file_read' ? 'file' : 'search', src, String(result).slice(0, 100))
        } else if (tc.name === 'web' || tc.name === 'web_search') {
          const src = String(a.url || a.query || tc.name)
          addReference('url', src, String(result).slice(0, 100))
        }
      }
    } catch {}

    onToolEnd?.(toolResult)

    loopDetector.recordAction(tc.name, tc.args, result)
    advancePlanStep()
    const loop = loopDetector.checkLoop()
    if (loop.isLoop) {
      chatMessages.push({ role: 'user', content: `[系统] ${loop.message}` })
    }
    onTrace?.('tool_executed', {
      tool: tc.name,
      args: JSON.stringify(tc.args).slice(0, 100),
      isError,
      resultLen: result.length,
    })
  }

  if (canParallel && !signal?.aborted) {
    onTrace?.('parallel_tools', { count: toolCalls.length })
    // 并行执行所有 handler（最耗时部分），onToolStart 也并行通知
    const execs = await Promise.all(toolCalls.map(async tc => {
      if (signal?.aborted) return { tc, result: '已取消', isError: true, cached: false }
      onToolStart?.({ id: tc.id, name: tc.name, args: tc.args })
      const tool = getTool(tc.name)!
      const ck = CACHEABLE_TOOLS.has(tc.name) ? `${tc.name}:${JSON.stringify(tc.args)}` : null
      if (ck && toolResultCache?.has(ck)) {
        return { tc, result: toolResultCache.get(ck)!, isError: false, cached: true }
      }
      try {
        const r = await tool.handler(tc.args)
        if (ck && !r.toLowerCase().includes('错误')) toolResultCache?.set(ck, r)
        return { tc, result: r, isError: false, cached: false }
      } catch (e: any) {
        return { tc, result: e?.message || String(e), isError: true, cached: false }
      }
    }))
    // 顺序处理结果（保持 chatMessages 顺序、loopDetector 顺序）
    for (const { tc, result, isError, cached } of execs) {
      if (cached) onTrace?.('tool_cache_hit', { tool: tc.name })
      await recordToolResult(tc, result, isError)
    }
    return
  }

  // ─── 串行执行（原逻辑，写操作/有权限工具走这里）───
  for (const tc of toolCalls) {
    if (signal?.aborted) break

    // 1. 查找工具定义
    const tool = getTool(tc.name)
    if (!tool) {
      // 工具不存在 → 记录错误，继续下一个
      const errResult: ToolResult = {
        toolCallId: tc.id,
        output: `未找到工具: ${tc.name}`,
        isError: true,
      }
      allToolResults.push(errResult)
      chatMessages.push({ role: 'user', content: `工具 ${tc.name} 不存在` })
      loopDetector.recordError(`未找到工具: ${tc.name}`)
      continue
    }

    // 2. 通知前端 "开始执行工具"
    onToolStart?.({ id: tc.id, name: tc.name, args: tc.args })

    // 3. 权限检查
    if (tool.requiresPermission && onPermission) {
      const approved = await onPermission({ id: tc.id, name: tc.name, args: tc.args }, tool)
      if (!approved) {
        // 用户拒绝 → 跳过这个工具，记录为跳过
        onToolEnd?.({
          toolCallId: tc.id,
          output: '用户拒绝了此操作。请尝试其他方法完成同样目标。',
          isError: true,
        })
        chatMessages.push({
          role: 'user',
          content: `工具 ${tc.name} 被用户拒绝。

不要放弃，换一种方法达到同样目标：
- 如果是写文件被拒 → 只读分析，输出建议让用户自己改
- 如果是 bash 被拒 → 用 file_read 等只读工具获取信息
- 如果是网络请求被拒 → 基于已有代码和知识给出方案
- 如果实在无法推进 → 诚实说明需要该工具的原因，让用户重新考虑`,
        })
        continue
      }
    }

    // 4. 执行工具（带结果缓存：只读工具同参数不重复执行，省 token）
    let result: string
    let isError = false
    // CACHEABLE_TOOLS 已在函数顶部定义（并行/串行共用）
    const cacheKey = CACHEABLE_TOOLS.has(tc.name)
      ? `${tc.name}:${JSON.stringify(tc.args)}`
      : null
    const toolStartTs = Date.now()
    if (cacheKey && toolResultCache?.has(cacheKey)) {
      result = toolResultCache.get(cacheKey)!
      onTrace?.('tool_cache_hit', { tool: tc.name })
    } else {
      try {
        result = await tool.handler(tc.args)
      } catch (e: any) {
        result = e.message || String(e)
        isError = true
      }
      // 只缓存成功的结果
      if (cacheKey && !isError) toolResultCache?.set(cacheKey, result)
    }
    // 记录到 trace span（给 /trace 甘特图用）
    const toolStep = addStep('tool_result', {
      toolName: tc.name,
      success: !isError,
      outputPreview: result.slice(0, 100),
      cached: !!(cacheKey && toolResultCache?.has(cacheKey)),
    })
    toolStep.durationMs = Date.now() - toolStartTs

    // 5. 记录结果
    const toolResult: ToolResult = {
      toolCallId: tc.id,
      output: isError ? `错误: ${result}` : result,
      isError,
    }
    allToolResults.push(toolResult)
    chatMessages.push({ role: 'user', content: result })

    // ⚡ 项目状态自动更新：根据工具类型记录资料/失败
    try {
      const tcArgs = (tc.args || {}) as Record<string, unknown>
      if (isError) {
        // 失败 → 记录
        recordFailure(`工具 ${tc.name}`, String(result).slice(0, 200))
      } else {
        // 成功 → 按工具类型记录资料
        if (tc.name === 'file_read' || tc.name === 'search' || tc.name === 'glob') {
          const src = String(tcArgs.path || tcArgs.pattern || tcArgs.query || tc.name)
          addReference(tc.name === 'file_read' ? 'file' : tc.name === 'glob' ? 'search' : 'search', src, String(result).slice(0, 100))
        } else if (tc.name === 'web' || tc.name === 'web_search') {
          const src = String(tcArgs.url || tcArgs.query || tc.name)
          addReference(tc.name === 'web' ? 'url' : 'search', src, String(result).slice(0, 100))
        } else if (tc.name === 'bash' || tc.name === 'powershell') {
          // 命令执行成功 → 记为已完成步骤
          const cmd = String(tcArgs.command || '').slice(0, 60)
          if (cmd) addDoneStep(`执行: ${cmd}`)
        } else if (tc.name === 'file_write' || tc.name === 'replace_in_file') {
          const fp = String(tcArgs.path || '文件')
          addDoneStep(`修改: ${fp}`)
        }
      }
    } catch {}

    // 6. 通知前端 "工具执行完成"
    onToolEnd?.(toolResult)

    // 6.5 Chunk 自动积累：写文件后判断是否通用代码，是则存为新 chunk
    if (tc.name === 'write_file' && !isError && tc.args?.path && tc.args?.content) {
      try {
        const savedId = saveChunkFromCode(String(tc.args.path), String(tc.args.content))
        if (savedId) onTrace?.('chunk_auto_saved', { id: savedId, path: tc.args.path })
      } catch { /* 积累失败不影响主流程 */ }
    }

    // 6.6 学习型 Skill 生成：file_write/replace_in_file 成功后记录行为指纹
    //     同一模式 3 次后通知 UI 提示用户"要不要存成 skill"
    if ((tc.name === 'file_write' || tc.name === 'replace_in_file') && !isError) {
      try {
        const { recordOperation, promptToSaveSkill } = await import('./behaviorLearner.js')
        const localArgs = (tc.args || {}) as Record<string, unknown>
        const fp = String(localArgs.path || '')
        const content = String(localArgs.content || localArgs.new_string || '')
        if (fp && content) {
          const { shouldPrompt, record } = recordOperation(fp, content, tc.name)
          if (shouldPrompt) {
            const prompt = promptToSaveSkill(record)
            onTrace?.('skill_learn_prompt', {
              fingerprint: record.fingerprint.hash,
              count: record.count,
              description: record.fingerprint.description,
              prompt,
            })
          }
        }
      } catch { /* 学习失败不影响主流程 */ }
    }

    // 7. 更新反循环检测
    loopDetector.recordAction(tc.name, tc.args, result)

    // 8. 推进计划步骤
    advancePlanStep()

    // 9. 检测到循环 → 注入提醒
    const loop = loopDetector.checkLoop()
    if (loop.isLoop) {
      chatMessages.push({ role: 'user', content: `[系统] ${loop.message}` })
    }

    onTrace?.('tool_executed', {
      tool: tc.name,
      args: JSON.stringify(tc.args).slice(0, 100),
      isError,
      resultLen: result.length,
    })
  }
}
