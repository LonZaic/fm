// ════════════════════════════════════════════════════════════
// i18n/zh-HK.ts — 繁體中文（香港／澳門，粵語口語）
// ════════════════════════════════════════════════════════════
// 港澳地道粵語用字（與台灣不同）：
//   檔案  專案  設定  終端機  訊息
//   港澳特色：用「嘅」「緊」「住」「咗」「嗰」「喺」「俾」等粵語虛詞
//   保留正式感但用詞貼近日常對話
//   「工作階段」港澳都通用；用「連線」而非「連接」
// ════════════════════════════════════════════════════════════
import type { Dictionary } from './zh.js';

export const dict: Dictionary = {
  // ═══ 狀態列 ═══
  'status.running': '做緊嘢',
  'status.relaying': '接力中',
  'status.ready': '準備好',
  'status.paused': '已暫停',
  'status.context': '上文下理',
  'status.cache': '快取',
  'status.round': '回合',
  'status.balance': '餘額',
  'status.this_turn': '今回合',
  'status.session': '工作階段',

  // ═══ 輸入框 ═══
  'composer.placeholder': '問我乜都得… (/ 指令, Shift+Enter 換行)',
  'composer.placeholder.default': '輸入訊息，/ 睇指令',
  'composer.sending': '傳送緊…',
  'composer.paused_hint': '已暫停 · 輸入繼續或 /resume 恢復',
  'composer.slash_hint': '↑↓ 揀選 · Tab 補全 · Esc 閉埋',
  'composer.folded_lines': '… {{count}} 行摺埋咗 …',

  // ═══ 權限卡片 ═══
  'perm.title': '要你確認先',
  'perm.allow': '俾（今次）',
  'perm.allow_desc': '淨係今次俾，下次仲會問',
  'perm.always': '永遠俾',
  'perm.always_desc': '以後呢類操作都自動俾，唔使再問',
  'perm.deny': '唔俾',
  'perm.deny_desc': '唔俾，AI 會試第二個方法',
  'perm.hint': '↑↓ 揀選 · Enter 確認 · 或按 y/a/n 快捷鍵',
  'perm.allowed': '已俾',
  'perm.denied': '已拒絕',
  'perm.always_done': '已永遠俾',
  'perm.waiting': '等緊確認',

  'perm.tool.bash': '要喺終端機度執行指令',
  'perm.tool.file_write': '要寫入或建立檔案',
  'perm.tool.file_read': '要讀取檔案內容',
  'perm.tool.replace_in_file': '要改檔案嘅部分內容',
  'perm.tool.edit_file': '要改檔案嘅部分內容',
  'perm.tool.glob': '要搵檔案',
  'perm.tool.search': '要搜尋程式碼內容',
  'perm.tool.web': '要上網（抓網頁或 call API）',
  'perm.tool.web_search': '要喺網上搜尋',
  'perm.tool.ppt_create': '要產生 PPT 檔案',
  'perm.tool.word_create': '要產生 Word 文件',
  'perm.tool.spawn_agent': '要派子任務並行處理',
  'perm.tool.github': '要操作 GitHub（睇 Issue/PR 等等）',
  'perm.tool.pdf_convert': '要將檔案轉做 PDF',
  'perm.tool.git': '要執行 Git 操作',
  'perm.tool.default': '要執行 {{name}} 操作',
  'perm.tool.summary_suffix': '：{{summary}}',

  // ═══ 計劃卡片 ═══
  'plan.step': '步驟',
  'plan.done': '完成',
  'plan.doing': '做緊',
  'plan.all_done': '✓ 計劃全部搞掂',
  'plan.progress': '{{done}}/{{total}}',

  // ═══ 捲動提示 ═══
  'scroll.above': '{{count}} 行 · 滾輪/PageUp 向上捲 · Esc 返到底部',
  'scroll.to_bottom': '↓ 去到底（滾輪/PageDown/Esc）',
  'scroll.hidden_below': '↓ 仲有 {{count}} 張卡片喺下面 · PageDown↓ · Esc 返到底部',
  'scroll.above_indicator': '↑ 上面仲有 {{above}} 張更早嘅卡片（共 {{total}} 張）· Ctrl+Home 跳頂',
  'scroll.hidden_below_full': '↓ 下面仲有 {{below}} 張新卡片 · 緊睇 {{position}}/{{total}}',
  'scroll.hint_keys': 'Ctrl+↑↓ 微調 · PgUp/Down 翻頁 · Shift+PgUp/Down 大跳 · End 返底',
  'scroll.at_top': '✓ 已到頂部 · End/Esc 返到底部',

  // ═══ 結束確認 ═══
  'exit.title': '結束 FM CLI',
  'exit.confirm': '撳 Enter 結束（會儲存工作階段同切斷 AI 連線）',
  'exit.cancel': '撳 Esc 取消，繼續用',
  'exit.in_progress': '儲存緊工作階段同切斷連線…',

  // ═══ 語言切換 ═══
  'lang.switched.cn': '已切换为简体中文',
  'lang.switched.cnhm': '已切換為繁體中文（港澳）',
  'lang.switched.cntw': '已切換為繁體中文（台灣）',
  'lang.switched.eng': 'Switched to English',
  'lang.current': '目前語言：{{label}}',
  'lang.available': '可用語言（輸入 /指令 切換）：',
  'lang.usage': '/cn 简体中文  /cnhm 港澳粵語  /cntw 台灣繁體  /eng English',

  // ═══ 探索模式 ═══
  'explore.on': '已入探索模式 · 淨係睇唔會改程式碼',
  'explore.off': '已退出探索模式 · 恢復正常執行',

  // ═══ 其他 ═══
  'common.unknown': '唔知',
  'common.loading': '載入緊…',
  'common.error': '出錯：{{message}}',
  'common.cancelled': '已取消',
  'common.empty': '（空）',
};
