import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: { index: 'src/index.ts', cli: 'src/cli.ts' },
  format: 'esm',
  platform: 'node',
  dts: true,
  publint: true,
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
});
export default config;
