// ════════════════════════════════════════════════════════════
// i18n/en.ts — English
// ════════════════════════════════════════════════════════════
import type { Dictionary } from './zh.js';

export const dict: Dictionary = {
  // ═══ Status bar ═══
  'status.running': 'Running',
  'status.relaying': 'Relaying',
  'status.ready': 'Ready',
  'status.paused': 'Paused',
  'status.context': 'Context',
  'status.cache': 'Cache',
  'status.round': 'Round',
  'status.balance': 'Balance',
  'status.this_turn': 'Turn',
  'status.session': 'Session',

  // ═══ Composer ═══
  'composer.placeholder': 'Ask anything… (/ for commands, Shift+Enter for newline)',
  'composer.placeholder.default': 'Type a message, / for commands',
  'composer.sending': 'Sending…',
  'composer.paused_hint': 'Paused · type to continue or /resume',
  'composer.slash_hint': '↑↓ select · Tab complete · Esc close',
  'composer.folded_lines': '… {{count}} lines folded …',

  // ═══ Permission card ═══
  'perm.title': 'Permission Required',
  'perm.allow': 'Allow (once)',
  'perm.allow_desc': 'Allow this time only',
  'perm.always': 'Always Allow',
  'perm.always_desc': "Don't ask again for this type",
  'perm.deny': 'Deny',
  'perm.deny_desc': 'Refuse, AI will try another way',
  'perm.hint': '↑↓ to select · Enter to confirm · or y/a/n',
  'perm.allowed': 'Allowed',
  'perm.denied': 'Denied',
  'perm.always_done': 'Always Allowed',
  'perm.waiting': 'Waiting',

  'perm.tool.bash': 'Run a command in the terminal',
  'perm.tool.file_write': 'Write to or create a file',
  'perm.tool.file_read': 'Read the contents of a file',
  'perm.tool.replace_in_file': 'Modify part of a file',
  'perm.tool.edit_file': 'Modify part of a file',
  'perm.tool.glob': 'Find files by pattern',
  'perm.tool.search': 'Search the codebase',
  'perm.tool.web': 'Access the web (fetch a page or call an API)',
  'perm.tool.web_search': 'Search the web',
  'perm.tool.ppt_create': 'Generate a PowerPoint file',
  'perm.tool.word_create': 'Generate a Word document',
  'perm.tool.spawn_agent': 'Spawn a sub-agent in parallel',
  'perm.tool.github': 'Operate on GitHub (issues, PRs, etc.)',
  'perm.tool.pdf_convert': 'Convert a file to PDF',
  'perm.tool.git': 'Run a Git operation',
  'perm.tool.default': 'Run the {{name}} tool',
  'perm.tool.summary_suffix': ': {{summary}}',

  // ═══ Plan card ═══
  'plan.step': 'Step',
  'plan.done': 'Done',
  'plan.doing': 'Doing',
  'plan.all_done': '✓ Plan complete',
  'plan.progress': '{{done}}/{{total}}',

  // ═══ Scroll hints ═══
  'scroll.above': '{{count}} lines · Scroll/PageUp up · Esc to bottom',
  'scroll.to_bottom': '↓ To bottom (Scroll/PageDown/Esc)',
  'scroll.hidden_below': '↓ {{count}} cards below · PageDown↓ · Esc to bottom',
  'scroll.above_indicator': '↑ {{above}} older cards above ({{total}} total) · Ctrl+Home to top',
  'scroll.hidden_below_full': '↓ {{below}} newer cards below · viewing {{position}}/{{total}}',
  'scroll.hint_keys': 'Ctrl+↑↓ micro · PgUp/Down page · Shift+PgUp/Down jump · End bottom',
  'scroll.at_top': '✓ At top · End/Esc back to bottom',

  // ═══ Exit confirm ═══
  'exit.title': 'Exit FM CLI',
  'exit.confirm': 'Press Enter to exit (saves session & disconnects AI)',
  'exit.cancel': 'Press Esc to cancel and keep working',
  'exit.in_progress': 'Saving session and disconnecting…',

  // ═══ Language switching ═══
  'lang.switched.cn': '已切换为简体中文',
  'lang.switched.cnhm': '已切換為繁體中文（港澳）',
  'lang.switched.cntw': '已切換為繁體中文（台灣）',
  'lang.switched.eng': 'Switched to English',
  'lang.current': 'Current language: {{label}}',
  'lang.available': 'Available languages (type /command to switch):',
  'lang.usage': '/cn 简体中文  /cnhm 港澳粤语  /cntw 台湾繁体  /eng English',

  // ═══ Explore mode ═══
  'explore.on': 'Explore mode ON · read-only, no changes',
  'explore.off': 'Explore mode OFF · normal execution',

  // ═══ Misc ═══
  'common.unknown': 'Unknown',
  'common.loading': 'Loading…',
  'common.error': 'Error: {{message}}',
  'common.cancelled': 'Cancelled',
  'common.empty': '(empty)',
};
