import { defineConfig, type ViteUserConfig } from 'vitest/config';

// Each test file starts its own browser. CI machines are too small to run several at once,
// and Windows ones are slow to start Chrome.
const ci = Boolean(process.env.CI);
const limit = ci ? 90_000 : 30_000;

const config: ViteUserConfig = defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: limit, hookTimeout: limit, maxWorkers: ci ? 1 : 4 },
});
export default config;
