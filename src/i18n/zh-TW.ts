// ════════════════════════════════════════════════════════════
// i18n/zh-TW.ts — 繁體中文（台灣）
// ════════════════════════════════════════════════════════════
// 台灣用語習慣（與港澳不同）：
//   檔案（非檔案）  專案（非項目）  工作階段（非會話）  設定（非設置）
//   程式（非程序）  終端機（非終端）  訊息（非信息）  預設（非默認）
//   視窗（非窗口）  滑鼠（非鼠標）  記憶體（非內存）  網路（非網絡）
// ════════════════════════════════════════════════════════════
import type { Dictionary } from './zh.js';

export const dict: Dictionary = {
  // ═══ 狀態列 ═══
  'status.running': '工作中',
  'status.relaying': '接力中',
  'status.ready': '就緒',
  'status.paused': '已暫停',
  'status.context': '上下文',
  'status.cache': '快取',
  'status.round': '回合',
  'status.balance': '餘額',
  'status.this_turn': '本回合',
  'status.session': '工作階段',

  // ═══ 輸入框 ═══
  'composer.placeholder': '問我任何事… (/ 指令, Shift+Enter 換行)',
  'composer.placeholder.default': '輸入訊息，/ 查看指令',
  'composer.sending': '傳送中…',
  'composer.paused_hint': '已暫停 · 輸入繼續或 /resume 恢復',
  'composer.slash_hint': '↑↓ 選擇 · Tab 補全 · Esc 關閉',
  'composer.folded_lines': '… {{count}} 行已摺疊 …',

  // ═══ 權限卡片 ═══
  'perm.title': '需要您的確認',
  'perm.allow': '允許（這次）',
  'perm.allow_desc': '只同意這一次，下次還會問',
  'perm.always': '永遠允許',
  'perm.always_desc': '以後這類操作都自動同意，不再詢問',
  'perm.deny': '拒絕',
  'perm.deny_desc': '不同意，AI 會換方法',
  'perm.hint': '↑↓ 選擇 · Enter 確認 · 或按 y/a/n 快捷鍵',
  'perm.allowed': '已允許',
  'perm.denied': '已拒絕',
  'perm.always_done': '已永遠允許',
  'perm.waiting': '等待確認',

  'perm.tool.bash': '要在終端機裡執行指令',
  'perm.tool.file_write': '要寫入或建立檔案',
  'perm.tool.file_read': '要讀取檔案內容',
  'perm.tool.replace_in_file': '要修改檔案的部分內容',
  'perm.tool.edit_file': '要修改檔案的部分內容',
  'perm.tool.glob': '要查詢檔案',
  'perm.tool.search': '要搜尋程式碼內容',
  'perm.tool.web': '要存取網路（抓網頁或呼叫 API）',
  'perm.tool.web_search': '要在網路上搜尋',
  'perm.tool.ppt_create': '要產生 PPT 檔案',
  'perm.tool.word_create': '要產生 Word 文件',
  'perm.tool.spawn_agent': '要派出子任務並行處理',
  'perm.tool.github': '要操作 GitHub（看 Issue/PR 等）',
  'perm.tool.pdf_convert': '要轉換檔案為 PDF',
  'perm.tool.git': '要執行 Git 操作',
  'perm.tool.default': '要執行 {{name}} 操作',
  'perm.tool.summary_suffix': '：{{summary}}',

  // ═══ 計畫卡片 ═══
  'plan.step': '步驟',
  'plan.done': '完成',
  'plan.doing': '進行中',
  'plan.all_done': '✓ 計畫全部完成',
  'plan.progress': '{{done}}/{{total}}',

  // ═══ 捲動提示 ═══
  'scroll.above': '{{count}} 行 · 滾輪/PageUp 上捲 · Esc 回到底部',
  'scroll.to_bottom': '↓ 到底（滾輪/PageDown/Esc）',
  'scroll.hidden_below': '↓ 還有 {{count}} 張卡片在下方 · PageDown↓ · Esc 回到底部',
  'scroll.above_indicator': '↑ 上方還有 {{above}} 張更早的卡片（共 {{total}} 張）· Ctrl+Home 跳頂',
  'scroll.hidden_below_full': '↓ 下方還有 {{below}} 張新卡片 · 正在查看 {{position}}/{{total}}',
  'scroll.hint_keys': 'Ctrl+↑↓ 微調 · PgUp/Down 翻頁 · Shift+PgUp/Down 大跳 · End 回底',
  'scroll.at_top': '✓ 已到頂部 · End/Esc 回到底部',

  // ═══ 結束確認 ═══
  'exit.title': '結束 FM CLI',
  'exit.confirm': '按 Enter 結束（會儲存工作階段並切斷 AI 連線）',
  'exit.cancel': '按 Esc 取消，繼續使用',
  'exit.in_progress': '正在儲存工作階段並切斷連線…',

  // ═══ 語言切換 ═══
  'lang.switched.cn': '已切換為簡體中文',
  'lang.switched.cnhm': '已切換為繁體中文（港澳）',
  'lang.switched.cntw': '已切換為繁體中文（台灣）',
  'lang.switched.eng': 'Switched to English',
  'lang.current': '目前語言：{{label}}',
  'lang.available': '可用語言（輸入 /指令 切換）：',
  'lang.usage': '/cn 简体中文  /cnhm 港澳粵語  /cntw 台灣繁體  /eng English',

  // ═══ 探索模式 ═══
  'explore.on': '已進入探索模式 · 唯讀分析，不會改程式碼',
  'explore.off': '已退出探索模式 · 恢復正常執行',

  // ═══ 其他 ═══
  'common.unknown': '未知',
  'common.loading': '載入中…',
  'common.error': '發生錯誤：{{message}}',
  'common.cancelled': '已取消',
  'common.empty': '（空）',
};
