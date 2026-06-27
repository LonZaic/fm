// ════════════════════════════════════════════════════════════
// CLI 常量 — 路径、版本
// ════════════════════════════════════════════════════════════
import { homedir } from 'os'
import { join } from 'path'

export const VERSION = '1.0.0'

/** 全局配置目录（和网页版共享）*/
export const GLOBAL_DIR = join(homedir(), '.forgemeteor')
export const CONFIG_FILE = join(GLOBAL_DIR, 'config.json')
export const MEMORY_FILE = join(GLOBAL_DIR, 'memory.json')
