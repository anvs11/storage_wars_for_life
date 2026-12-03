import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  base: './',
  build: { outDir: mode === 'vk' ? 'dist-vk' : 'dist' },
  test: { exclude: [...configDefaults.exclude, 'release/**'] },
}));
