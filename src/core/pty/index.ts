// ============================================================
// core/pty/index.ts — PTY 子系统统一入口
// ============================================================
export type { PtySpawnOpts, PtyExitEvent, PtySession } from './pty.ts'
export { ptyManager } from './pty.ts'
export type { PtyTicketScope, PtyTicketResult } from './ticket.ts'
export { issue, consume, hasValid, cleanupExpired, _clearForTest } from './ticket.ts'
export type { PtyEventData, PtyExitEventData, RunPtyOpts } from './bridge.ts'
export {
  isInteractiveCommand,
  runInteractivePty,
  onPtyData,
  onPtyExit,
  writeToActivePty,
  killActivePty,
  resizeActivePty,
} from './bridge.ts'
