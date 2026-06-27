// ============================================================
// 任务复杂度分层 — CC-style Triage（分流）
// ============================================================
// "Triage" 来自医疗术语"分诊"，这里指对用户请求进行"分流"。
//
// 核心思想: 不是所有任务都同等对待。
//   闲聊"你好"           → 直接回复，不调工具
//   问"依赖什么版本"      → 读1-2个文件就行
//   说"分析这个项目架构"  → 需要多 Agent 并行探索
//   说"搭建全栈学习平台"  → 需要出计划、多 Agent、完整验证
//
// 分4级:
//   Level 0 - TRIVIAL:  闲聊/简单问答 → 不计划、不探索
//   Level 1 - SIMPLE:   具体操作 → 不计划、少量读文件
//   Level 2 - EXPLORE:  探索分析 → 多Agent并行、最少读5文件
//   Level 3 - COMPLEX:  多步实现 → 出计划、多Agent、最少读8文件
//
// 纯启发式匹配（正则），不调 API，零 token 开销，毫秒级响应。
// ============================================================


// ═══════════════════════════════════════════════════
// 聊天检测 — 判断用户是否在闲聊而非提任务
// ═══════════════════════════════════════════════════
export function isChatMessage(text: string): boolean {
  const t = (text || '').trim()
  // 极短消息 (<3字符) → 闲聊
  if (t.length <= 2) return true
  // 极短纯中文 (<5字符且无英文) → 闲聊
  if (t.length <= 4 && !/[a-zA-Z]/.test(t)) return true

  // 匹配闲聊模式
  const chatPatterns = [
    /^(hi|hey|hello|yo|sup|hai|halo)\b/i,                    // 英文问候
    /^(你好|嗨|哈喽|嘿|喂|在吗|在不在|在不|早|早安|晚安|下午好|晚上好|吃了?吗)/, // 中文问候
    /^(谢谢|thanks?|thank you|ok|好的|行|可以|知道了|懂了|明白了|嗯|哦|对|是的|没错)/, // 确认/感谢
    /^(再见|bye|拜拜|88|回头见|下次聊)/,                      // 道别
    /^(哈哈|呵呵|嘿嘿|嘻嘻|笑死|牛逼|厉害|6|666|牛)/,          // 感叹
    /^(what|who|where|when|why|how are you)\b/i,              // 英文简单问句
    /^(你是|你是谁|你叫什么|你多大了|你男的女的)/,              // 对AI的问答
    /^(你能|你会|你可以|你有|你懂|你知).{0,8}(干嘛|干啥|做什么|啥|啥功能|什么|能力|功能)/, // 询问AI能力
    /^(介绍|自我介绍|说说你|描述一下你)/,                       // 自我介绍
    /^(帮我|能不能|可不可以).{0,6}(介绍|说说|讲讲).{0,4}(你|自己)/, // 让AI介绍自己
    /^[一-龥]{1,4}$/,                                         // 1-4个汉字（闲聊）
  ]
  return chatPatterns.some(r => r.test(t))
}

// ─── 类型 ──────────────────────────────────────────────────

export type TaskLevel = 'trivial' | 'simple' | 'explore' | 'complex'

/** 意图路由 — 与 level 正交的维度，决定执行模式
 *  - chat: 闲聊，不烧工具
 *  - question: 知识问答，web_search 或直接答
 *  - bug: bug 修复 → 自动进 diagnose 调试模式
 *  - refactor: 重构 → 自动进 plan 计划模式
 *  - build: 实现/构建
 *  - explore: 探索分析
 *  - general: 通用 */
export type TaskIntent = 'chat' | 'question' | 'bug' | 'refactor' | 'build' | 'explore' | 'general'

/** 分流结果 */
export interface TriageResult {
  level: TaskLevel
  minFilesToRead: number          // 最少应读取的文件数（0 = 不强制）
  recommendMultiAgent: boolean    // 是否推荐用 spawn_agent 并行
  recommendPlan: boolean          // 是否推荐生成执行计划
  reason: string                  // 分类原因（调试用，也会注入 system prompt）
  /** 知识问答类："什么是X"/"X 是什么"/"X 怎么用"等概念性问题
   *  → 不该读项目文件，应该用 web_search 联网查或直接用模型知识答 */
  isKnowledgeQuestion?: boolean
  /** 意图路由：决定执行模式（diagnose/plan/直接答） */
  intent?: TaskIntent
  /** 是否推荐进 diagnose 调试模式（bug 类任务） */
  recommendDiagnose?: boolean
}

// ─── 正则模式库 ────────────────────────────────────────────

/** Level 0: TRIVIAL — 闲聊、极简问答 */
const TRIVIAL_PATTERNS = [
  /^(你好|hi|hello|hey)[\s!！。.]*$/i,                          // 纯问候
  /^(谢谢|thanks|thank|ok|好的|明白了|知道了)[\s!！。.]*$/i,     // 纯确认
  /^what is \d+\s*[+\-*/]\s*\d+/i,                              // what is 2+2 (英文问答)
  /^\d+[+\-*/]\d+[=?]?$/,                                       // 2+2=? (纯算式)
  /^(什么是|什么叫|解释一下|explain)\s*\w{1,10}[?？]?$/,       // 单个简单概念
  /^(怎么|如何|how to)\s*\w{2,6}[?？]?$/,                       // 简单how-to
]

/** Level 1: SIMPLE — 明确的文件/信息查询 */
const SIMPLE_PATTERNS = [
  /读(一下|取)?\s*[\w./\\-]+/,                                  // "读 xxx文件"
  /(看看|查看|显示|show)\s*[\w./\\-]+(文件|配置|内容)?/,       // "看看配置"
  /(依赖|dependencies|package\.json)/,                           // 依赖相关
  /(什么版本|版本号|version)/,                                    // 版本查询
  /(配置文件|config|\.env)/,                                     // 配置相关
  /(端口|port)\s*\d*/,                                           // 端口查询
  /(报错|错误|error|bug)\s*.{0,30}/,                            // 具体错误查询
  /(怎么用|使用方法|usage)\s*.+/,                                // 使用方法
  /(测试|test)\s*.{0,20}/,                                       // 测试相关
]

/** Level 2: EXPLORE — 代码库探索、分析、审查 */
const EXPLORE_PATTERNS = [
  /(看看|探索|分析|了解|研究|review|audit)\s*.{0,10}(项目|代码|代码库|仓库|repo|架构)/,
  /(这个|那个|整个)\s*.{0,5}(项目|代码库|repo).{0,10}(干嘛|干什么|分析|探索|了解|结构|架构|怎么实现)/,
  /(是干嘛的|是什么项目|干什么的|做了什么)/,                       // 项目概述
  /(通读|全面|overview|总结一下)/,                                // 全面分析
  /(代码审查|code review)/,
  /(梳理|理一下|整理).{0,5}(代码|逻辑|流程|架构)/,               // 逻辑梳理
  /(怎么实现|如何实现|实现原理)/,                                  // 实现原理
]

/** Level 3: COMPLEX — 多步实现、架构级任务 */
const COMPLEX_PATTERNS = [
  /(开发|搭建|创建|构建|实现|写|做|build|create|implement|develop)\s*.{0,20}(系统|应用|网站|功能|模块|项目|app|feature)/,
  /(重构|refactor|重写|rewrite|迁移|migrate)/,                    // 重构/迁移
  /(添加|新增|加入|add)\s*.{0,10}(功能|feature|模块|module)/,     // 添加功能
  /(完整|全套|全栈|full.?stack)/,                                  // 全栈项目
  /(部署|deploy|发布|上线|publish|release)/,                       // 部署
  /(数据库|database|api|接口|认证|auth|登录|login|权限)/,          // 后端基础设施
  /(前后端|前后台|客户端.*服务端|server.*client)/,                // 全栈
  /多步骤|多个任务|分几步|按步骤/,                                  // 明确多步
]

// ═══════════════════════════════════════════════════
// 意图路由模式 — bug/refactor 是强信号，决定执行模式
// ═══════════════════════════════════════════════════

/** BUG 意图 — 用户在报告/修复 bug
 *  命中后 recommendDiagnose=true，自动进 diagnose 调试流程 */
const BUG_PATTERNS = [
  /\bbug\b/i,                                                    // 直接说 bug
  /(报错|错误|崩溃|闪退|失败|不工作|坏了|挂了|异常|死掉|卡死|白屏|黑屏)/, // 故障描述
  /\b(exception|traceback|stack trace|crash|panic|segfault)\b/i, // 技术故障
  /(修复|fix|修一下|解决|搞定).{0,20}(bug|错误|报错|问题|崩溃|异常|闪退)/, // 修复任务
  /(为什么|为何|怎么回事|为啥).{0,15}(报错|错误|失败|崩溃|不工作|异常|挂了)/, // 疑问式故障
  /(没法|无法|不能|不能正常).{0,10}(运行|启动|登录|编译|构建|保存|提交)/, // 功能失效
]

/** REFACTOR 意图 — 用户要重构/优化结构
 *  命中后 recommendPlan=true，自动进 plan 计划模式 */
const REFACTOR_PATTERNS = [
  /(重构|refactor|重写|rewrite)/i,                               // 直接说重构
  /(优化|整理|梳理|清理|改善).{0,10}(结构|代码|架构|逻辑|目录|模块)/, // 优化结构
  /(迁移|migrate|升级|改造|拆分|合并).{0,10}(代码|架构|框架|模块|组件)/, // 迁移/拆分
  /(解耦|抽象|封装|提取).{0,10}(公共|复用|通用|重复)/,            // 结构优化
  /(消除|减少).{0,10}(重复|耦合|技术债|dead code)/,              // 消除技术债
]

// ═══════════════════════════════════════════════════
// 知识问答检测 — 软提示，不是硬过滤
// ═══════════════════════════════════════════════════
// 注意：正则扛不住拼写错误（engiring）、口语化、中英混搭。
// 真正的意图判断交给 AI 自己（见 main.ts 系统提示词里的"意图自分类"）。
// 这里只做最明显的模式匹配，作为给 AI 的软提示，
// 命中了就告诉 AI "这看起来像知识问答"，但 AI 仍可基于语义自行判断。
const KNOWLEDGE_QUESTION_PATTERNS = [
  /^(什么是|什么叫|解释一下|说说|讲讲|介绍一下|科普一下)/,   // 中文概念问句
  /^(.+?)\s*是什么(意思|概念|定义)?[?？]?$/,                  // X是什么
  /^(.+?)\s*是干嘛(的|用)?[?？]?$/,                           // X是干嘛的
  /^(how|what|why)\s+(to|is|are|does|do)\s+.+/i,              // 英文 how/what/why
  /^(.+?)\s*的(原理|作用|含义|定义)[?？]?$/,                   // X的原理
]

/** 软检测：是否"看起来像"知识问答。
 *  命中只作为给 AI 的提示，不强制改变行为。
 *  拼写错误/口语化由 AI 语义判断处理。 */
export function isKnowledgeQuestion(text: string): boolean {
  const t = (text || '').trim()
  if (t.length < 3 || t.length > 80) return false
  return KNOWLEDGE_QUESTION_PATTERNS.some(r => r.test(t))
}

// ═══════════════════════════════════════════════════
// 核心函数
// ═══════════════════════════════════════════════════

/**
 * 对用户消息进行复杂度分层
 *
 * 检测顺序很重要 — 后面的模式可能覆盖前面的判断:
 *   1. 先检测 TRIVIAL（闲聊不需要任何工具）
 *   2. 极短消息 + 无动作动词 → TRIVIAL
 *   3. 优先检测 COMPLEX（因为复杂任务可能同时匹配多条模式）
 *   4. 再检测 EXPLORE
 *   5. 长消息 + 路径关键词 → EXPLORE
 *   6. 检测 SIMPLE
 *   7. 默认回退: <30字符=simple, 否则=explore
 */
/** 意图检测 — 与 level 正交，决定执行模式（diagnose/plan/直接答） */
function computeIntent(msg: string): { intent: TaskIntent; recommendDiagnose: boolean } {
  if (BUG_PATTERNS.some(r => r.test(msg))) {
    return { intent: 'bug', recommendDiagnose: true }
  }
  if (REFACTOR_PATTERNS.some(r => r.test(msg))) {
    return { intent: 'refactor', recommendDiagnose: false }
  }
  return { intent: 'general', recommendDiagnose: false }
}

/** 对用户消息进行复杂度分层（内部，只算 level） */
function _triageLevel(userMessage: string): TriageResult {
  const msg = userMessage.trim()
  const len = msg.length

  // ── Level 0: TRIVIAL — 闲聊消息直接返回（最强信号）──
  // isChatMessage 覆盖问候、确认、询问AI能力等，一律不调工具不循环
  if (isChatMessage(msg)) {
    return {
      level: 'trivial',
      minFilesToRead: 0,
      recommendMultiAgent: false,
      recommendPlan: false,
      reason: '闲聊消息（isChatMessage）',
    }
  }

  // ── 知识问答优先检测（在闲聊之后，闲聊模式之前）──
  // "什么是 loop"/"X 是什么" 这类概念性问题不该读项目文件
  // 标记 isKnowledgeQuestion 让 main.ts 注入"用 web_search 不要 glob/file_read"
  if (isKnowledgeQuestion(msg)) {
    return {
      level: 'trivial',
      minFilesToRead: 0,
      recommendMultiAgent: false,
      recommendPlan: false,
      isKnowledgeQuestion: true,
      reason: '知识问答（概念/定义/原理），应 web_search 或直接答',
    }
  }

  // ── Level 0: TRIVIAL — 逐个匹配闲聊模式 ──
  for (const pat of TRIVIAL_PATTERNS) {
    if (pat.test(msg)) {
      return {
        level: 'trivial',
        minFilesToRead: 0,
        recommendMultiAgent: false,
        recommendPlan: false,
        reason: '匹配闲聊/简单问答模式',
      }
    }
  }

  // 极短消息 (<8字符) 且不含文件路径或动作动词 → trivial
  const actionVerbs = /(重构|重写|迁移|修复|优化|改|写|做|实现|添加|新增|删除|部署|发布|修|错|报错)/
  if (len < 8 && !/[\/\\]/.test(msg) && !actionVerbs.test(msg)) {
    return {
      level: 'trivial',
      minFilesToRead: 0,
      recommendMultiAgent: false,
      recommendPlan: false,
      reason: '消息过短',
    }
  }

  // ── Level 3: COMPLEX（优先检测，避免被 explore 抢先匹配）──
  for (const pat of COMPLEX_PATTERNS) {
    if (pat.test(msg)) {
      return {
        level: 'complex',
        minFilesToRead: 8,           // 复杂任务至少读 8 个文件
        recommendMultiAgent: false,   // 读文件自己并行 file_read × N，不派子 agent
        recommendPlan: true,          // 推荐出计划
        reason: '匹配多步骤实现/架构任务模式',
      }
    }
  }

  // ── Level 2: EXPLORE ──
  for (const pat of EXPLORE_PATTERNS) {
    if (pat.test(msg)) {
      return {
        level: 'explore',
        minFilesToRead: 5,           // 探索至少读 5 个文件
        recommendMultiAgent: false,   // 读文件自己并行，不派子 agent
        recommendPlan: false,         // 探索不需要计划
        reason: '匹配代码库探索/分析模式',
      }
    }
  }

  // 长消息 + 路径/项目关键词 → explore
  if (len > 50 && /[Ee]:[\\/]|项目|代码/.test(msg)) {
    return {
      level: 'explore',
      minFilesToRead: 5,
      recommendMultiAgent: false,   // 读文件自己并行
      recommendPlan: false,
      reason: '长消息 + 路径/项目关键词',
    }
  }

  // ── Level 1: SIMPLE ──
  for (const pat of SIMPLE_PATTERNS) {
    if (pat.test(msg)) {
      return {
        level: 'simple',
        minFilesToRead: 0,           // 简单任务不强制读文件数
        recommendMultiAgent: false,
        recommendPlan: false,
        reason: '匹配具体操作/简单查询模式',
      }
    }
  }

  // ── 默认回退 ──
  if (len < 30) {
    return {
      level: 'simple',
      minFilesToRead: 0,
      recommendMultiAgent: false,
      recommendPlan: false,
      reason: '默认: 中等长度消息',
    }
  }

  // 包含探索动词
  if (/(看看|查|找|搜|读|分析)/.test(msg) && len > 20) {
    return {
      level: 'explore',
      minFilesToRead: 5,
      recommendMultiAgent: false,  // 读文件自己并行 file_read × N，不派子 agent
      recommendPlan: false,
      reason: '包含探索动词',
    }
  }

  return {
    level: 'simple',
    minFilesToRead: 0,
    recommendMultiAgent: false,
    recommendPlan: false,
    reason: '默认回退',
  }
}

// ═══════════════════════════════════════════════════
// 对外 API — triageTask
// 在 _triageLevel 基础上叠加意图路由（bug/refactor/chat/question）
// ═══════════════════════════════════════════════════
export function triageTask(userMessage: string): TriageResult {
  const base = _triageLevel(userMessage)
  const msg = userMessage.trim()

  // 意图路由（与 level 正交）
  const { intent, recommendDiagnose } = computeIntent(msg)

  // 闲聊 / 知识问答 → intent 覆盖
  if (base.level === 'trivial' && base.isKnowledgeQuestion) {
    base.intent = 'question'
  } else if (base.level === 'trivial') {
    base.intent = 'chat'
  } else if (intent === 'bug') {
    base.intent = 'bug'
    base.recommendDiagnose = recommendDiagnose
    // bug 任务至少读 3 个文件做证据收集
    if (base.minFilesToRead < 3) base.minFilesToRead = 3
  } else if (intent === 'refactor') {
    base.intent = 'refactor'
    // 重构必须出计划
    base.recommendPlan = true
    if (base.minFilesToRead < 5) base.minFilesToRead = 5
  } else if (base.level === 'complex') {
    base.intent = 'build'
  } else if (base.level === 'explore') {
    base.intent = 'explore'
  } else {
    base.intent = 'general'
  }

  return base
}
