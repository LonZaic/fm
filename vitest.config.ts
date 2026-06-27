import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 测试文件位置
    include: ['tests/**/*.test.ts'],
    // 环境：node（不测 DOM）
    environment: 'node',
    // 启用 globals（describe/it/expect 全局可用）
    globals: true,
    // 覆盖率
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      include: ['src/services/**/*.ts', 'src/core/agent/main.ts'],
      exclude: ['tests/**', '**/*.d.ts', '**/*.test.ts'],
    },
    // 超时（sleepService 测试有 setTimeout）
    testTimeout: 5000,
  },
  // 解析 .ts 扩展名（与 tsconfig allowImportingTsExtensions 对齐）
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
  },
});
