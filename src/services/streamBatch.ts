// ============================================================
// services/streamBatch.ts — 流式 token 批量合并层（30fps 自适应调度）
//
// 问题：
//   每个 token 到达 → dispatch appendText → 全 state 浅拷贝 + cards.map
//   高频流式（50+ tokens/s）时每秒触发 50+ 次全量 re-render，卡顿。
//   超长输出（1000+ token）会拖垮 React 渲染。
//
// 方案（升级版 — 30fps 降频 + 空闲补齐）：
//   1. appendText 不直接 dispatch，写入缓冲区
//   2. 调度策略（模拟 requestIdleCallback）：
//      - 距上次 flush >= 33ms（30fps）→ setImmediate 立即 flush（空闲补齐）
//      - 距上次 flush <  33ms → setTimeout 延迟到下一窗口（降频）
//   3. flush 后若缓冲又有新 token → 自动重调度（不丢 token）
//   4. flushAllNow 立即 flush（卡片完成/切换时强制同步）
//
// 效果：
//   - 短输出：每帧 flush，流畅无延迟（< 16ms）
//   - 长输出（1000+ token）：自动降到 30fps，React 不卡
//   - 空闲时（无新 token）：缓冲空，不调度，零开销
//   - 最终一致：flushAllNow 保证卡片切换时不丢尾 token
// ============================================================

// 每个 cardId 的待 flush 文本
const pending = new Map<string, string>()

// 调度状态
let scheduled = false
let timer: ReturnType<typeof setTimeout> | null = null
let lastFlush = 0

// 30fps = ~33ms 一个渲染窗口
// 长输出时降频到此值，避免 React re-render 拖垮
const MIN_INTERVAL = 33

let flushFn: ((id: string, text: string) => void) | null = null

/** 注册实际的 dispatch 函数（store 初始化时调用一次）*/
export function registerFlush(fn: (id: string, text: string) => void): void {
  flushFn = fn
}

/** 高频调用：写入缓冲，不立即 dispatch。自动按 30fps 调度 flush。*/
export function appendTextBatched(id: string, text: string): void {
  if (!text) return
  pending.set(id, (pending.get(id) ?? '') + text)
  if (!scheduled) {
    scheduled = true
    scheduleFlush()
  }
}

/** 立即 flush 所有待处理文本（卡片完成/切换时调用，保证不丢尾 token）*/
export function flushAllNow(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  scheduled = false
  doFlush()
}

/** 调度一次 flush：空闲够久立即 flush，否则延迟到下一个 33ms 窗口 */
function scheduleFlush(): void {
  const elapsed = Date.now() - lastFlush
  if (elapsed >= MIN_INTERVAL) {
    // 空闲够久 → setImmediate 尽快 flush（模拟 requestIdleCallback）
    timer = setTimeout(doFlush, 0)
  } else {
    // 降频：延迟到下一个 33ms 窗口
    timer = setTimeout(doFlush, MIN_INTERVAL - elapsed)
  }
}

/** 执行 flush：把缓冲区内容 dispatch 出去 */
function doFlush(): void {
  timer = null
  scheduled = false
  lastFlush = Date.now()
  if (!flushFn || pending.size === 0) return
  // 复制后清空，避免 flush 过程中新写入丢失
  const batch = Array.from(pending.entries())
  pending.clear()
  for (const [id, text] of batch) {
    flushFn(id, text)
  }
  // flush 期间又来了新 token → 自动重调度（不丢 token，空闲补齐）
  if (pending.size > 0 && !scheduled) {
    scheduled = true
    scheduleFlush()
  }
}
