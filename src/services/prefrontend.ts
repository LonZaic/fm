// ════════════════════════════════════════════════════════════
// services/prefrontend.ts — 前端风格选择预览（纯数据 + 系统提示）
// ════════════════════════════════════════════════════════════
// 场景：用户说 "做个登录页" / "做个 dashboard"
// 流程：
//   1. AI 识别到前端需求 → 暂停生成
//   2. 展示风格选项让用户选（TUI 渲染 PrefrontendCard）
//   3. AI 根据选中的风格，生成一个 ASCII 线框图预览
//   4. 用户确认 "喜欢这个风格就继续" / "换一个"
//   5. 确认后 AI 按这个风格正式生成代码
// ════════════════════════════════════════════════════════════

/** 前端风格定义 */
export interface FrontendStyle {
  key: string;
  name: string;
  description: string;
  tone: 'brand' | 'accent' | 'ok' | 'warn' | 'err' | 'info';
  /** 配色示例 */
  colors: string;
  /** 特征关键词 */
  features: string[];
}

/** 预设风格 */
export const PRESET_STYLES: FrontendStyle[] = [
  {
    key: 'minimal',
    name: '极简简约',
    description: '大量留白，黑白灰为主，专注内容',
    tone: 'accent',
    colors: '#fff #000 #f5f5f5 #999',
    features: ['留白', '无衬线字体', '细线分隔', '低调动画'],
  },
  {
    key: 'tech',
    name: '科技感',
    description: '深色背景，霓虹强调色，等宽字体',
    tone: 'brand',
    colors: '#0a0a0a #00ff88 #1a1a2e #00d4ff',
    features: ['深色模式', '霓虹色', '发光效果', '网格背景'],
  },
  {
    key: 'business',
    name: '商务专业',
    description: '蓝白配色，卡片布局，稳重可靠',
    tone: 'info',
    colors: '#ffffff #1e40af #f8fafc #64748b',
    features: ['蓝色主调', '卡片布局', '阴影层次', '正式字体'],
  },
  {
    key: 'playful',
    name: '活泼明亮',
    description: '渐变色，圆角，活泼插画',
    tone: 'warn',
    colors: '#fef3c7 #f59e0b #ec4899 #8b5cf6',
    features: ['渐变色', '大圆角', '插画元素', '弹跳动画'],
  },
  {
    key: 'dark',
    name: '暗黑模式',
    description: '纯黑背景，高对比度，护眼',
    tone: 'err',
    colors: '#000000 #ffffff #1a1a1a #404040',
    features: ['OLED 黑', '高对比', '柔和高亮', '护眼'],
  },
  {
    key: 'glass',
    name: '毛玻璃',
    description: '半透明，模糊背景，现代感',
    tone: 'accent',
    colors: 'rgba(255,255,255,0.1) #fff backdrop-filter blur',
    features: ['毛玻璃', '模糊背景', '半透明', '浮动卡片'],
  },
];

/** 预设问题维度（AI 也会基于任务生成新问题，但这些是常驻选项） */
export interface PrefrontendQuestion {
  id: string;          // 问题维度 id
  label: string;       // 问题文本
  options: string[];   // 选项列表（最后会自动追加 "我要补充"）
}

/** 默认问题集（用户没说具体任务时用） */
export const DEFAULT_QUESTIONS: PrefrontendQuestion[] = [
  {
    id: 'style',
    label: '整体视觉风格？',
    options: ['极简简约', '科技感', '商务专业', '活泼明亮', '暗黑模式', '毛玻璃'],
  },
  {
    id: 'colorScheme',
    label: '主色调倾向？',
    options: ['冷色（蓝/青）', '暖色（橙/红）', '中性（黑白灰）', '品牌色为主'],
  },
  {
    id: 'layout',
    label: '布局结构？',
    options: ['左侧栏 + 主内容', '顶部导航 + 卡片网格', '全屏单页', '分屏对比'],
  },
  {
    id: 'density',
    label: '信息密度？',
    options: ['紧凑（信息优先）', '适中', '宽松（留白优先）'],
  },
  {
    id: 'typography',
    label: '字体风格？',
    options: ['无衬线（现代）', '等宽（极客）', '衬线（典雅）', '混搭'],
  },
];

/**
 * 调 AI 根据用户当前任务动态生成前端风格问题
 * 返回的问题会替换默认问题集
 */
export async function generateQuestionsForTask(
  api: { chat: (p: any) => Promise<{ text: string }> },
  userTask: string,
): Promise<PrefrontendQuestion[]> {
  const prompt = `你是一位资深前端设计总监。用户要做这个任务：${userTask}

请生成 3-5 个针对这个任务的前端风格问题，让用户选择。输出严格的 JSON 数组，每个元素：
{"id":"维度id(英文)","label":"问题文本","options":["选项1","选项2","选项3","选项4"]}

要求：
- 问题要针对任务特点（如登录页问"安全信任感"，dashboard 问"数据密度"）
- 每个问题 3-6 个选项
- 不要包含 "我要补充"（系统会自动加）
- 只输出 JSON 数组，不要任何解释文字、不要 markdown 代码围栏`;

  try {
    const resp = await api.chat({
      model: '',
      system: '你是前端设计专家，输出严格 JSON。',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 1500,
    });
    const text = resp.text.trim();
    // 剥离 markdown 围栏
    const fenceMatch = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
    const jsonStr = fenceMatch ? fenceMatch[1] : text;
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(q => q.id && q.label && Array.isArray(q.options));
    }
  } catch {
    // 失败 → 用默认问题
  }
  return DEFAULT_QUESTIONS;
}

/**
 * 构建 prefrontend 预览生成提示词
 * 把用户的选择转成给 AI 的指令
 */
export function buildPreviewHtmlPrompt(
  answers: Record<string, string>,
  customText: string,
  refineText?: string,
): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(answers)) {
    parts.push(`${k}: ${v}`);
  }
  if (customText) parts.push(`用户补充说明: ${customText}`);
  if (refineText) parts.push(`本次调整要求: ${refineText}`);

  return `你是一位资深前端设计工程师。根据以下设计需求，生成一个完整的单文件 HTML 预览页面。

${parts.map((p, i) => `${i + 1}. ${p}`).join('\n')}

严格要求:
1. 输出一个完整的 HTML 文件，包含 <!DOCTYPE html>、<html>、<head>、<body>
2. 所有 CSS 必须内联在 <style> 标签中，不要用外部链接
3. 页面内容: 一个典型的应用主界面（含顶栏、侧边栏、主内容区、卡片、表单、按钮、列表等常见组件），充分体现所选风格
4. 内容用真实的示例数据（如"项目名称"、"用户名"等），不要用 Lorem Ipsum
5. 不要用 JavaScript，纯 HTML+CSS 静态预览
6. 不要用任何外部 CDN 或图片链接，图标用内联 SVG
7. 只输出 HTML 代码本身，不要输出任何解释文字、不要 markdown 代码围栏
8. 风格必须严格匹配上述需求

直接输出 HTML：`;
}

/**
 * 从 AI 响应中提取 HTML
 */
export function extractHtmlFromResponse(text: string): string {
  let html = text.trim();
  const fenceMatch = html.match(/```(?:html)?\s*\n([\s\S]*?)\n```/);
  if (fenceMatch) html = fenceMatch[1].trim();
  const docIdx = html.toLowerCase().indexOf('<!doctype');
  const htmlIdx = html.toLowerCase().indexOf('<html');
  const cutIdx = Math.min(
    docIdx >= 0 ? docIdx : Infinity,
    htmlIdx >= 0 ? htmlIdx : Infinity,
  );
  if (cutIdx !== Infinity) html = html.slice(cutIdx);
  return html;
}

/**
 * 构建 prefrontend 的系统提示词
 * 让 AI 在涉及前端时，先问风格再生成
 */
export function buildPrefrontendSystemPrompt(): string {
  const styleList = PRESET_STYLES.map((s, i) => `  ${i + 1}. ${s.name} — ${s.description}`).join('\n');

  return `## 前端风格预选（Prefrontend）

当用户的任务涉及前端界面（网页、UI、组件、页面）时，你必须先执行"风格预选"流程，不要直接生成代码：

### 流程
1. **识别前端需求**：判断任务是否涉及前端 UI
2. **暂停并询问风格**：展示以下风格选项让用户选：
${styleList}
   也允许用户自定义描述
3. **生成线框预览**：根据用户选的风格，用 ASCII art 画一个线框图，让用户看到大致布局
4. **等待确认**：问用户"喜欢这个风格吗？"
   - 喜欢 → 按这个风格正式生成代码
   - 不喜欢 → 换一个风格或微调
5. **正式生成**：确认后才生成实际代码

### ASCII 线框图规范
用以下字符画线框：
  ┌─┐│└─┘  边框
  ├─┤    分隔
  ▎      强调条
  [按钮]  按钮
  ○      单选
  ☑      选中

示例：
  ┌─────────────────────────┐
  │  ▎ 登录                  │
  ├─────────────────────────┤
  │                         │
  │   [ 用户名          ]   │
  │   [ 密码            ]   │
  │                         │
  │      [ 登录 ]           │
  │                         │
  └─────────────────────────┘

### 规则
- 只在"新建前端页面/组件"时触发，修改已有代码不用
- 用户明确说"随便你定"/"你看着办"时可以跳过选择，但要说明选了哪个风格
- 一次只预览一个风格，不要同时展示多个`;
}

/** 生成默认的登录页线框图 */
export function defaultLoginWireframe(): string {
  return `┌─────────────────────────────┐
│  ▎ 欢迎登录                  │
├─────────────────────────────┤
│                             │
│    ┌───────────────────┐    │
│    │  用户名            │    │
│    └───────────────────┘    │
│                             │
│    ┌───────────────────┐    │
│    │  密码              │    │
│    └───────────────────┘    │
│                             │
│    [x] 记住我    忘记密码?  │
│                             │
│    ┌───────────────────┐    │
│    │      登 录         │    │
│    └───────────────────┘    │
│                             │
│    还没账号? 立即注册 →     │
│                             │
└─────────────────────────────┘`;
}

/** 生成默认的 Dashboard 线框图 */
export function defaultDashboardWireframe(): string {
  return `┌──────────────────────────────────────────┐
│ ▎ Dashboard          通知  用户 ▾         │
├────────┬─────────────────────────────────┤
│        │  ┌──────┐ ┌──────┐ ┌──────┐    │
│ ▸ 概览  │  │ 1.2k │ │  89% │ │ 312  │    │
│ ▸ 用户  │  │ 访问  │ │ 转化 │ │ 订单 │    │
│ ▸ 订单  │  └──────┘ └──────┘ └──────┘    │
│ ▸ 设置  │                                 │
│        │  ┌─────────────────────────┐    │
│        │  │  趋势图                  │    │
│        │  │  ╱╲    ╱╲               │    │
│        │  │ ╱  ╲  ╱  ╲   ╱╲         │    │
│        │  │╱    ╲╱    ╲_╱  ╲        │    │
│        │  └─────────────────────────┘    │
│        │                                 │
│        │  ┌──────────┐ ┌──────────┐     │
│        │  │ 最近活动  │ │ 待办事项  │     │
│        │  │ • 用户A   │ │ ○ 任务1  │     │
│        │  │ • 用户B   │ │ ◉ 任务2  │     │
│        │  └──────────┘ └──────────┘     │
└────────┴─────────────────────────────────┘`;
}
